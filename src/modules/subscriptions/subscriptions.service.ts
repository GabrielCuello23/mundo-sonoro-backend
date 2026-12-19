import {
  BadRequestException,
  Injectable,
  NotFoundException,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import {
  Prisma,
  BeatStatus,
  ProducerPlan,
  ProducerSubscriptionPaymentKind,
  ProducerSubscriptionStatus,
  UserRole,
} from '@prisma/client';
import { randomInt } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import { RedeemSubscriptionTicketDto } from './dto/redeem-subscription-ticket.dto';
import { ListSubscriptionTicketsDto } from './dto/list-subscription-tickets.dto';
import { addCalendarMonths } from './subscription-ticket.utils';
import { IdentityService } from '../identity/identity.service';
import { NotificationsService } from '../notifications/notifications.service';

export const PRODUCER_TRIAL_DAYS = 7;
export const PRODUCER_TRIAL_BEAT_LIMIT = 10;
export const PRODUCER_FREE_ACCESS_BEAT_LIMIT = 20;
export const MAX_PRODUCER_FREE_ACCESS_BEAT_LIMIT = 10_000;
export const PRODUCER_MONTHLY_PRICE_CENTS = 100;
export const PRODUCER_PRO_PRICE_CENTS = 100;
export const PRODUCER_MONTHLY_CURRENCY = 'ARS';

export const PRODUCER_PLAN_PRICES = {
  [ProducerPlan.MONTHLY]: PRODUCER_MONTHLY_PRICE_CENTS,
  [ProducerPlan.PRO]: PRODUCER_PRO_PRICE_CENTS,
} as const;

const SUBSCRIPTION_TICKET_MIN = 100_000_000;
const SUBSCRIPTION_TICKET_MAX = 1_000_000_000;

export type ProducerAccessSource = 'TRIAL' | 'FREE_ACCESS' | 'PAID' | 'NONE';

export function getProducerUploadPolicy(input: {
  status: ProducerSubscriptionStatus;
  isFree: boolean;
  beatCount: number;
  freeAccessBeatLimit?: number;
}) {
  if (input.isFree) {
    const beatLimit = input.freeAccessBeatLimit ?? PRODUCER_FREE_ACCESS_BEAT_LIMIT;
    return {
      accessSource: 'FREE_ACCESS' as ProducerAccessSource,
      canUpload: input.beatCount < beatLimit,
      beatLimit,
    };
  }
  if (input.status === ProducerSubscriptionStatus.TRIAL) {
    return {
      accessSource: 'TRIAL' as ProducerAccessSource,
      canUpload: input.beatCount < PRODUCER_TRIAL_BEAT_LIMIT,
      beatLimit: PRODUCER_TRIAL_BEAT_LIMIT,
    };
  }
  if (input.status === ProducerSubscriptionStatus.ACTIVE) {
    return {
      accessSource: 'PAID' as ProducerAccessSource,
      canUpload: true,
      beatLimit: null,
    };
  }
  return { accessSource: 'NONE' as ProducerAccessSource, canUpload: false, beatLimit: null };
}

export function isProducerSubscriptionActive(
  subscription: {
    status: ProducerSubscriptionStatus;
    trialEndsAt: Date;
    freeAccessEndsAt: Date | null;
    currentPeriodEndsAt: Date | null;
  },
  now = new Date(),
): boolean {
  if (subscription.freeAccessEndsAt && subscription.freeAccessEndsAt > now) return true;
  if (subscription.status === ProducerSubscriptionStatus.TRIAL)
    return subscription.trialEndsAt > now;
  if (subscription.status === ProducerSubscriptionStatus.ACTIVE)
    return !subscription.currentPeriodEndsAt || subscription.currentPeriodEndsAt > now;
  return false;
}

@Injectable()
export class SubscriptionsService implements OnModuleInit, OnModuleDestroy {
  private remindersRunning = false;
  private inactivityTimer?: ReturnType<typeof setInterval>;
  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: IdentityService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    this.inactivityTimer = setInterval(
      () => void this.processInactivityReminders(),
      60 * 60 * 1000,
    );
    this.inactivityTimer.unref?.();
    void this.processInactivityReminders();
  }

  onModuleDestroy() {
    if (this.inactivityTimer) clearInterval(this.inactivityTimer);
  }

  async processInactivityReminders(now = new Date()) {
    if (this.remindersRunning) return;
    this.remindersRunning = true;
    try {
      const subscriptions = await this.prisma.producerSubscription.findMany({
        where: {
          user: { role: UserRole.PRODUCER, isActive: true },
          OR: [{ status: ProducerSubscriptionStatus.TRIAL }, { freeAccessEndsAt: { gt: now } }],
        },
        include: { user: { select: { id: true, email: true, displayName: true } } },
      });
      for (const subscription of subscriptions) {
        const lastBeat = await this.prisma.beat.findFirst({
          where: {
            ownerId: subscription.userId,
            status: 'PUBLISHED',
            OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }],
          },
          orderBy: { updatedAt: 'desc' },
          select: { updatedAt: true },
        });
        const activityAt =
          lastBeat?.updatedAt ?? subscription.currentPeriodStartedAt ?? subscription.trialStartedAt;
        const days = Math.floor((now.getTime() - activityAt.getTime()) / 86_400_000);
        if (days >= 30) {
          await this.prisma.producerSubscription.update({
            where: { id: subscription.id },
            data: {
              status:
                subscription.currentPeriodEndsAt &&
                subscription.currentPeriodEndsAt > now &&
                subscription.lastPaymentStatus !== 'free_ticket'
                  ? ProducerSubscriptionStatus.ACTIVE
                  : ProducerSubscriptionStatus.EXPIRED,
              freeAccessEndsAt: null,
              lastInactivityReminderAt: now,
            },
          });
          continue;
        }
        if (
          days < 20 ||
          (subscription.lastInactivityReminderAt &&
            now.getTime() - subscription.lastInactivityReminderAt.getTime() < 2 * 86_400_000)
        )
          continue;
        const daysLeft = 30 - days;
        await this.notifications.create({
          userId: subscription.userId,
          type: 'PRODUCER_INACTIVITY',
          title: 'Publicá un beat para conservar tu acceso gratis',
          message: `Hace ${days} días que no publicás. Te quedan ${daysLeft} días para publicar un beat y conservar el beneficio gratuito.`,
        });
        await this.identity.sendProducerInactivityEmail(
          subscription.user.email,
          subscription.user.displayName,
          daysLeft,
        );
        await this.prisma.producerSubscription.update({
          where: { id: subscription.id },
          data: { lastInactivityReminderAt: now },
        });
      }
    } catch (error) {
      console.error('Producer inactivity processing failed; the next run will retry.', error);
    } finally {
      this.remindersRunning = false;
    }
  }

  async listTickets(query: ListSubscriptionTicketsDto = new ListSubscriptionTicketsDto()) {
    const search = query.q?.trim().slice(0, 120);
    const where: Prisma.ProducerSubscriptionTicketWhereInput = {
      ...(query.status === 'available' ? { usedAt: null } : {}),
      ...(query.status === 'used' ? { usedAt: { not: null } } : {}),
      ...(search
        ? {
            OR: [
              { code: { contains: search, mode: 'insensitive' } },
              { usedBy: { is: { displayName: { contains: search, mode: 'insensitive' } } } },
              { usedBy: { is: { email: { contains: search, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };
    const [total, tickets, allCount, availableCount] = await this.prisma.$transaction([
      this.prisma.producerSubscriptionTicket.count({ where }),
      this.prisma.producerSubscriptionTicket.findMany({
        where,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        orderBy: [{ usedAt: 'asc' }, { createdAt: 'desc' }],
        select: {
          id: true,
          code: true,
          plan: true,
          accessDurationMonths: true,
          beatLimit: true,
          usedAt: true,
          createdAt: true,
          usedBy: {
            select: {
              id: true,
              displayName: true,
              email: true,
              username: true,
            },
          },
        },
      }),
      this.prisma.producerSubscriptionTicket.count(),
      this.prisma.producerSubscriptionTicket.count({ where: { usedAt: null } }),
    ]);
    const settings = await this.getTicketSettings();
    return {
      summary: {
        total: allCount,
        available: availableCount,
        used: allCount - availableCount,
      },
      tickets: tickets.map((ticket) => ({
        id: ticket.id,
        code: ticket.code,
        plan: ticket.plan,
        accessDurationMonths: ticket.accessDurationMonths,
        beatLimit: ticket.beatLimit,
        status: ticket.usedAt ? 'USED' : 'AVAILABLE',
        createdAt: ticket.createdAt.toISOString(),
        usedAt: ticket.usedAt?.toISOString() ?? null,
        usedBy: ticket.usedBy,
      })),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      },
      settings,
    };
  }

  async getTicketAnalytics() {
    const now = new Date();
    const [
      total,
      available,
      monthlyTotal,
      monthlyAvailable,
      proTotal,
      proAvailable,
      freeSubscriptions,
    ] = await Promise.all([
      this.prisma.producerSubscriptionTicket.count(),
      this.prisma.producerSubscriptionTicket.count({ where: { usedAt: null } }),
      this.prisma.producerSubscriptionTicket.count({ where: { plan: ProducerPlan.MONTHLY } }),
      this.prisma.producerSubscriptionTicket.count({
        where: { plan: ProducerPlan.MONTHLY, usedAt: null },
      }),
      this.prisma.producerSubscriptionTicket.count({ where: { plan: ProducerPlan.PRO } }),
      this.prisma.producerSubscriptionTicket.count({
        where: { plan: ProducerPlan.PRO, usedAt: null },
      }),
      this.prisma.producerSubscription.findMany({
        where: {
          freeAccessEndsAt: { gt: now },
          user: { role: UserRole.PRODUCER, isActive: true },
        },
        select: {
          userId: true,
          freeAccessBeatLimit: true,
          user: { select: { displayName: true, email: true } },
        },
      }),
    ]);
    const producerIds = freeSubscriptions.map((subscription) => subscription.userId);
    const publishedCounts = producerIds.length
      ? await this.prisma.beat.groupBy({
          by: ['ownerId'],
          where: { ownerId: { in: producerIds }, status: BeatStatus.PUBLISHED },
          _count: { _all: true },
        })
      : [];
    const countByProducer = new Map(
      publishedCounts.map((item) => [item.ownerId, item._count._all]),
    );
    const nearLimitUsers = freeSubscriptions
      .map((subscription) => {
        const beatLimit = subscription.freeAccessBeatLimit ?? PRODUCER_FREE_ACCESS_BEAT_LIMIT;
        const beatCount = countByProducer.get(subscription.userId) ?? 0;
        return {
          userId: subscription.userId,
          displayName: subscription.user.displayName,
          email: subscription.user.email,
          beatCount,
          beatLimit,
          remaining: Math.max(beatLimit - beatCount, 0),
          percentage: Math.min(100, Math.round((beatCount / beatLimit) * 100)),
        };
      })
      .filter((user) => user.beatCount >= Math.max(1, Math.ceil(user.beatLimit * 0.8)))
      .sort(
        (left, right) => right.percentage - left.percentage || right.beatCount - left.beatCount,
      );

    return {
      summary: { total, available, used: total - available },
      status: [
        { key: 'available', count: available },
        { key: 'used', count: total - available },
      ],
      plans: [
        {
          plan: ProducerPlan.MONTHLY,
          total: monthlyTotal,
          available: monthlyAvailable,
          used: monthlyTotal - monthlyAvailable,
        },
        {
          plan: ProducerPlan.PRO,
          total: proTotal,
          available: proAvailable,
          used: proTotal - proAvailable,
        },
      ],
      countries: total - available > 0 ? [{ country: null, count: total - available }] : [],
      countryDataAvailable: false,
      nearLimitUsers,
    };
  }

  async notifyBeatLimitApproaching(userId: string, actorId: string) {
    const subscription = await this.prisma.producerSubscription.findFirst({
      where: {
        userId,
        freeAccessEndsAt: { gt: new Date() },
        user: { role: UserRole.PRODUCER, isActive: true },
      },
      select: {
        freeAccessBeatLimit: true,
        user: { select: { id: true, email: true, displayName: true } },
      },
    });
    if (!subscription) throw new BadRequestException('El usuario no tiene acceso gratuito activo.');
    const beatLimit = subscription.freeAccessBeatLimit ?? (await this.getFreeAccessBeatLimit());
    const beatCount = await this.prisma.beat.count({
      where: { ownerId: userId, status: BeatStatus.PUBLISHED },
    });
    if (beatCount < Math.max(1, Math.ceil(beatLimit * 0.8))) {
      throw new BadRequestException('El usuario todavía no está cerca del límite de beats.');
    }
    await this.identity.sendProducerBeatLimitApproachingEmail(
      subscription.user.email,
      subscription.user.displayName,
      beatCount,
      beatLimit,
    );
    await this.notifications.create({
      userId,
      type: 'PRODUCER_BEAT_LIMIT_APPROACHING',
      title: 'Estás cerca del límite de beats gratuitos',
      message: `Publicaste ${beatCount} de ${beatLimit} beats disponibles. Activá un plan para seguir publicando sin límite.`,
    });
    await this.prisma.auditLog.create({
      data: {
        userId: actorId,
        action: 'PRODUCER_BEAT_LIMIT_NOTIFICATION_SENT',
        entityType: 'USER',
        entityId: userId,
        metadata: { beatCount, beatLimit, recipientEmail: subscription.user.email },
      },
    });
    return { sent: true, userId };
  }

  async createTickets(
    quantity: number,
    plan: ProducerPlan,
    accessDurationMonths: number,
    beatLimit: number,
    actorId: string,
  ) {
    const ticketPlan = accessDurationMonths === 6 ? ProducerPlan.PRO : plan;
    const createdCodes: string[] = [];

    await this.prisma.$transaction(async (transaction) => {
      await transaction.producerSubscriptionSettings.upsert({
        where: { id: 1 },
        update: { freeAccessBeatLimit: beatLimit },
        create: { id: 1, freeAccessBeatLimit: beatLimit },
      });
      await transaction.producerSubscriptionTicket.updateMany({ data: { beatLimit } });
      await transaction.producerSubscription.updateMany({
        where: { freeAccessEndsAt: { gt: new Date() } },
        data: { freeAccessBeatLimit: beatLimit },
      });
      while (createdCodes.length < quantity) {
        const code = randomInt(SUBSCRIPTION_TICKET_MIN, SUBSCRIPTION_TICKET_MAX).toString();
        try {
          await transaction.producerSubscriptionTicket.create({
            data: { code, plan: ticketPlan, accessDurationMonths, beatLimit },
          });
          createdCodes.push(code);
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
            continue;
          }
          throw error;
        }
      }
    });

    await this.prisma.auditLog.create({
      data: {
        userId: actorId,
        action: 'SUBSCRIPTION_CODES_CREATED',
        entityType: 'SUBSCRIPTION_TICKET',
        metadata: {
          quantity: createdCodes.length,
          plan: ticketPlan,
          accessDurationMonths,
          beatLimit,
        },
      },
    });

    return { created: createdCodes.length, beatLimit };
  }

  async getTicketSettings() {
    const settings = await this.prisma.producerSubscriptionSettings.upsert({
      where: { id: 1 },
      update: {},
      create: { id: 1, freeAccessBeatLimit: PRODUCER_FREE_ACCESS_BEAT_LIMIT },
      select: { freeAccessBeatLimit: true },
    });
    return { beatLimit: settings.freeAccessBeatLimit };
  }

  async getFreeAccessBeatLimit() {
    const settings = await this.getTicketSettings();
    return settings.beatLimit;
  }

  async updateTicketSettings(beatLimit: number, actorId: string) {
    await this.prisma.$transaction(async (transaction) => {
      await transaction.producerSubscriptionSettings.upsert({
        where: { id: 1 },
        update: { freeAccessBeatLimit: beatLimit },
        create: { id: 1, freeAccessBeatLimit: beatLimit },
      });
      await transaction.producerSubscriptionTicket.updateMany({ data: { beatLimit } });
      await transaction.producerSubscription.updateMany({
        where: { freeAccessEndsAt: { gt: new Date() } },
        data: { freeAccessBeatLimit: beatLimit },
      });
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'SUBSCRIPTION_CODE_SETTINGS_UPDATED',
          entityType: 'SUBSCRIPTION_TICKET',
          metadata: { beatLimit },
        },
      });
    });
    return { beatLimit };
  }

  async deleteTicket(id: string, actorId: string) {
    const deleted = await this.prisma.producerSubscriptionTicket.deleteMany({
      where: { id, usedAt: null },
    });
    if (deleted.count === 1) {
      await this.prisma.auditLog.create({
        data: {
          userId: actorId,
          action: 'SUBSCRIPTION_CODE_DELETED',
          entityType: 'SUBSCRIPTION_TICKET',
          entityId: id,
        },
      });
      return { deleted: true, id };
    }

    const ticket = await this.prisma.producerSubscriptionTicket.findUnique({
      where: { id },
      select: { id: true, usedAt: true },
    });
    if (!ticket) throw new NotFoundException('Código no encontrado.');
    throw new BadRequestException('No se puede borrar un código usado.');
  }

  async ensureForProducer(userId: string) {
    const startedAt = new Date();
    const endsAt = new Date(startedAt.getTime() + PRODUCER_TRIAL_DAYS * 24 * 60 * 60 * 1000);
    return this.prisma.producerSubscription.upsert({
      where: { userId },
      create: {
        userId,
        // The free plan is the safe default when no plan was selected.
        status: ProducerSubscriptionStatus.TRIAL,
        plan: ProducerPlan.MONTHLY,
        trialStartedAt: startedAt,
        trialEndsAt: endsAt,
        monthlyPriceCents: PRODUCER_MONTHLY_PRICE_CENTS,
        currency: PRODUCER_MONTHLY_CURRENCY,
      },
      update: {},
    });
  }

  async getStatus(userId: string) {
    const subscription = await this.ensureForProducer(userId);
    const beatCount = await this.prisma.beat.count({ where: { ownerId: userId } });
    const now = new Date();
    const latestPublishedBeat = await this.prisma.beat.findFirst({
      where: {
        ownerId: userId,
        status: 'PUBLISHED',
        OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }],
      },
      orderBy: { updatedAt: 'desc' },
      select: { updatedAt: true },
    });
    const inactivityStart =
      latestPublishedBeat?.updatedAt ??
      subscription.currentPeriodStartedAt ??
      subscription.trialStartedAt;
    const inactiveDays = Math.max(
      0,
      Math.floor((now.getTime() - inactivityStart.getTime()) / 86_400_000),
    );
    const status = this.effectiveStatus(
      subscription.status,
      subscription.trialEndsAt,
      subscription.freeAccessEndsAt,
      subscription.currentPeriodEndsAt,
      now,
    );
    if (status !== subscription.status) {
      await this.prisma.$transaction([
        this.prisma.producerSubscription.update({
          where: { id: subscription.id },
          data: { status },
        }),
        this.prisma.auditLog.create({
          data: {
            action: 'PRODUCER_SUBSCRIPTION_STATUS_CHANGED',
            entityType: 'PRODUCER_SUBSCRIPTION',
            entityId: userId,
            metadata: { previousStatus: subscription.status, nextStatus: status },
          },
        }),
      ]);
    }
    const isTrial = status === ProducerSubscriptionStatus.TRIAL;
    const isActive = status === ProducerSubscriptionStatus.ACTIVE;
    const isFree = Boolean(subscription.freeAccessEndsAt && subscription.freeAccessEndsAt > now);
    const sixMonthPromoAvailable =
      (status === ProducerSubscriptionStatus.TRIAL ||
        status === ProducerSubscriptionStatus.EXPIRED) &&
      subscription.lastPaymentStatus !== 'free_ticket' &&
      (await this.prisma.user.count({ where: { role: UserRole.PRODUCER } })) < 200;
    const planActive = isTrial || isActive || isFree;
    const uploadPolicy = getProducerUploadPolicy({
      status,
      isFree,
      beatCount,
      freeAccessBeatLimit: subscription.freeAccessBeatLimit ?? undefined,
    });
    const subscriptionPlan = subscription.plan;
    return {
      status,
      plan: planActive ? subscriptionPlan : 'FREE',
      subscriptionPlan,
      planActive,
      isTrial,
      isActive,
      isFree,
      isPaid: uploadPolicy.accessSource === 'PAID',
      sixMonthPromoAvailable,
      accessSource: uploadPolicy.accessSource,
      inactivityWarning: (isFree || isTrial) && inactiveDays >= 20 && inactiveDays < 30,
      inactivityDaysLeft: Math.max(0, 30 - inactiveDays),
      isPro: planActive && subscriptionPlan === ProducerPlan.PRO,
      canUseProStorefront: planActive && subscriptionPlan === ProducerPlan.PRO,
      canUpload: uploadPolicy.canUpload,
      beatCount,
      beatLimit: uploadPolicy.beatLimit,
      trialEndsAt: subscription.trialEndsAt.toISOString(),
      freeAccessEndsAt: subscription.freeAccessEndsAt?.toISOString() ?? null,
      currentPeriodEndsAt: subscription.currentPeriodEndsAt?.toISOString() ?? null,
      monthlyPrice: subscription.monthlyPriceCents / 100,
      currency: subscription.currency,
      plans: {
        [ProducerPlan.MONTHLY]: {
          price: PRODUCER_MONTHLY_PRICE_CENTS / 100,
          currency: PRODUCER_MONTHLY_CURRENCY,
        },
        [ProducerPlan.PRO]: {
          price: PRODUCER_PRO_PRICE_CENTS / 100,
          currency: PRODUCER_MONTHLY_CURRENCY,
        },
      },
    };
  }

  async preparePlan(userId: string, plan: ProducerPlan) {
    const subscription = await this.ensureForProducer(userId);
    return this.prisma.producerSubscription.update({
      where: { id: subscription.id },
      data: {
        pendingPlan: plan,
        monthlyPriceCents: PRODUCER_PLAN_PRICES[plan],
        currency: PRODUCER_MONTHLY_CURRENCY,
      },
    });
  }

  async assertCanCreateBeat(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });
    if (!user || user.role !== UserRole.PRODUCER) return;
    const status = await this.getStatus(userId);
    if (status.canUpload) return;
    if (status.isFree) {
      throw new BadRequestException({ code: 'PRODUCER_FREE_ACCESS_BEAT_LIMIT' });
    }
    if (status.isTrial) {
      throw new BadRequestException(
        `Alcanzaste el límite de ${PRODUCER_TRIAL_BEAT_LIMIT} beats del período de prueba. Activá el plan mensual para subir beats ilimitados.`,
      );
    }
    throw new BadRequestException(
      'Tu período de prueba terminó. Activá el plan mensual para seguir subiendo beats.',
    );
  }

  async activateMonthly(
    userId: string,
    providerPaymentId: string,
    providerStatus: string,
    raw: unknown,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      // Serialize renewals for the same account, including concurrent webhook retries.
      await transaction.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))::text`;
      const subscription = await transaction.producerSubscription.findUniqueOrThrow({
        where: { userId },
      });
      const previous = await transaction.producerSubscriptionPayment.findUnique({
        where: { providerPaymentId },
      });
      if (previous) {
        if (previous.userId !== userId)
          throw new BadRequestException('El pago pertenece a otra cuenta.');
        return subscription;
      }
      const startedAt = new Date();
      const base = new Date(
        Math.max(
          startedAt.getTime(),
          subscription.currentPeriodEndsAt?.getTime() ?? 0,
          subscription.freeAccessEndsAt?.getTime() ?? 0,
        ),
      );
      const endsAt = addCalendarMonths(base, 1);
      const plan = subscription.pendingPlan ?? subscription.plan;
      const kind =
        subscription.status === ProducerSubscriptionStatus.TRIAL
          ? ProducerSubscriptionPaymentKind.TRIAL_CONVERSION
          : subscription.currentPeriodStartedAt
            ? ProducerSubscriptionPaymentKind.RENEWAL
            : ProducerSubscriptionPaymentKind.PAYMENT;
      const claimed = await transaction.producerSubscriptionPayment.createMany({
        data: [
          {
            userId,
            providerPaymentId,
            plan,
            amountCents: subscription.monthlyPriceCents,
            currency: subscription.currency,
            kind,
            createdAt: startedAt,
          },
        ],
        skipDuplicates: true,
      });
      if (claimed.count !== 1) return subscription;
      return transaction.producerSubscription.update({
        where: { userId },
        data: {
          status: ProducerSubscriptionStatus.ACTIVE,
          plan,
          pendingPlan: null,
          currentPeriodStartedAt: startedAt,
          currentPeriodEndsAt: endsAt,
          freeAccessEndsAt: null,
          freeAccessBeatLimit: null,
          providerPaymentId,
          providerOrderId: null,
          providerExternalReference: null,
          lastPaymentStatus: providerStatus,
          lastPaymentAt: startedAt,
          lastPaymentRaw: raw as object,
        },
      });
    });
  }

  async redeemTicket(userId: string, dto: RedeemSubscriptionTicketDto) {
    const code = dto.code.trim();
    if (!/^\d{9}$/.test(code))
      throw new BadRequestException('El código debe tener exactamente 9 dígitos.');

    const subscription = await this.ensureForProducer(userId);
    const status = await this.getStatus(userId);
    const isFreePlanUpgrade =
      status.isActive &&
      status.isFree &&
      subscription.plan === ProducerPlan.MONTHLY &&
      dto.plan === ProducerPlan.PRO;
    if (status.isActive && !isFreePlanUpgrade)
      throw new BadRequestException(
        'Tu plan ya está activo. Podrás usar otro ticket cuando termine.',
      );

    const startedAt = new Date();

    return this.prisma.$transaction(
      async (transaction) => {
        const ticket = await transaction.producerSubscriptionTicket.findUnique({
          where: { code },
        });
        if (!ticket) throw new BadRequestException('El código no existe o no es válido.');
        if (ticket.usedAt) throw new BadRequestException('Este código ya fue utilizado.');
        if (ticket.plan !== dto.plan) {
          throw new BadRequestException('SUBSCRIPTION_TICKET_PLAN_MISMATCH');
        }
        if (ticket.accessDurationMonths === 6) {
          const producerCount = await transaction.user.count({
            where: { role: UserRole.PRODUCER },
          });
          if (producerCount >= 200) {
            throw new BadRequestException({
              code: 'SIX_MONTH_PROMO_LIMIT_REACHED',
              message: 'SIX_MONTH_PROMO_LIMIT_REACHED',
            });
          }
        }

        const accessEndsAt = addCalendarMonths(startedAt, ticket.accessDurationMonths);

        const claimed = await transaction.producerSubscriptionTicket.updateMany({
          where: { id: ticket.id, usedAt: null },
          data: { usedAt: startedAt, usedById: userId },
        });
        if (claimed.count !== 1) throw new BadRequestException('Este código ya fue utilizado.');

        const updatedSubscription = await transaction.producerSubscription.update({
          where: { id: subscription.id },
          data: {
            status: ProducerSubscriptionStatus.ACTIVE,
            plan: ticket.plan,
            pendingPlan: null,
            currentPeriodStartedAt: startedAt,
            currentPeriodEndsAt: accessEndsAt,
            freeAccessEndsAt: accessEndsAt,
            freeAccessBeatLimit: ticket.beatLimit,
            providerPaymentId: null,
            providerOrderId: null,
            providerExternalReference: null,
            lastPaymentStatus: 'free_ticket',
            lastPaymentAt: startedAt,
            lastPaymentRaw: { source: 'subscription_ticket', ticketId: ticket.id },
            monthlyPriceCents: PRODUCER_PLAN_PRICES[ticket.plan],
            currency: PRODUCER_MONTHLY_CURRENCY,
          },
        });
        await transaction.auditLog.create({
          data: {
            userId,
            action: 'SUBSCRIPTION_CODE_REDEEMED',
            entityType: 'SUBSCRIPTION_TICKET',
            entityId: ticket.id,
            metadata: { plan: ticket.plan, accessDurationMonths: ticket.accessDurationMonths },
          },
        });

        return {
          status: 'activated',
          plan: updatedSubscription.plan,
          accessDurationMonths: ticket.accessDurationMonths,
          freeAccessEndsAt: updatedSubscription.freeAccessEndsAt?.toISOString() ?? null,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async recordPaymentStatus(
    userId: string,
    providerPaymentId: string,
    providerStatus: string,
    raw: unknown,
  ) {
    return this.prisma.producerSubscription.update({
      where: { userId },
      data: {
        providerPaymentId,
        lastPaymentStatus: providerStatus,
        lastPaymentAt: new Date(),
        lastPaymentRaw: raw as object,
      },
    });
  }

  async findByProviderPaymentId(providerPaymentId: string) {
    return this.prisma.producerSubscription.findUnique({ where: { providerPaymentId } });
  }

  async findByProviderExternalReference(providerExternalReference: string) {
    return this.prisma.producerSubscription.findUnique({
      where: { providerExternalReference },
    });
  }

  async recordOrder(
    userId: string,
    providerOrderId: string,
    providerExternalReference: string,
    raw: unknown,
  ) {
    return this.prisma.producerSubscription.update({
      where: { userId },
      data: {
        providerOrderId,
        providerExternalReference,
        lastPaymentStatus: 'preference_created',
        lastPaymentRaw: raw as object,
      },
    });
  }

  private effectiveStatus(
    status: ProducerSubscriptionStatus,
    trialEndsAt: Date,
    freeAccessEndsAt: Date | null,
    periodEndsAt: Date | null,
    now: Date,
  ) {
    if (freeAccessEndsAt && freeAccessEndsAt > now) return ProducerSubscriptionStatus.ACTIVE;
    if (status === ProducerSubscriptionStatus.ACTIVE && periodEndsAt && periodEndsAt <= now)
      return ProducerSubscriptionStatus.EXPIRED;
    if (status === ProducerSubscriptionStatus.ACTIVE && !periodEndsAt && freeAccessEndsAt) {
      return ProducerSubscriptionStatus.EXPIRED;
    }
    if (status === ProducerSubscriptionStatus.TRIAL && trialEndsAt <= now)
      return ProducerSubscriptionStatus.EXPIRED;
    return status;
  }
}
