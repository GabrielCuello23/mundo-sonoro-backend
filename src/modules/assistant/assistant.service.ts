import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { PublicUser } from '../identity/identity.service';
import { AdminService } from '../admin/admin.service';
import { UsersService } from '../users/users.service';
import { RankingsService } from '../rankings/rankings.service';
import { SendAssistantMessageDto } from './dto/send-message.dto';

type AssistantAction = {
  type: 'navigate' | 'ticket' | 'confirm';
  path?: string;
  label?: string;
  id?: string;
};
type AssistantResult = {
  content: string;
  action?: AssistantAction;
  metadata?: Record<string, unknown>;
};

const supportedLanguages = ['es', 'en', 'pt', 'it', 'de', 'fr'] as const;
type AssistantLanguage = (typeof supportedLanguages)[number];

@Injectable()
export class AssistantService {
  private readonly logger = new Logger(AssistantService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly admin: AdminService,
    private readonly users: UsersService,
    private readonly rankings: RankingsService,
  ) {}

  async listConversations(userId: string) {
    return this.prisma.assistantConversation.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      take: 20,
      select: { id: true, title: true, createdAt: true, updatedAt: true },
    });
  }

  async getConversation(userId: string, id: string) {
    const conversation = await this.prisma.assistantConversation.findFirst({
      where: { id, userId },
      include: { messages: { orderBy: { createdAt: 'asc' }, take: 100 } },
    });
    if (!conversation) throw new NotFoundException('Conversación no encontrada.');
    return conversation;
  }

  async sendMessage(user: PublicUser, dto: SendAssistantMessageDto) {
    const language = this.normalizeLanguage(dto.language);
    const content = dto.message.trim();
    if (!content) throw new BadRequestException('El mensaje no puede estar vacío.');

    const conversation = dto.conversationId
      ? await this.prisma.assistantConversation.findFirst({
          where: { id: dto.conversationId, userId: user.id },
        })
      : await this.prisma.assistantConversation.create({
          data: { userId: user.id, title: content.slice(0, 160) },
        });
    if (!conversation) throw new NotFoundException('Conversación no encontrada.');

    await this.prisma.assistantMessage.create({
      data: {
        conversationId: conversation.id,
        role: 'user',
        content,
        metadata: { pagePath: dto.pagePath ?? null },
      },
    });

    const history = await this.prisma.assistantMessage.findMany({
      where: { conversationId: conversation.id },
      orderBy: { createdAt: 'desc' },
      take: 12,
    });
    const result = await this.resolveIntent(
      user,
      content,
      language,
      dto.pagePath,
      conversation.id,
      history.reverse(),
    );
    const assistantMessage = await this.prisma.assistantMessage.create({
      data: {
        conversationId: conversation.id,
        role: 'assistant',
        content: result.content,
        metadata: { action: result.action ?? null, ...(result.metadata ?? {}) },
      },
    });
    await this.prisma.assistantConversation.update({
      where: { id: conversation.id },
      data: { updatedAt: new Date() },
    });

    return {
      conversationId: conversation.id,
      message: {
        id: assistantMessage.id,
        role: 'assistant' as const,
        content: assistantMessage.content,
        action: result.action ?? null,
        metadata: result.metadata ?? null,
        createdAt: assistantMessage.createdAt.toISOString(),
      },
    };
  }

  private async resolveIntent(
    user: PublicUser,
    content: string,
    language: AssistantLanguage,
    pagePath: string | undefined,
    conversationId: string,
    history: Array<{ role: string; content: string; metadata?: unknown }>,
  ): Promise<AssistantResult> {
    const normalized = this.normalize(content);

    const previousAssistant = [...history].reverse().find((item) => item.role === 'assistant') as
      { metadata?: unknown } | undefined;
    const previousMetadata = previousAssistant?.metadata as
      { pendingAction?: { type?: string; value?: string | string[] } } | null | undefined;
    const pendingAction = previousMetadata?.pendingAction;
    const confirms =
      /^(confirmar|confirmo|si|guardar|actualizar|confirm|yes|save|sim|salvar|conferma|speichern|bestatigen|oui|confirmer)[.!\s]*$/.test(
        normalized,
      );
    const cancels =
      /^(cancelar|cancelo|no|cancel|stop|annulla|nein|abbrechen|annuler)[.!\s]*$/.test(normalized);
    if (pendingAction?.type && cancels) return { content: this.t(language, 'changeCancelled') };
    if (pendingAction?.type && confirms) {
      if (pendingAction.type === 'updateBio' && typeof pendingAction.value === 'string') {
        await this.users.updateProfile(user.id, { bio: pendingAction.value });
        return {
          content: this.t(language, 'bioDone'),
          action: { type: 'navigate', path: '/settings/profile' },
          metadata: { source: 'profile', sourcePath: '/settings/profile', changed: 'bio' },
        };
      }
      if (pendingAction.type === 'updateMusicPreferences' && Array.isArray(pendingAction.value)) {
        await this.users.updateProfile(user.id, { musicPreferences: pendingAction.value });
        return {
          content: this.t(language, 'prefsDone', pendingAction.value.join(', ')),
          action: { type: 'navigate', path: '/settings/profile' },
          metadata: {
            source: 'profile',
            sourcePath: '/settings/profile',
            changed: 'musicPreferences',
          },
        };
      }
    }

    if (
      this.hasAny(normalized, [
        'ranking',
        'rankings',
        'clasificacion',
        'clasificación',
        'leaderboard',
        'rangliste',
        'classement',
        'classifica',
      ])
    ) {
      if (!this.hasResource(user.role, 'rankings')) {
        return { content: this.t(language, 'noAccess') };
      }
      if (
        this.hasAny(normalized, [
          'actual',
          'actuales',
          'actualmente',
          'hoy',
          'current',
          'today',
          'top',
          'mejores',
        ])
      ) {
        return this.currentRankings(language);
      }
    }

    if (
      this.hasAny(normalized, [
        'reportar un error',
        'reportar error',
        'report an error',
        'encontre un error',
        'encontré un error',
        'bug',
        'no funciona',
        'falla',
        'problema',
        'does not work',
        "doesn't work",
        'erreur',
        'fehler',
      ])
    ) {
      if (!this.hasResource(user.role, 'bugReports')) {
        return { content: this.t(language, 'noAccess') };
      }
      return {
        content: this.t(language, 'bugReportRedirect'),
        action: { type: 'navigate', path: '/bug-reports' },
      };
    }

    if (
      this.hasAny(normalized, [
        'gusto musical',
        'gustos musicales',
        'preferencias musicales',
        'preferencias de musica',
        'preferencias de música',
        'musical tastes',
        'music preferences',
        'meus gostos',
        'gusti musicali',
        'musikvorlieben',
        'goûts musicaux',
        'mis gustos',
        'cambiar mis gustos',
        'change my tastes',
      ])
    ) {
      return this.updateMusicPreferences(user, content, language);
    }

    if (
      this.hasAny(normalized, [
        'descripcion',
        'descripción',
        'bio',
        'sobre mi',
        'sobre mí',
        'description',
        'my bio',
        'descrição',
        'descrizione',
        'beschreibung',
      ])
    ) {
      return this.updateBio(user, content, language);
    }

    if (
      this.hasAny(normalized, [
        'estadistica',
        'estadísticas',
        'estadisticas',
        'metricas',
        'métricas',
        'dashboard',
        'analitica',
        'analítica',
        'statistics',
        'stats',
        'estatísticas',
        'statistiche',
        'statistiken',
        'statistiques',
      ])
    ) {
      return this.dashboardSummary(user, language);
    }

    const operationalIntent = this.hasAny(normalized, [
      'pendientes',
      'pendiente',
      'pending',
      'actividad reciente',
      'recent activity',
      'ventas este mes',
      'ventas del mes',
      'revenue this month',
      'ingresos este mes',
      'revisiones pendientes',
      'pending reviews',
      'pending orders',
      'ordenes pendientes',
      'órdenes pendientes',
      'actividad del marketplace',
      'marketplace activity',
    ]);
    if (operationalIntent) {
      if (!this.hasResource(user.role, 'orders')) {
        return { content: this.t(language, 'noAccess') };
      }
      if (
        this.hasAny(normalized, ['revisiones', 'reviews', 'review']) &&
        user.role !== UserRole.SUPERADMIN &&
        user.role !== UserRole.ADMIN
      )
        return { content: this.t(language, 'noAccess') };
      return this.operationalSummary(user, language, normalized);
    }

    const navigation = this.navigationIntent(normalized, user, language);
    if (navigation) return navigation;

    const knowledge = this.knowledgeAnswer(normalized, language);
    if (knowledge) return knowledge;

    return this.askModel(user, language, history, content);
  }

  private async currentRankings(language: AssistantLanguage): Promise<AssistantResult> {
    const rankings = await this.rankings.getRankings();
    const publishers = rankings.topPublishers
      .slice(0, 5)
      .map(
        (item) =>
          `${this.formatNumber(language, item.rank)}. ${item.storeName || item.displayName} (${this.formatNumber(language, item.publishedBeats)})`,
      );
    const sellers = rankings.topSellers
      .slice(0, 5)
      .map(
        (item) =>
          `${this.formatNumber(language, item.rank)}. ${item.storeName || item.displayName} (${this.formatNumber(language, item.sales)})`,
      );
    return {
      content: this.t(language, 'currentRankings', publishers.join('\n'), sellers.join('\n')),
      metadata: {
        topPublishers: rankings.topPublishers.slice(0, 5),
        topSellers: rankings.topSellers.slice(0, 5),
        generatedAt: rankings.generatedAt,
        sourcePath: '/rankings',
      },
    };
  }

  private async updateMusicPreferences(
    user: PublicUser,
    content: string,
    language: AssistantLanguage,
  ): Promise<AssistantResult> {
    const value = this.extractValue(content, [
      'gustos musicales',
      'gusto musical',
      'preferencias musicales',
      'preferencias de música',
      'preferencias de musica',
      'musical tastes',
      'music preferences',
      'meus gostos',
      'gusti musicali',
      'musikvorlieben',
      'goûts musicaux',
      'mis gustos',
    ]);
    if (!value) return { content: this.t(language, 'prefsAsk') };
    const preferences = value
      .split(/,|;|\s+y\s+|\s+e\s+/i)
      .map((item) => item.replace(/[.!?]+$/, '').trim())
      .filter((item) => item.length >= 2 && item.length <= 80)
      .slice(0, 12);
    if (!preferences.length) return { content: this.t(language, 'prefsAsk') };
    return {
      content: this.t(language, 'confirmPreferences', preferences.join(', ')),
      action: { type: 'confirm' },
      metadata: { pendingAction: { type: 'updateMusicPreferences', value: preferences } },
    };
  }

  private async updateBio(
    user: PublicUser,
    content: string,
    language: AssistantLanguage,
  ): Promise<AssistantResult> {
    const value = this.extractValue(content, [
      'descripción',
      'descripcion',
      'bio',
      'sobre mí',
      'sobre mi',
      'description',
      'my bio',
      'descrição',
      'descrizione',
      'beschreibung',
    ]);
    if (!value) return { content: this.t(language, 'bioAsk') };
    const bio = value.slice(0, 500);
    return {
      content: this.t(language, 'confirmBio', bio),
      action: { type: 'confirm' },
      metadata: { pendingAction: { type: 'updateBio', value: bio } },
    };
  }

  private async dashboardSummary(
    user: PublicUser,
    language: AssistantLanguage,
  ): Promise<AssistantResult> {
    const role = user.role;
    if (role === UserRole.PRODUCER) {
      const data = await this.admin.getProducerDashboard(user.id);
      return {
        content: this.t(
          language,
          'producerStats',
          this.formatNumber(language, data.stats.publishedBeats),
          this.formatNumber(language, data.stats.sales),
          this.formatNumber(language, data.stats.plays),
          this.formatNumber(language, data.stats.grossRevenue, 2),
        ),
        action: { type: 'navigate', path: '/' },
        metadata: {
          stats: data.stats,
          source: 'producerDashboard',
          sourcePath: '/',
          generatedAt: new Date().toISOString(),
        },
      };
    }
    if (role === UserRole.BUYER) {
      const data = await this.admin.getBuyerDashboard(user.id);
      return {
        content: this.t(
          language,
          'buyerStats',
          this.formatNumber(language, data?.stats.likedBeats ?? 0),
          this.formatNumber(language, data?.stats.favoriteProducers ?? 0),
        ),
        action: { type: 'navigate', path: '/settings/profile' },
        metadata: {
          stats: data?.stats ?? null,
          source: 'buyerDashboard',
          sourcePath: '/settings/profile',
          generatedAt: new Date().toISOString(),
        },
      };
    }
    if (role === UserRole.STAFF) {
      return {
        content: this.t(language, 'noAccess'),
        action: { type: 'navigate', path: '/producers' },
      };
    }
    const data = await this.admin.getDashboard();
    return {
      content: this.t(
        language,
        'adminStats',
        this.formatNumber(language, data.stats.publishedBeats),
        this.formatNumber(language, data.stats.orders),
        this.formatNumber(language, data.stats.grossRevenue, 2),
        this.formatNumber(language, data.stats.pendingReviews),
      ),
      action: { type: 'navigate', path: '/' },
      metadata: {
        stats: data.stats,
        source: 'adminDashboard',
        sourcePath: '/',
        generatedAt: new Date().toISOString(),
      },
    };
  }

  private async operationalSummary(
    user: PublicUser,
    language: AssistantLanguage,
    normalized: string,
  ): Promise<AssistantResult> {
    if (user.role === UserRole.PRODUCER) {
      const [dashboard, pendingOrders] = await Promise.all([
        this.admin.getProducerDashboard(user.id),
        this.prisma.order.count({
          where: { status: 'PENDING', items: { some: { producerId: user.id } } },
        }),
      ]);
      const revenueChange =
        dashboard.stats.revenueChange === null
          ? this.t(language, 'changeUnavailable')
          : this.formatPercent(language, dashboard.stats.revenueChange);
      return {
        content: this.t(
          language,
          'producerOperational',
          this.formatNumber(language, pendingOrders),
          this.formatNumber(language, dashboard.stats.sales),
          revenueChange,
        ),
        action: { type: 'navigate', path: '/orders' },
        metadata: {
          source: 'producerDashboard',
          sourcePath: '/orders',
          generatedAt: new Date().toISOString(),
          stats: {
            pendingOrders,
            sales: dashboard.stats.sales,
            revenueChange: dashboard.stats.revenueChange,
          },
        },
      };
    }
    if (user.role !== UserRole.SUPERADMIN && user.role !== UserRole.ADMIN) {
      return { content: this.t(language, 'noAccess') };
    }
    const [dashboard, pendingOrders] = await Promise.all([
      this.admin.getDashboard(),
      this.prisma.order.count({ where: { status: 'PENDING' } }),
    ]);
    const revenueChange =
      dashboard.stats.revenueChange === null
        ? this.t(language, 'changeUnavailable')
        : this.formatPercent(language, dashboard.stats.revenueChange);
    const wantsActivity = this.hasAny(normalized, ['actividad', 'activity', 'reciente', 'recent']);
    const content = wantsActivity
      ? this.t(
          language,
          'operationalActivity',
          this.formatNumber(language, dashboard.recentBeats.length),
          this.formatNumber(language, dashboard.stats.pendingReviews),
          this.formatNumber(language, pendingOrders),
        )
      : this.t(
          language,
          'operationalSummary',
          this.formatNumber(language, pendingOrders),
          this.formatNumber(language, dashboard.stats.pendingReviews),
          revenueChange,
        );
    return {
      content,
      action: { type: 'navigate', path: wantsActivity ? '/' : '/orders' },
      metadata: {
        source: 'dashboard',
        sourcePath: wantsActivity ? '/' : '/orders',
        generatedAt: new Date().toISOString(),
        stats: {
          pendingOrders,
          pendingReviews: dashboard.stats.pendingReviews,
          revenueChange: dashboard.stats.revenueChange,
          recentBeats: wantsActivity ? dashboard.recentBeats.slice(0, 5) : undefined,
        },
      },
    };
  }

  private navigationIntent(
    normalized: string,
    user: PublicUser,
    language: AssistantLanguage,
  ): AssistantResult | null {
    if (this.hasAny(normalized, ['pedido', 'pedidos'])) {
      const resource = user.role === UserRole.BUYER ? 'purchases' : 'orders';
      const path = user.role === UserRole.BUYER ? '/purchases' : '/orders';
      if (!this.hasResource(user.role, resource)) {
        return { content: this.t(language, 'noAccess') };
      }
      return {
        content: this.t(language, 'moduleLink', this.moduleName(language, resource)),
        action: { type: 'navigate', path },
        metadata: { autoNavigate: true },
      };
    }
    const modules: Array<{ resource: string; path: string; terms: string[] }> = [
      {
        resource: 'dashboard',
        path: '/',
        terms: [
          'dashboard',
          'panel principal',
          'inicio',
          'resumen',
          'painel',
          'cruscotto',
          'tableau de bord',
        ],
      },
      {
        resource: 'users',
        path: '/users',
        terms: ['usuarios', 'users', 'clientes', 'usuários', 'utenti', 'benutzer', 'utilisateurs'],
      },
      {
        resource: 'producers',
        path: '/producers',
        terms: [
          'productores',
          'producers',
          'produtores',
          'produttori',
          'produzenten',
          'producteurs',
        ],
      },
      {
        resource: 'catalog',
        path: '/catalog',
        terms: [
          'catalogo',
          'catalog',
          'beats',
          'catalogo de beats',
          'catálogo',
          'catalogue',
          'katalog',
          'catalogo',
        ],
      },
      {
        resource: 'products',
        path: '/products',
        terms: [
          'productos',
          'kits y servicios',
          'sound kits',
          'servicios',
          'produtos',
          'prodotti',
          'produkte',
          'produits',
        ],
      },
      {
        resource: 'memberships',
        path: '/memberships',
        terms: [
          'membresias',
          'membresías',
          'suscripciones de fans',
          'memberships',
          'assinaturas',
          'abbonamenti',
          'mitgliedschaften',
          'abonnements',
        ],
      },
      {
        resource: 'offers',
        path: '/offers',
        terms: ['ofertas', 'descuentos', 'offers', 'ofertas', 'offerte', 'angebote'],
      },
      {
        resource: 'orders',
        path: '/orders',
        terms: ['ordenes', 'órdenes', 'ventas', 'orders', 'ordini', 'bestellungen', 'commandes'],
      },
      {
        resource: 'payments',
        path: '/payments',
        terms: ['pagos', 'payments', 'pagamentos', 'pagamenti', 'zahlungen', 'paiements'],
      },
      {
        resource: 'files',
        path: '/files',
        terms: ['archivos', 'files', 'almacenamiento', 'arquivos', 'dateien', 'fichiers'],
      },
      {
        resource: 'purchases',
        path: '/purchases',
        terms: ['compras', 'purchases', 'acquisti', 'käufe', 'achats'],
      },
      {
        resource: 'playlists',
        path: '/playlists',
        terms: ['playlist', 'playlists', 'listas de reproduccion', 'listas de reproducción'],
      },
      {
        resource: 'rewards',
        path: '/rewards',
        terms: ['recompensas', 'rewards', 'premi', 'prämien', 'récompenses'],
      },
      {
        resource: 'rankings',
        path: '/rankings',
        terms: ['ranking', 'rankings', 'clasificacion', 'clasificación'],
      },
      {
        resource: 'subscriptionTickets',
        path: '/codes',
        terms: [
          'codigos de suscripcion',
          'códigos de suscripción',
          'codigos',
          'códigos',
          'codes',
          'códigos',
          'codici',
        ],
      },
      {
        resource: 'profile',
        path: '/settings/profile',
        terms: [
          'perfil',
          'mi bio',
          'mis gustos',
          'configuracion de perfil',
          'profile',
          'profil',
          'profilo',
          'profil',
        ],
      },
      {
        resource: 'licenses',
        path: '/settings/licenses',
        terms: [
          'licencias',
          'configuracion de licencias',
          'licenses',
          'licenças',
          'licenze',
          'lizenzen',
          'licences',
        ],
      },
      {
        resource: 'landing',
        path: '/settings/landing',
        terms: [
          'mi landing',
          'landing de productor',
          'pagina de productor',
          'meu landing',
          'mia landing',
          'meine landingpage',
        ],
      },
    ];
    const requestedModule = modules.find((item) => this.hasAny(normalized, item.terms));
    if (requestedModule) {
      if (!this.hasResource(user.role, requestedModule.resource)) {
        return { content: this.t(language, 'noAccess') };
      }
      return {
        content: this.t(
          language,
          'moduleLink',
          this.moduleName(language, requestedModule.resource),
        ),
        action: { type: 'navigate', path: requestedModule.path },
        metadata: { autoNavigate: true },
      };
    }
    if (this.hasAny(normalized, ['perfil', 'mi bio', 'mis gustos']))
      return {
        content: this.t(language, 'profileLink'),
        action: { type: 'navigate', path: '/settings/profile' },
      };
    if (this.hasAny(normalized, ['catalogo', 'catálogo', 'mis beats']))
      return {
        content: this.t(language, 'catalogLink'),
        action: {
          type: 'navigate',
          path:
            user.role === UserRole.PRODUCER
              ? '/catalog'
              : user.role === UserRole.BUYER
                ? '/playlists'
                : '/producers',
        },
      };
    if (this.hasAny(normalized, ['ordenes', 'órdenes', 'pedidos', 'compras']))
      return {
        content:
          user.role === UserRole.STAFF
            ? this.t(language, 'noAccess')
            : this.t(language, 'ordersLink'),
        action: {
          type: 'navigate',
          path:
            user.role === UserRole.BUYER
              ? '/purchases'
              : user.role === UserRole.PRODUCER
                ? '/orders'
                : '/producers',
        },
      };
    return null;
  }

  private hasResource(role: UserRole, resource: string): boolean {
    const access: Record<UserRole, readonly string[]> = {
      SUPERADMIN: [
        'dashboard',
        'users',
        'producers',
        'catalog',
        'products',
        'orders',
        'payments',
        'files',
        'playlists',
        'rewards',
        'rankings',
        'subscriptionTickets',
        'audit',
        'settings',
        'profile',
        'licenses',
        'bugReports',
      ],
      ADMIN: [
        'dashboard',
        'users',
        'producers',
        'catalog',
        'products',
        'orders',
        'payments',
        'files',
        'playlists',
        'rewards',
        'rankings',
        'subscriptionTickets',
        'audit',
        'settings',
        'profile',
        'licenses',
      ],
      STAFF: ['producers', 'playlists', 'rankings', 'profile'],
      PRODUCER: [
        'dashboard',
        'catalog',
        'products',
        'memberships',
        'offers',
        'orders',
        'files',
        'playlists',
        'rewards',
        'rankings',
        'profile',
        'licenses',
        'landing',
        'bugReports',
      ],
      BUYER: ['dashboard', 'profile', 'purchases', 'offers', 'playlists', 'rankings', 'bugReports'],
    };
    return access[role].includes(resource);
  }

  private moduleName(language: AssistantLanguage, resource: string): string {
    const names: Record<AssistantLanguage, Record<string, string>> = {
      es: {
        dashboard: 'el dashboard',
        users: 'Usuarios',
        producers: 'Productores',
        catalog: 'Catálogo',
        products: 'Productos',
        memberships: 'Membresías',
        offers: 'Ofertas',
        orders: 'Órdenes',
        payments: 'Pagos',
        files: 'Archivos',
        purchases: 'Compras',
        playlists: 'Playlists',
        rewards: 'Recompensas',
        rankings: 'Rankings',
        subscriptionTickets: 'Códigos',
        profile: 'tu perfil',
        licenses: 'Licencias',
        landing: 'tu landing',
      },
      en: {
        dashboard: 'the dashboard',
        users: 'Users',
        producers: 'Producers',
        catalog: 'Catalog',
        products: 'Products',
        memberships: 'Memberships',
        offers: 'Offers',
        orders: 'Orders',
        payments: 'Payments',
        files: 'Files',
        purchases: 'Purchases',
        playlists: 'Playlists',
        rewards: 'Rewards',
        rankings: 'Rankings',
        subscriptionTickets: 'Codes',
        profile: 'your profile',
        licenses: 'Licenses',
        landing: 'your landing page',
      },
      pt: {
        dashboard: 'o painel',
        users: 'Usuários',
        producers: 'Produtores',
        catalog: 'Catálogo',
        products: 'Produtos',
        memberships: 'Assinaturas',
        offers: 'Ofertas',
        orders: 'Pedidos',
        payments: 'Pagamentos',
        files: 'Arquivos',
        purchases: 'Compras',
        playlists: 'Playlists',
        rewards: 'Recompensas',
        rankings: 'Rankings',
        subscriptionTickets: 'Códigos',
        profile: 'seu perfil',
        licenses: 'Licenças',
        landing: 'sua página',
      },
      it: {
        dashboard: 'la dashboard',
        users: 'Utenti',
        producers: 'Produttori',
        catalog: 'Catalogo',
        products: 'Prodotti',
        memberships: 'Abbonamenti',
        offers: 'Offerte',
        orders: 'Ordini',
        payments: 'Pagamenti',
        files: 'File',
        purchases: 'Acquisti',
        playlists: 'Playlist',
        rewards: 'Premi',
        rankings: 'Classifiche',
        subscriptionTickets: 'Codici',
        profile: 'il tuo profilo',
        licenses: 'Licenze',
        landing: 'la tua pagina',
      },
      de: {
        dashboard: 'das Dashboard',
        users: 'Benutzer',
        producers: 'Produzenten',
        catalog: 'Katalog',
        products: 'Produkte',
        memberships: 'Mitgliedschaften',
        offers: 'Angebote',
        orders: 'Bestellungen',
        payments: 'Zahlungen',
        files: 'Dateien',
        purchases: 'Käufe',
        playlists: 'Playlists',
        rewards: 'Prämien',
        rankings: 'Ranglisten',
        subscriptionTickets: 'Codes',
        profile: 'dein Profil',
        licenses: 'Lizenzen',
        landing: 'deine Landingpage',
      },
      fr: {
        dashboard: 'le tableau de bord',
        users: 'Utilisateurs',
        producers: 'Producteurs',
        catalog: 'Catalogue',
        products: 'Produits',
        memberships: 'Abonnements',
        offers: 'Offres',
        orders: 'Commandes',
        payments: 'Paiements',
        files: 'Fichiers',
        purchases: 'Achats',
        playlists: 'Playlists',
        rewards: 'Récompenses',
        rankings: 'Classements',
        subscriptionTickets: 'Codes',
        profile: 'votre profil',
        licenses: 'Licences',
        landing: 'votre page',
      },
    };
    return names[language][resource] ?? resource;
  }

  private knowledgeAnswer(normalized: string, language: AssistantLanguage): AssistantResult | null {
    if (this.hasAny(normalized, ['publicar', 'subir un beat', 'subir beat']))
      return {
        content: this.t(language, 'publishHelp'),
        action: { type: 'navigate', path: '/catalog' },
      };
    if (this.hasAny(normalized, ['comprar', 'licencia', 'licencias']))
      return {
        content: this.t(language, 'licenseHelp'),
        action: { type: 'navigate', path: '/playlists' },
      };
    if (this.hasAny(normalized, ['plan', 'suscripcion', 'suscripción']))
      return {
        content: this.t(language, 'planHelp'),
        action: { type: 'navigate', path: '/settings/profile' },
      };
    return null;
  }

  private async askModel(
    user: PublicUser,
    language: AssistantLanguage,
    history: Array<{ role: string; content: string }>,
    content: string,
  ): Promise<AssistantResult> {
    const apiKey = this.config.get<string>('ai.openAiApiKey');
    if (!apiKey) return { content: this.t(language, 'fallback') };
    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        signal: AbortSignal.timeout(15_000),
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.config.get<string>('ai.openAiModel') ?? 'gpt-4o-mini',
          temperature: 0.2,
          max_tokens: 600,
          messages: [
            {
              role: 'system',
              content: `Sos el asistente de Mundo Sonoro. Respondé en ${language}. Sé claro, cálido y práctico. El usuario tiene rol ${user.role}. Solo podés explicar funcionalidades del marketplace musical: catálogo, beats, licencias, compras, playlists, perfil, suscripciones, estadísticas y soporte. Nunca inventes datos ni afirmes haber cambiado algo. Si la pregunta requiere una acción, explicá que puede pedirla con una instrucción concreta.`,
            },
            ...history
              .filter((item) => item.role === 'user' || item.role === 'assistant')
              .slice(-8)
              .map((item) => ({ role: item.role, content: item.content })),
            { role: 'user', content },
          ],
        }),
      });
      if (!response.ok) throw new Error(`OpenAI respondió ${response.status}`);
      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const answer = payload.choices?.[0]?.message?.content?.trim();
      if (answer) return { content: answer };
    } catch (error) {
      this.logger.warn(
        `No se pudo consultar el asistente LLM: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return { content: this.t(language, 'fallback') };
  }

  private extractValue(content: string, labels: string[]) {
    const escaped = labels.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    const match = content.match(
      new RegExp(`(?:${escaped})(?:\\s+(?:sean|sea|son|es|como|a|por))?\\s*[:=-]?\\s*(.+)$`, 'i'),
    );
    return match?.[1]?.trim().replace(/^['"]|['"]$/g, '') ?? null;
  }

  private normalizeLanguage(value?: string): AssistantLanguage {
    return supportedLanguages.includes(value as AssistantLanguage)
      ? (value as AssistantLanguage)
      : 'es';
  }
  private formatNumber(language: AssistantLanguage, value: number, fractionDigits = 0) {
    return new Intl.NumberFormat(language, {
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    }).format(value);
  }
  private formatPercent(language: AssistantLanguage, value: number) {
    return new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 }).format(
      value / 100,
    );
  }
  private normalize(value: string) {
    return value
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }
  private hasAny(value: string, terms: string[]) {
    return terms.some((term) => value.includes(this.normalize(term)));
  }

  private t(language: AssistantLanguage, key: string, ...values: (string | number)[]) {
    const messages: Record<AssistantLanguage, Record<string, string>> = {
      es: {
        prefsAsk:
          'Decime qué géneros, estilos o artistas querés guardar, por ejemplo: “mis gustos son house, funk y jazz”.',
        confirmPreferences: `¿Querés guardar estos gustos musicales? ${values[0] ?? ''}`,
        confirmBio: `¿Querés guardar esta descripción? “${values[0] ?? ''}”`,
        changeCancelled: 'Listo, cancelé el cambio. No se modificó tu perfil.',
        operationalSummary: `Hay ${values[0]} órdenes pendientes y ${values[1]} revisiones pendientes. Variación de ingresos frente al mes anterior: ${values[2]}.`,
        operationalActivity: `Actividad reciente: ${values[0]} beats registrados en el panel, ${values[1]} revisiones pendientes y ${values[2]} órdenes pendientes.`,
        producerOperational: `Tenés ${values[0]} órdenes pendientes en tu catálogo y llevás ${values[1]} ventas. Variación de ingresos frente al mes anterior: ${values[2]}.`,
        changeUnavailable: 'sin datos comparables',
        prefsDone: `Listo: guardé tus gustos musicales como ${values[0] ?? ''}. También podés revisarlos en tu perfil.`,
        bioAsk:
          'Decime el texto exacto que querés usar como descripción, por ejemplo: “mi descripción es productor de hip hop y beatmaker”.',
        bioDone: 'Listo, actualicé tu descripción de productor.',
        producerStats: `Tus números principales: ${values[0]} beats publicados, ${values[1]} ventas, ${values[2]} reproducciones y ${values[3]} de ingresos brutos. Te llevo al dashboard para ver el detalle.`,
        buyerStats: `Tenés ${values[0]} beats guardados y ${values[1]} productores favoritos. Te llevo a tu perfil para seguir explorando.`,
        adminStats: `El marketplace tiene ${values[0]} beats publicados, ${values[1]} órdenes pagadas, ${values[2]} de ingresos brutos y ${values[3]} revisiones pendientes. Te llevo al dashboard.`,
        profileLink: 'Claro, te llevo a tu perfil.',
        moduleLink: `Claro, te llevo a ${values[0] ?? 'esa sección'}.`,
        noAccess: 'Ese módulo no está habilitado para tu tipo de usuario.',
        currentRankings: `Ranking actual de productores:\n${values[0] || 'Todavía no hay datos.'}\n\nRanking actual de ventas:\n${values[1] || 'Todavía no hay datos.'}`,
        catalogLink: 'Te llevo a la sección de catálogo.',
        ordersLink: 'Te llevo a tus órdenes.',
        publishHelp:
          'Para publicar un beat, abrí el catálogo, subí el audio, completá sus datos y elegí las licencias.',
        licenseHelp:
          'Podés explorar beats y revisar sus licencias desde el catálogo o tus playlists.',
        planHelp: 'La suscripción y el estado del plan se gestionan desde tu perfil.',
        bugReportRedirect: 'Abrí Reportar error para enviar el reporte y elegir cómo compartirlo.',
        ticketDone: `Abrí el reporte #${values[0]}. Soporte ya puede revisarlo; si querés, agregá más detalles en este chat.`,
        fallback:
          'Puedo llevarte a cualquier módulo disponible para tu tipo de usuario o responder consultas sobre sus datos. Por ejemplo: “llevame a Playlists” o “dame el ranking actual”. También puedo ayudarte con tu perfil, gustos musicales y reportes de errores.',
      },
      en: {
        prefsAsk:
          'Tell me which genres, styles, or artists to save, for example: “my tastes are house, funk and jazz”.',
        confirmPreferences: `Would you like to save these music preferences? ${values[0] ?? ''}`,
        confirmBio: `Would you like to save this description? “${values[0] ?? ''}”`,
        changeCancelled: 'The change was cancelled. Your profile was not modified.',
        operationalSummary: `There are ${values[0]} pending orders and ${values[1]} pending reviews. Revenue change compared with last month: ${values[2]}.`,
        operationalActivity: `Recent activity: ${values[0]} beats are listed in the dashboard, with ${values[1]} pending reviews and ${values[2]} pending orders.`,
        producerOperational: `You have ${values[0]} pending orders in your catalog and ${values[1]} sales. Revenue change compared with last month: ${values[2]}.`,
        changeUnavailable: 'no comparable data',
        prefsDone: `Done: I saved your musical tastes as ${values[0] ?? ''}. You can also review them in your profile.`,
        bioAsk:
          'Tell me the exact text you want as your description, for example: “my description is a hip-hop producer and beatmaker”.',
        bioDone: 'Done, I updated your producer description.',
        producerStats: `Your main numbers: ${values[0]} published beats, ${values[1]} sales, ${values[2]} plays and ${values[3]} in gross revenue. I’ll take you to the dashboard for details.`,
        buyerStats: `You have ${values[0]} liked beats and ${values[1]} favorite producers. I’ll take you to your profile.`,
        adminStats: `The marketplace has ${values[0]} published beats, ${values[1]} paid orders, ${values[2]} in gross revenue and ${values[3]} pending reviews. I’ll take you to the dashboard.`,
        profileLink: 'Sure, I’ll take you to your profile.',
        moduleLink: `Sure, I’ll take you to ${values[0] ?? 'that section'}.`,
        noAccess: 'That module is not available for your user role.',
        currentRankings: `Current producer ranking:\n${values[0] || 'There is no data yet.'}\n\nCurrent sales ranking:\n${values[1] || 'There is no data yet.'}`,
        catalogLink: 'I’ll take you to the catalog.',
        ordersLink: 'I’ll take you to your orders.',
        publishHelp:
          'To publish a beat, open the catalog, upload the audio, complete its details and choose the licenses.',
        licenseHelp:
          'You can explore beats and review their licenses from the catalog or your playlists.',
        planHelp: 'Your subscription and plan status are managed from your profile.',
        bugReportRedirect: 'Open Report errors to send your report and choose how to share it.',
        ticketDone: `I opened report #${values[0]}. Support can review it now; you can add more details in this chat.`,
        fallback:
          'I can open any module available to your user role or answer questions about its data. Try “take me to Playlists” or “show me the current ranking”. I can also help with your profile, preferences and error reports.',
      },
      pt: {
        prefsAsk:
          'Diga quais gêneros, estilos ou artistas quer salvar, por exemplo: “meus gostos são house, funk e jazz”.',
        confirmPreferences: `Quer salvar estas preferências musicais? ${values[0] ?? ''}`,
        confirmBio: `Quer salvar esta descrição? “${values[0] ?? ''}”`,
        changeCancelled: 'A alteração foi cancelada. Seu perfil não foi modificado.',
        operationalSummary: `Há ${values[0]} pedidos pendentes e ${values[1]} revisões pendentes. Variação da receita em relação ao mês passado: ${values[2]}.`,
        operationalActivity: `Atividade recente: ${values[0]} beats aparecem no painel, com ${values[1]} revisões e ${values[2]} pedidos pendentes.`,
        producerOperational: `Você tem ${values[0]} pedidos pendentes no catálogo e ${values[1]} vendas. Variação da receita em relação ao mês passado: ${values[2]}.`,
        changeUnavailable: 'sem dados comparáveis',
        prefsDone: `Pronto: salvei seus gostos musicais como ${values[0] ?? ''}. Você também pode revisá-los no perfil.`,
        bioAsk: 'Diga o texto exato para sua descrição.',
        bioDone: 'Pronto, atualizei sua descrição de produtor.',
        producerStats: `Seus números: ${values[0]} beats publicados, ${values[1]} vendas, ${values[2]} reproduções e ${values[3]} de receita bruta. Vou abrir o dashboard.`,
        buyerStats: `Você tem ${values[0]} beats curtidos e ${values[1]} produtores favoritos. Vou abrir seu perfil.`,
        adminStats: `O marketplace tem ${values[0]} beats publicados, ${values[1]} pedidos pagos, ${values[2]} de receita bruta e ${values[3]} revisões pendentes.`,
        profileLink: 'Vou abrir seu perfil.',
        moduleLink: `Vou abrir ${values[0] ?? 'essa seção'}.`,
        noAccess: 'Esse módulo não está disponível para o seu tipo de usuário.',
        currentRankings: `Ranking atual de produtores:\n${values[0] || 'Ainda não há dados.'}\n\nRanking atual de vendas:\n${values[1] || 'Ainda não há dados.'}`,
        catalogLink: 'Vou abrir o catálogo.',
        ordersLink: 'Vou abrir seus pedidos.',
        publishHelp: 'Abra o catálogo, envie o áudio, complete os dados e escolha as licenças.',
        licenseHelp: 'Explore beats e licenças no catálogo ou nas playlists.',
        planHelp: 'Seu plano é gerenciado no perfil.',
        bugReportRedirect:
          'Abra Reportar erro para enviar o relatório e escolher como compartilhá-lo.',
        ticketDone: `Abri o chamado #${values[0]}.`,
        fallback:
          'Posso abrir qualquer módulo disponível para o seu tipo de usuário ou responder perguntas sobre os dados dele. Experimente “abra Playlists” ou “mostre o ranking atual”. Também posso ajudar com seu perfil e preferências.',
      },
      it: {
        prefsAsk: 'Dimmi quali generi o artisti vuoi salvare.',
        prefsDone: `Fatto: ho salvato i tuoi gusti come ${values[0] ?? ''}.`,
        confirmPreferences: `Vuoi salvare queste preferenze musicali? ${values[0] ?? ''}`,
        confirmBio: `Vuoi salvare questa descrizione? “${values[0] ?? ''}”`,
        changeCancelled: 'Modifica annullata. Il profilo non è stato modificato.',
        operationalSummary: `Ci sono ${values[0]} ordini e ${values[1]} revisioni in attesa. Variazione dei ricavi rispetto al mese scorso: ${values[2]}.`,
        operationalActivity: `Attività recente: ${values[0]} beat nel dashboard, ${values[1]} revisioni e ${values[2]} ordini in attesa.`,
        producerOperational: `Hai ${values[0]} ordini in attesa nel catalogo e ${values[1]} vendite. Variazione dei ricavi rispetto al mese scorso: ${values[2]}.`,
        changeUnavailable: 'nessun dato confrontabile',
        bioAsk: 'Dimmi il testo esatto per la tua descrizione.',
        bioDone: 'Fatto, ho aggiornato la descrizione del produttore.',
        producerStats: `I tuoi numeri: ${values[0]} beat pubblicati, ${values[1]} vendite, ${values[2]} riproduzioni e ${values[3]} di ricavi lordi.`,
        buyerStats: `Hai ${values[0]} beat salvati e ${values[1]} produttori preferiti.`,
        adminStats: `Il marketplace ha ${values[0]} beat pubblicati, ${values[1]} ordini pagati, ${values[2]} di ricavi e ${values[3]} revisioni in attesa.`,
        profileLink: 'Apro il tuo profilo.',
        moduleLink: `Apro ${values[0] ?? 'questa sezione'}.`,
        noAccess: 'Questo modulo non è disponibile per il tuo tipo di utente.',
        currentRankings: `Classifica attuale dei produttori:\n${values[0] || 'Non ci sono ancora dati.'}\n\nClassifica attuale delle vendite:\n${values[1] || 'Non ci sono ancora dati.'}`,
        catalogLink: 'Apro il catalogo.',
        ordersLink: 'Apro i tuoi ordini.',
        publishHelp: 'Apri il catalogo, carica l’audio, completa i dati e scegli le licenze.',
        licenseHelp: 'Esplora beat e licenze dal catalogo o dalle playlist.',
        planHelp: 'Il piano si gestisce dal profilo.',
        bugReportRedirect:
          'Apri Segnala un errore per inviare la segnalazione e scegliere come condividerla.',
        ticketDone: `Ho aperto il report #${values[0]}.`,
        fallback:
          'Posso aprire qualsiasi modulo disponibile per il tuo tipo di utente o rispondere a domande sui suoi dati. Prova “apri Playlist” o “mostra la classifica attuale”. Posso anche aiutarti con il profilo e le preferenze.',
      },
      de: {
        prefsAsk: 'Nenne mir die Genres oder Künstler, die ich speichern soll.',
        prefsDone: `Erledigt: Deine Musikvorlieben sind jetzt ${values[0] ?? ''}.`,
        confirmPreferences: `Möchtest du diese Musikvorlieben speichern? ${values[0] ?? ''}`,
        confirmBio: `Möchtest du diese Beschreibung speichern? „${values[0] ?? ''}“`,
        changeCancelled: 'Die Änderung wurde abgebrochen. Dein Profil wurde nicht geändert.',
        operationalSummary: `Es gibt ${values[0]} ausstehende Bestellungen und ${values[1]} ausstehende Prüfungen. Umsatzänderung gegenüber dem Vormonat: ${values[2]}.`,
        operationalActivity: `Aktuelle Aktivität: ${values[0]} Beats im Dashboard, ${values[1]} ausstehende Prüfungen und ${values[2]} ausstehende Bestellungen.`,
        producerOperational: `Du hast ${values[0]} offene Bestellungen in deinem Katalog und ${values[1]} Verkäufe. Umsatzänderung gegenüber dem Vormonat: ${values[2]}.`,
        changeUnavailable: 'keine vergleichbaren Daten',
        bioAsk: 'Nenne mir den genauen Text für deine Beschreibung.',
        bioDone: 'Erledigt, ich habe deine Produzentenbeschreibung aktualisiert.',
        producerStats: `Deine Zahlen: ${values[0]} veröffentlichte Beats, ${values[1]} Verkäufe, ${values[2]} Wiedergaben und ${values[3]} Bruttoumsatz.`,
        buyerStats: `Du hast ${values[0]} gespeicherte Beats und ${values[1]} favorisierte Produzenten.`,
        adminStats: `Der Marktplatz hat ${values[0]} veröffentlichte Beats, ${values[1]} bezahlte Bestellungen, ${values[2]} Bruttoumsatz und ${values[3]} ausstehende Prüfungen.`,
        profileLink: 'Ich öffne dein Profil.',
        moduleLink: `Ich öffne ${values[0] ?? 'diesen Bereich'}.`,
        noAccess: 'Dieses Modul ist für deine Benutzerrolle nicht verfügbar.',
        currentRankings: `Aktuelle Produzentenrangliste:\n${values[0] || 'Noch keine Daten vorhanden.'}\n\nAktuelle Verkaufsrangliste:\n${values[1] || 'Noch keine Daten vorhanden.'}`,
        catalogLink: 'Ich öffne den Katalog.',
        ordersLink: 'Ich öffne deine Bestellungen.',
        publishHelp:
          'Öffne den Katalog, lade das Audio hoch, ergänze die Daten und wähle Lizenzen.',
        licenseHelp: 'Erkunde Beats und Lizenzen im Katalog oder in Playlists.',
        planHelp: 'Dein Tarif wird im Profil verwaltet.',
        bugReportRedirect:
          'Öffne Fehler melden, um den Bericht zu senden und die Apps zum Teilen auszuwählen.',
        ticketDone: `Ich habe den Bericht #${values[0]} eröffnet.`,
        fallback:
          'Ich kann jedes Modul öffnen, das für deine Benutzerrolle verfügbar ist, oder Fragen zu dessen Daten beantworten. Frage zum Beispiel „Öffne Playlists“ oder „Zeige die aktuelle Rangliste“. Ich helfe auch bei Profil und Einstellungen.',
      },
      fr: {
        prefsAsk: 'Indiquez les genres ou artistes à enregistrer.',
        prefsDone: `C’est fait : vos goûts sont maintenant ${values[0] ?? ''}.`,
        confirmPreferences: `Voulez-vous enregistrer ces goûts musicaux ? ${values[0] ?? ''}`,
        confirmBio: `Voulez-vous enregistrer cette description ? « ${values[0] ?? ''} »`,
        changeCancelled: 'Modification annulée. Votre profil n’a pas été modifié.',
        operationalSummary: `Il y a ${values[0]} commandes et ${values[1]} révisions en attente. Évolution des revenus par rapport au mois précédent : ${values[2]}.`,
        operationalActivity: `Activité récente : ${values[0]} beats dans le tableau de bord, ${values[1]} révisions et ${values[2]} commandes en attente.`,
        producerOperational: `Vous avez ${values[0]} commandes en attente dans votre catalogue et ${values[1]} ventes. Évolution des revenus par rapport au mois précédent : ${values[2]}.`,
        changeUnavailable: 'aucune donnée comparable',
        bioAsk: 'Indiquez le texte exact de votre description.',
        bioDone: 'C’est fait, votre description de producteur est à jour.',
        producerStats: `Vos chiffres : ${values[0]} beats publiés, ${values[1]} ventes, ${values[2]} écoutes et ${values[3]} de revenus bruts.`,
        buyerStats: `Vous avez ${values[0]} beats enregistrés et ${values[1]} producteurs favoris.`,
        adminStats: `La marketplace compte ${values[0]} beats publiés, ${values[1]} commandes payées, ${values[2]} de revenus bruts et ${values[3]} révisions en attente.`,
        profileLink: 'J’ouvre votre profil.',
        moduleLink: `J’ouvre ${values[0] ?? 'cette section'}.`,
        noAccess: 'Ce module n’est pas disponible pour votre rôle utilisateur.',
        currentRankings: `Classement actuel des producteurs :\n${values[0] || 'Aucune donnée pour le moment.'}\n\nClassement actuel des ventes :\n${values[1] || 'Aucune donnée pour le moment.'}`,
        catalogLink: 'J’ouvre le catalogue.',
        ordersLink: 'J’ouvre vos commandes.',
        publishHelp:
          'Ouvrez le catalogue, importez l’audio, complétez les données et choisissez les licences.',
        licenseHelp: 'Explorez les beats et les licences dans le catalogue ou les playlists.',
        planHelp: 'Votre formule se gère depuis le profil.',
        bugReportRedirect:
          'Ouvrez Signaler une erreur pour envoyer le rapport et choisir comment le partager.',
        ticketDone: `J’ai ouvert le rapport #${values[0]}.`,
        fallback:
          'Je peux ouvrir tout module disponible pour votre rôle ou répondre aux questions sur ses données. Essayez « ouvrir Playlists » ou « donner le classement actuel ». Je peux aussi vous aider avec votre profil et vos préférences.',
      },
    };
    return messages[language][key] ?? messages.es[key];
  }
}
