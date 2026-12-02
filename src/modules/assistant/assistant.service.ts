import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { PublicUser } from '../identity/identity.service';
import { AdminService } from '../admin/admin.service';
import { UsersService } from '../users/users.service';
import { SendAssistantMessageDto } from './dto/send-message.dto';

type AssistantAction = { type: 'navigate' | 'ticket'; path?: string; label?: string; id?: string };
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
    history: Array<{ role: string; content: string }>,
  ): Promise<AssistantResult> {
    const normalized = this.normalize(content);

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
      return this.createTicket(user, content, language, pagePath, conversationId);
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

    const navigation = this.navigationIntent(normalized, user, language);
    if (navigation) return navigation;

    const knowledge = this.knowledgeAnswer(normalized, language);
    if (knowledge) return knowledge;

    return this.askModel(user, language, history, content);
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
    const profile = await this.users.updateProfile(user.id, { musicPreferences: preferences });
    return {
      content: this.t(language, 'prefsDone', preferences.join(', ')),
      action: { type: 'navigate', path: '/settings/profile' },
      metadata: { musicPreferences: profile.musicPreferences },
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
    await this.users.updateProfile(user.id, { bio });
    return {
      content: this.t(language, 'bioDone'),
      action: { type: 'navigate', path: '/settings/profile' },
      metadata: { bio },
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
          data.stats.publishedBeats,
          data.stats.sales,
          data.stats.plays,
          data.stats.grossRevenue.toFixed(2),
        ),
        action: { type: 'navigate', path: '/' },
        metadata: { stats: data.stats },
      };
    }
    if (role === UserRole.BUYER) {
      const data = await this.admin.getBuyerDashboard(user.id);
      return {
        content: this.t(
          language,
          'buyerStats',
          data?.stats.likedBeats ?? 0,
          data?.stats.favoriteProducers ?? 0,
        ),
        action: { type: 'navigate', path: '/settings/profile' },
        metadata: { stats: data?.stats ?? null },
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
        data.stats.publishedBeats,
        data.stats.orders,
        data.stats.grossRevenue.toFixed(2),
        data.stats.pendingReviews,
      ),
      action: { type: 'navigate', path: '/' },
      metadata: { stats: data.stats },
    };
  }

  private navigationIntent(
    normalized: string,
    user: PublicUser,
    language: AssistantLanguage,
  ): AssistantResult | null {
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

  private async createTicket(
    user: PublicUser,
    content: string,
    language: AssistantLanguage,
    pagePath?: string,
    conversationId?: string,
  ): Promise<AssistantResult> {
    const ticket = await this.prisma.supportTicket.create({
      data: {
        reporterId: user.id,
        conversationId,
        title: content.slice(0, 180),
        description: `Reporte creado desde el asistente.\n\n${content}`,
        pagePath: pagePath?.slice(0, 300),
      },
    });
    return {
      content: this.t(language, 'ticketDone', ticket.id.slice(0, 8)),
      action: { type: 'ticket', id: ticket.id },
      metadata: { ticketId: ticket.id, status: ticket.status },
    };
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
        prefsDone: `Listo: guardé tus gustos musicales como ${values[0] ?? ''}. También podés revisarlos en tu perfil.`,
        bioAsk:
          'Decime el texto exacto que querés usar como descripción, por ejemplo: “mi descripción es productor de hip hop y beatmaker”.',
        bioDone: 'Listo, actualicé tu descripción de productor.',
        producerStats: `Tus números principales: ${values[0]} beats publicados, ${values[1]} ventas, ${values[2]} reproducciones y ${values[3]} de ingresos brutos. Te llevo al dashboard para ver el detalle.`,
        buyerStats: `Tenés ${values[0]} beats guardados y ${values[1]} productores favoritos. Te llevo a tu perfil para seguir explorando.`,
        adminStats: `El marketplace tiene ${values[0]} beats publicados, ${values[1]} órdenes pagadas, ${values[2]} de ingresos brutos y ${values[3]} revisiones pendientes. Te llevo al dashboard.`,
        profileLink: 'Claro, te llevo a tu perfil.',
        catalogLink: 'Te llevo a la sección de catálogo.',
        ordersLink: 'Te llevo a tus órdenes.',
        publishHelp:
          'Para publicar un beat, abrí el catálogo, subí el audio, completá sus datos y elegí las licencias.',
        licenseHelp:
          'Podés explorar beats y revisar sus licencias desde el catálogo o tus playlists.',
        planHelp: 'La suscripción y el estado del plan se gestionan desde tu perfil.',
        ticketDone: `Abrí el reporte #${values[0]}. Soporte ya puede revisarlo; si querés, agregá más detalles en este chat.`,
        fallback:
          'Puedo ayudarte con tu perfil, gustos musicales, descripción, catálogo, licencias, estadísticas y reportes de errores. Probá pedir algo concreto, por ejemplo: “cambiá mis gustos a house y jazz”.',
      },
      en: {
        prefsAsk:
          'Tell me which genres, styles, or artists to save, for example: “my tastes are house, funk and jazz”.',
        prefsDone: `Done: I saved your musical tastes as ${values[0] ?? ''}. You can also review them in your profile.`,
        bioAsk:
          'Tell me the exact text you want as your description, for example: “my description is a hip-hop producer and beatmaker”.',
        bioDone: 'Done, I updated your producer description.',
        producerStats: `Your main numbers: ${values[0]} published beats, ${values[1]} sales, ${values[2]} plays and ${values[3]} in gross revenue. I’ll take you to the dashboard for details.`,
        buyerStats: `You have ${values[0]} liked beats and ${values[1]} favorite producers. I’ll take you to your profile.`,
        adminStats: `The marketplace has ${values[0]} published beats, ${values[1]} paid orders, ${values[2]} in gross revenue and ${values[3]} pending reviews. I’ll take you to the dashboard.`,
        profileLink: 'Sure, I’ll take you to your profile.',
        catalogLink: 'I’ll take you to the catalog.',
        ordersLink: 'I’ll take you to your orders.',
        publishHelp:
          'To publish a beat, open the catalog, upload the audio, complete its details and choose the licenses.',
        licenseHelp:
          'You can explore beats and review their licenses from the catalog or your playlists.',
        planHelp: 'Your subscription and plan status are managed from your profile.',
        ticketDone: `I opened report #${values[0]}. Support can review it now; you can add more details in this chat.`,
        fallback:
          'I can help with your profile, musical tastes, description, catalog, licenses, statistics and error reports. Try a concrete request, such as: “change my tastes to house and jazz”.',
      },
      pt: {
        prefsAsk:
          'Diga quais gêneros, estilos ou artistas quer salvar, por exemplo: “meus gostos são house, funk e jazz”.',
        prefsDone: `Pronto: salvei seus gostos musicais como ${values[0] ?? ''}. Você também pode revisá-los no perfil.`,
        bioAsk: 'Diga o texto exato para sua descrição.',
        bioDone: 'Pronto, atualizei sua descrição de produtor.',
        producerStats: `Seus números: ${values[0]} beats publicados, ${values[1]} vendas, ${values[2]} reproduções e ${values[3]} de receita bruta. Vou abrir o dashboard.`,
        buyerStats: `Você tem ${values[0]} beats curtidos e ${values[1]} produtores favoritos. Vou abrir seu perfil.`,
        adminStats: `O marketplace tem ${values[0]} beats publicados, ${values[1]} pedidos pagos, ${values[2]} de receita bruta e ${values[3]} revisões pendentes.`,
        profileLink: 'Vou abrir seu perfil.',
        catalogLink: 'Vou abrir o catálogo.',
        ordersLink: 'Vou abrir seus pedidos.',
        publishHelp: 'Abra o catálogo, envie o áudio, complete os dados e escolha as licenças.',
        licenseHelp: 'Explore beats e licenças no catálogo ou nas playlists.',
        planHelp: 'Seu plano é gerenciado no perfil.',
        ticketDone: `Abri o chamado #${values[0]}.`,
        fallback:
          'Posso ajudar com perfil, gostos musicais, descrição, catálogo, licenças, estatísticas e erros.',
      },
      it: {
        prefsAsk: 'Dimmi quali generi o artisti vuoi salvare.',
        prefsDone: `Fatto: ho salvato i tuoi gusti come ${values[0] ?? ''}.`,
        bioAsk: 'Dimmi il testo esatto per la tua descrizione.',
        bioDone: 'Fatto, ho aggiornato la descrizione del produttore.',
        producerStats: `I tuoi numeri: ${values[0]} beat pubblicati, ${values[1]} vendite, ${values[2]} riproduzioni e ${values[3]} di ricavi lordi.`,
        buyerStats: `Hai ${values[0]} beat salvati e ${values[1]} produttori preferiti.`,
        adminStats: `Il marketplace ha ${values[0]} beat pubblicati, ${values[1]} ordini pagati, ${values[2]} di ricavi e ${values[3]} revisioni in attesa.`,
        profileLink: 'Apro il tuo profilo.',
        catalogLink: 'Apro il catalogo.',
        ordersLink: 'Apro i tuoi ordini.',
        publishHelp: 'Apri il catalogo, carica l’audio, completa i dati e scegli le licenze.',
        licenseHelp: 'Esplora beat e licenze dal catalogo o dalle playlist.',
        planHelp: 'Il piano si gestisce dal profilo.',
        ticketDone: `Ho aperto il report #${values[0]}.`,
        fallback:
          'Posso aiutarti con profilo, gusti musicali, descrizione, catalogo, licenze, statistiche ed errori.',
      },
      de: {
        prefsAsk: 'Nenne mir die Genres oder Künstler, die ich speichern soll.',
        prefsDone: `Erledigt: Deine Musikvorlieben sind jetzt ${values[0] ?? ''}.`,
        bioAsk: 'Nenne mir den genauen Text für deine Beschreibung.',
        bioDone: 'Erledigt, ich habe deine Produzentenbeschreibung aktualisiert.',
        producerStats: `Deine Zahlen: ${values[0]} veröffentlichte Beats, ${values[1]} Verkäufe, ${values[2]} Wiedergaben und ${values[3]} Bruttoumsatz.`,
        buyerStats: `Du hast ${values[0]} gespeicherte Beats und ${values[1]} favorisierte Produzenten.`,
        adminStats: `Der Marktplatz hat ${values[0]} veröffentlichte Beats, ${values[1]} bezahlte Bestellungen, ${values[2]} Bruttoumsatz und ${values[3]} ausstehende Prüfungen.`,
        profileLink: 'Ich öffne dein Profil.',
        catalogLink: 'Ich öffne den Katalog.',
        ordersLink: 'Ich öffne deine Bestellungen.',
        publishHelp:
          'Öffne den Katalog, lade das Audio hoch, ergänze die Daten und wähle Lizenzen.',
        licenseHelp: 'Erkunde Beats und Lizenzen im Katalog oder in Playlists.',
        planHelp: 'Dein Tarif wird im Profil verwaltet.',
        ticketDone: `Ich habe den Bericht #${values[0]} eröffnet.`,
        fallback:
          'Ich helfe dir bei Profil, Musikvorlieben, Beschreibung, Katalog, Lizenzen, Statistiken und Fehlern.',
      },
      fr: {
        prefsAsk: 'Indiquez les genres ou artistes à enregistrer.',
        prefsDone: `C’est fait : vos goûts sont maintenant ${values[0] ?? ''}.`,
        bioAsk: 'Indiquez le texte exact de votre description.',
        bioDone: 'C’est fait, votre description de producteur est à jour.',
        producerStats: `Vos chiffres : ${values[0]} beats publiés, ${values[1]} ventes, ${values[2]} écoutes et ${values[3]} de revenus bruts.`,
        buyerStats: `Vous avez ${values[0]} beats enregistrés et ${values[1]} producteurs favoris.`,
        adminStats: `La marketplace compte ${values[0]} beats publiés, ${values[1]} commandes payées, ${values[2]} de revenus bruts et ${values[3]} révisions en attente.`,
        profileLink: 'J’ouvre votre profil.',
        catalogLink: 'J’ouvre le catalogue.',
        ordersLink: 'J’ouvre vos commandes.',
        publishHelp:
          'Ouvrez le catalogue, importez l’audio, complétez les données et choisissez les licences.',
        licenseHelp: 'Explorez les beats et les licences dans le catalogue ou les playlists.',
        planHelp: 'Votre formule se gère depuis le profil.',
        ticketDone: `J’ai ouvert le rapport #${values[0]}.`,
        fallback:
          'Je peux vous aider avec le profil, les goûts musicaux, la description, le catalogue, les licences, les statistiques et les erreurs.',
      },
    };
    return messages[language][key] ?? messages.es[key];
  }
}
