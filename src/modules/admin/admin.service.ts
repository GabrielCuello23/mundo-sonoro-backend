import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BeatEventType,
  BeatStatus,
  OrderStatus,
  PaymentStatus,
  ProducerSubscriptionPaymentKind,
  ProducerSubscriptionStatus,
  RewardTransactionType,
  UserRole,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { producerOnboardingProgress } from './producer-onboarding';
import { AdminListQueryDto, RewardTransactionsQueryDto } from './dto/admin-list-query.dto';
import {
  CreateAfterSalesCaseDto,
  ListAfterSalesCasesDto,
  UpdateAfterSalesCaseDto,
} from './dto/after-sales.dto';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config?: ConfigService,
  ) {}

  async getBuyerDashboard(userId: string) {
    const [user, likedBeats, favoriteProducers] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, displayName: true, email: true, createdAt: true },
      }),
      this.prisma.beatLike.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: {
          beat: {
            select: {
              id: true,
              title: true,
              genre: true,
              mood: true,
              bpm: true,
              createdAt: true,
              owner: { select: { username: true, displayName: true } },
              _count: { select: { likes: true } },
            },
          },
        },
      }),
      this.prisma.producerFavorite.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        include: {
          producer: {
            select: {
              id: true,
              username: true,
              displayName: true,
              storeName: true,
              avatarAsset: true,
              _count: { select: { beats: { where: { status: 'PUBLISHED' } } } },
            },
          },
        },
      }),
    ]);
    if (!user) return null;
    return {
      user: { ...user, createdAt: user.createdAt.toISOString() },
      stats: { likedBeats: likedBeats.length, favoriteProducers: favoriteProducers.length },
      likedBeats: likedBeats.map((like) => ({
        id: like.id,
        likedAt: like.createdAt.toISOString(),
        beat: {
          ...like.beat,
          createdAt: like.beat.createdAt.toISOString(),
          likeCount: like.beat._count.likes,
          owner: like.beat.owner,
        },
      })),
      favoriteProducers: favoriteProducers.map((favorite) => ({
        id: favorite.id,
        favoritedAt: favorite.createdAt.toISOString(),
        producer: {
          ...favorite.producer,
          publishedBeats: favorite.producer._count.beats,
          avatarAsset: undefined,
        },
      })),
    };
  }

  async getDashboard() {
    const now = new Date();
    const firstMonth = new Date(now.getFullYear(), now.getMonth() - 9, 1);
    const monthStarts = Array.from(
      { length: 10 },
      (_, index) => new Date(now.getFullYear(), now.getMonth() - 9 + index, 1),
    );
    const currentMonthStart = monthStarts[monthStarts.length - 1];
    const previousMonthStart = monthStarts[monthStarts.length - 2];
    const nextMonthStart = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const publicBeatFilter = {
      status: BeatStatus.PUBLISHED,
      OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }],
    };
    const [
      publishedBeats,
      pendingReviews,
      publishedTrend,
      recentBeats,
      approvedRevenue,
      paidOrders,
      currentRevenue,
      previousRevenue,
      currentOrders,
      previousOrders,
    ] = await Promise.all([
      this.prisma.beat.count({ where: publicBeatFilter }),
      this.prisma.beat.count({ where: { status: BeatStatus.DRAFT } }),
      this.prisma.$queryRaw<Array<{ monthStart: Date; publishedBeats: number }>>(
        Prisma.sql`
          SELECT date_trunc('month', "createdAt") AS "monthStart", COUNT(*)::int AS "publishedBeats"
          FROM "beats"
          WHERE "status" = 'PUBLISHED'
            AND ("scheduledAt" IS NULL OR "scheduledAt" <= ${now})
            AND "createdAt" >= ${firstMonth}
          GROUP BY date_trunc('month', "createdAt")
        `,
      ),
      this.prisma.beat.findMany({
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: {
          id: true,
          title: true,
          status: true,
          createdAt: true,
          owner: { select: { displayName: true, username: true } },
        },
      }),
      this.prisma.payment.aggregate({
        where: { status: PaymentStatus.APPROVED },
        _sum: { amountCents: true },
      }),
      this.prisma.order.count({ where: { status: OrderStatus.PAID } }),
      this.prisma.payment.aggregate({
        where: {
          status: PaymentStatus.APPROVED,
          createdAt: { gte: currentMonthStart, lt: nextMonthStart },
        },
        _sum: { amountCents: true },
      }),
      this.prisma.payment.aggregate({
        where: {
          status: PaymentStatus.APPROVED,
          createdAt: { gte: previousMonthStart, lt: currentMonthStart },
        },
        _sum: { amountCents: true },
      }),
      this.prisma.order.count({
        where: {
          status: OrderStatus.PAID,
          createdAt: { gte: currentMonthStart, lt: nextMonthStart },
        },
      }),
      this.prisma.order.count({
        where: {
          status: OrderStatus.PAID,
          createdAt: { gte: previousMonthStart, lt: currentMonthStart },
        },
      }),
    ]);

    const revenue = (approvedRevenue._sum.amountCents ?? 0) / 100;
    const currentRevenueValue = (currentRevenue._sum.amountCents ?? 0) / 100;
    const previousRevenueValue = (previousRevenue._sum.amountCents ?? 0) / 100;
    const rewardsTop = await this.getRewardsLeaderboard();
    const publicationsByMonth = new Map(
      publishedTrend.map((item) => [
        item.monthStart.toISOString().slice(0, 7),
        item.publishedBeats,
      ]),
    );

    return {
      stats: {
        grossRevenue: revenue,
        revenueChange: this.percentageChange(currentRevenueValue, previousRevenueValue),
        orders: paidOrders,
        ordersChange: this.percentageChange(currentOrders, previousOrders),
        publishedBeats,
        pendingReviews,
      },
      publicationTrend: monthStarts.map((monthStart) => ({
        month: new Intl.DateTimeFormat('es-AR', { month: 'short' })
          .format(monthStart)
          .replace('.', '')
          .replace(/^./, (letter) => letter.toUpperCase()),
        publishedBeats: publicationsByMonth.get(monthStart.toISOString().slice(0, 7)) ?? 0,
      })),
      recentBeats: recentBeats.map((beat) => ({
        id: beat.id,
        title: beat.title,
        producer: beat.owner.displayName,
        username: beat.owner.username,
        status: beat.status,
        createdAt: beat.createdAt.toISOString(),
      })),
      rewardsTop,
    };
  }

  async getBusinessOverview(from: string, to: string) {
    const { start, end } = this.dateRange(from, to);
    const now = new Date();
    const [
      newUsers,
      newProducers,
      activeSubscriptions,
      activeTrials,
      paymentEvents,
      statusEvents,
      usersByCountry,
    ] = await Promise.all([
      this.prisma.user.count({ where: { createdAt: { gte: start, lt: end } } }),
      this.prisma.user.count({
        where: { role: UserRole.PRODUCER, createdAt: { gte: start, lt: end } },
      }),
      this.prisma.producerSubscription.count({
        where: {
          user: { role: UserRole.PRODUCER, isActive: true },
          OR: [
            { freeAccessEndsAt: { gt: now } },
            {
              status: ProducerSubscriptionStatus.TRIAL,
              trialEndsAt: { gt: now },
            },
            {
              status: ProducerSubscriptionStatus.ACTIVE,
              OR: [{ currentPeriodEndsAt: null }, { currentPeriodEndsAt: { gt: now } }],
            },
          ],
        },
      }),
      this.prisma.producerSubscription.count({
        where: {
          status: ProducerSubscriptionStatus.TRIAL,
          trialEndsAt: { gt: now },
          user: { role: UserRole.PRODUCER, isActive: true },
        },
      }),
      this.prisma.producerSubscriptionPayment.findMany({
        where: { createdAt: { gte: start, lt: end } },
        select: { kind: true, amountCents: true, currency: true },
      }),
      this.prisma.auditLog.findMany({
        where: {
          action: 'PRODUCER_SUBSCRIPTION_STATUS_CHANGED',
          createdAt: { gte: start, lt: end },
        },
        select: { metadata: true },
      }),
      this.prisma.user.groupBy({
        by: ['countryCode', 'role'],
        where: {
          createdAt: { gte: start, lt: end },
          role: { in: [UserRole.BUYER, UserRole.PRODUCER] },
        },
        _count: { _all: true },
      }),
    ]);
    const countryTotals = new Map<string, { users: number; producers: number; buyers: number }>();
    for (const row of usersByCountry) {
      const countryCode = row.countryCode ?? 'unknown';
      const totals = countryTotals.get(countryCode) ?? { users: 0, producers: 0, buyers: 0 };
      totals.users += row._count._all;
      if (row.role === UserRole.PRODUCER) totals.producers += row._count._all;
      if (row.role === UserRole.BUYER) totals.buyers += row._count._all;
      countryTotals.set(countryCode, totals);
    }
    const churnEvents = statusEvents.filter((event) => {
      const metadata = event.metadata as Prisma.JsonObject | null;
      return metadata?.nextStatus === 'EXPIRED' || metadata?.nextStatus === 'CANCELLED';
    });
    const conversions = paymentEvents.filter(
      (event) => event.kind === ProducerSubscriptionPaymentKind.TRIAL_CONVERSION,
    );
    const renewals = paymentEvents.filter(
      (event) => event.kind === ProducerSubscriptionPaymentKind.RENEWAL,
    );
    const revenueByCurrency = paymentEvents.reduce<Record<string, number>>((totals, event) => {
      totals[event.currency] = (totals[event.currency] ?? 0) + event.amountCents;
      return totals;
    }, {});
    return {
      from,
      to,
      newUsers,
      newProducers,
      countryStats: [...countryTotals.entries()]
        .map(([countryCode, totals]) => ({ countryCode, ...totals }))
        .sort((left, right) => right.users - left.users),
      activeSubscriptions,
      activeTrials,
      trialConversions: conversions.length,
      renewals: renewals.length,
      churnedSubscriptions: churnEvents.length,
      subscriptionPayments: paymentEvents.length,
      subscriptionRevenue: Object.fromEntries(
        Object.entries(revenueByCurrency).map(([currency, amountCents]) => [
          currency,
          amountCents / 100,
        ]),
      ),
    };
  }

  async listRewardTransactions(query: RewardTransactionsQueryDto) {
    const where: Prisma.RewardTransactionWhereInput = {
      ...(query.type && query.type !== 'all' ? { type: query.type as RewardTransactionType } : {}),
      ...this.queryDateWhere(query.from, query.to),
      ...(query.q?.trim()
        ? {
            account: {
              user: {
                OR: [
                  { email: { contains: query.q.trim(), mode: 'insensitive' } },
                  { displayName: { contains: query.q.trim(), mode: 'insensitive' } },
                  { username: { contains: query.q.trim(), mode: 'insensitive' } },
                  { referralCode: { contains: query.q.trim(), mode: 'insensitive' } },
                ],
              },
            },
          }
        : {}),
    };
    const [total, rows, totals] = await this.prisma.$transaction([
      this.prisma.rewardTransaction.count({ where }),
      this.prisma.rewardTransaction.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          account: {
            select: {
              pointsBalance: true,
              user: {
                select: {
                  id: true,
                  email: true,
                  displayName: true,
                  username: true,
                  referralCode: true,
                },
              },
            },
          },
          order: {
            select: {
              id: true,
              status: true,
              totalCents: true,
              currency: true,
              buyerEmail: true,
              referralCode: true,
              createdAt: true,
            },
          },
        },
      }),
      this.prisma.rewardTransaction.groupBy({
        by: ['type'],
        orderBy: { type: 'asc' },
        _count: { _all: true },
        _sum: { pointsDelta: true },
      }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        type: row.type,
        pointsDelta: row.pointsDelta,
        description: row.description,
        metadata: row.metadata,
        createdAt: row.createdAt.toISOString(),
        producer: { ...row.account.user, pointsBalance: row.account.pointsBalance },
        order: row.order ? { ...row.order, createdAt: row.order.createdAt.toISOString() } : null,
      })),
      summary: totals.map((item) => ({
        type: item.type,
        count: typeof item._count === 'object' ? (item._count._all ?? 0) : 0,
        pointsDelta: item._sum?.pointsDelta ?? 0,
      })),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      },
    };
  }

  async getRewardAnalytics(from?: string, to?: string) {
    const periodWhere = this.queryDateWhere(from, to);
    const [balances, earnedTotals] = await Promise.all([
      this.getRewardsLeaderboard(),
      this.prisma.rewardTransaction.groupBy({
        by: ['accountId'],
        where: {
          ...periodWhere,
          pointsDelta: { gt: 0 },
          account: { user: { role: UserRole.PRODUCER } },
        },
        _sum: { pointsDelta: true },
        orderBy: { _sum: { pointsDelta: 'desc' } },
        take: 10,
      }),
    ]);
    const accounts = earnedTotals.length
      ? await this.prisma.rewardAccount.findMany({
          where: {
            id: { in: earnedTotals.map((item) => item.accountId) },
            user: { role: UserRole.PRODUCER },
          },
          select: { id: true, user: { select: { id: true, displayName: true, username: true } } },
        })
      : [];
    const accountById = new Map(accounts.map((account) => [account.id, account.user]));
    return {
      topBalances: balances.slice(0, 10).map(({ id, displayName, username, points }) => ({
        id,
        displayName,
        username,
        points,
      })),
      topEarners: earnedTotals.flatMap((item) => {
        const user = accountById.get(item.accountId);
        return user ? [{ ...user, points: item._sum.pointsDelta ?? 0 }] : [];
      }),
    };
  }

  async adjustRewardPoints(
    actorId: string,
    producerId: string,
    pointsDelta: number,
    reason: string,
  ) {
    const producer = await this.prisma.user.findFirst({
      where: { id: producerId, role: UserRole.PRODUCER },
      select: { id: true, displayName: true },
    });
    if (!producer) throw new NotFoundException('Productor no encontrado.');
    if (!Number.isInteger(pointsDelta) || pointsDelta === 0 || Math.abs(pointsDelta) > 1000)
      throw new BadRequestException('El ajuste debe estar entre -1000 y 1000 puntos.');
    const account = await this.prisma.rewardAccount.upsert({
      where: { userId: producerId },
      create: { userId: producerId },
      update: {},
    });
    return this.prisma.$transaction(async (tx) => {
      if (pointsDelta < 0) {
        const updated = await tx.rewardAccount.updateMany({
          where: { id: account.id, pointsBalance: { gte: Math.abs(pointsDelta) } },
          data: { pointsBalance: { decrement: Math.abs(pointsDelta) } },
        });
        if (updated.count !== 1)
          throw new BadRequestException(
            'El productor no tiene puntos suficientes para ese ajuste.',
          );
      } else {
        await tx.rewardAccount.update({
          where: { id: account.id },
          data: { pointsBalance: { increment: pointsDelta } },
        });
      }
      const transaction = await tx.rewardTransaction.create({
        data: {
          accountId: account.id,
          pointsDelta,
          type: RewardTransactionType.ADMIN_ADJUSTMENT,
          description: reason.trim(),
          metadata: { actorId, reason: reason.trim() },
        },
      });
      const updatedAccount = await tx.rewardAccount.findUniqueOrThrow({
        where: { id: account.id },
        select: { pointsBalance: true },
      });
      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: 'REWARD_POINTS_ADJUSTED',
          entityType: 'REWARD_ACCOUNT',
          entityId: account.id,
          metadata: { producerId, producerName: producer.displayName, pointsDelta, reason },
        },
      });
      return {
        id: transaction.id,
        producerId,
        pointsDelta,
        pointsBalance: updatedAccount.pointsBalance,
      };
    });
  }

  async listAuditLogs(query: AdminListQueryDto) {
    const search = query.q?.trim().slice(0, 120);
    const where: Prisma.AuditLogWhereInput = {
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...this.queryDateWhere(query.from, query.to),
      ...(search
        ? {
            OR: [
              { action: { contains: search, mode: 'insensitive' } },
              { entityType: { contains: search, mode: 'insensitive' } },
              { entityId: { contains: search, mode: 'insensitive' } },
              { user: { is: { displayName: { contains: search, mode: 'insensitive' } } } },
              { user: { is: { email: { contains: search, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };
    const [total, entries] = await this.prisma.$transaction([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { user: { select: { id: true, displayName: true, email: true } } },
      }),
    ]);
    return {
      items: entries.map((entry) => ({ ...entry, createdAt: entry.createdAt.toISOString() })),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      },
    };
  }

  async listModerationDecisions(query: AdminListQueryDto) {
    const where: Prisma.AuditLogWhereInput = {
      entityType: 'BEAT',
      action: { in: ['BEAT_MODERATION_APPROVED', 'BEAT_MODERATION_REJECTED'] },
      ...this.queryDateWhere(query.from, query.to),
    };
    const [total, entries] = await this.prisma.$transaction([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { user: { select: { displayName: true, email: true } } },
      }),
    ]);
    return {
      items: entries.map((entry) => ({ ...entry, createdAt: entry.createdAt.toISOString() })),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      },
    };
  }

  private queryDateWhere(from?: string, to?: string) {
    if (!from && !to) return {};
    const { start, end } = this.dateRange(from, to);
    return { createdAt: { gte: start, lt: end } };
  }

  private dateRange(from?: string, to?: string) {
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
    const start = from
      ? new Date(dateOnly.test(from) ? `${from}T00:00:00.000Z` : from)
      : new Date(0);
    const end = to
      ? new Date(dateOnly.test(to) ? `${to}T00:00:00.000Z` : to)
      : new Date(Date.now() + 86400000);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end)
      throw new BadRequestException('El período de fechas no es válido.');
    if (to && dateOnly.test(to)) end.setUTCDate(end.getUTCDate() + 1);
    return { start, end };
  }

  async getRewardsLeaderboard() {
    const producers = await this.prisma.user.findMany({
      where: { role: UserRole.PRODUCER },
      select: {
        id: true,
        displayName: true,
        username: true,
        referralCode: true,
        createdAt: true,
        rewardAccount: { select: { pointsBalance: true } },
        producerSubscription: { select: { freeAccessEndsAt: true } },
      },
    });
    return producers
      .sort((a, b) => (b.rewardAccount?.pointsBalance ?? 0) - (a.rewardAccount?.pointsBalance ?? 0))
      .slice(0, 30)
      .map((producer, index) => ({
        rank: index + 1,
        id: producer.id,
        displayName: producer.displayName,
        username: producer.username,
        referralCode: producer.referralCode,
        points: producer.rewardAccount?.pointsBalance ?? 0,
        freeAccessEndsAt: producer.producerSubscription?.freeAccessEndsAt?.toISOString() ?? null,
        createdAt: producer.createdAt.toISOString(),
      }));
  }

  async getProducerOnboarding(producerId: string) {
    const [user, connection, beats] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: producerId },
        select: {
          displayName: true,
          username: true,
          bio: true,
          emailVerifiedAt: true,
          onboardingSharedAt: true,
          onboardingCompletedAt: true,
        },
      }),
      this.prisma.mercadoPagoConnection.findUnique({
        where: { userId: producerId },
        select: { id: true },
      }),
      this.prisma.beat.findMany({
        where: { ownerId: producerId, status: { not: BeatStatus.ARCHIVED } },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          status: true,
          scheduledAt: true,
          audioAsset: { select: { status: true, previewObjectKey: true } },
          licenses: { where: { enabled: true }, select: { id: true } },
        },
      }),
    ]);
    const paymentsRequired =
      this.config?.get<string>('READY_PROD')?.trim().toLowerCase() === 'true';
    const progress = producerOnboardingProgress(
      user,
      Boolean(connection),
      beats,
      new Date(),
      paymentsRequired,
    );
    if (progress.completed && !user.onboardingCompletedAt) {
      await this.prisma.user.updateMany({
        where: { id: producerId, onboardingCompletedAt: null },
        data: { onboardingCompletedAt: new Date() },
      });
    }
    return progress;
  }

  async markProducerStoreShared(producerId: string) {
    const progress = await this.getProducerOnboarding(producerId);
    if (!progress.publish)
      throw new BadRequestException('Publicá un beat antes de compartir la tienda.');
    await this.prisma.user.update({
      where: { id: producerId },
      data: { onboardingSharedAt: new Date() },
    });
    return this.getProducerOnboarding(producerId);
  }

  async getProducerDashboard(producerId: string) {
    const now = new Date();
    const monthStarts = Array.from(
      { length: 10 },
      (_, index) => new Date(now.getFullYear(), now.getMonth() - 9 + index, 1),
    );
    const firstMonth = monthStarts[0];
    const currentMonthStart = monthStarts[monthStarts.length - 1];
    const nextMonthStart = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const previousMonthStart = monthStarts[monthStarts.length - 2];
    const publicBeatFilter = {
      status: BeatStatus.PUBLISHED,
      OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }],
    };

    const [
      totalBeats,
      publishedBeats,
      draftBeats,
      totalsRows,
      months,
      topSales,
      topLiked,
      recentSales,
      totalLikes,
      plays,
      freeDownloads,
    ] = await Promise.all([
      this.prisma.beat.count({ where: { ownerId: producerId } }),
      this.prisma.beat.count({ where: { ownerId: producerId, ...publicBeatFilter } }),
      this.prisma.beat.count({ where: { ownerId: producerId, status: BeatStatus.DRAFT } }),
      this.prisma.$queryRaw<
        Array<{
          sales: number;
          orders: number;
          revenue: bigint;
          currentRevenue: bigint;
          previousRevenue: bigint;
        }>
      >`
        SELECT COUNT(*)::int AS sales, COUNT(DISTINCT i."orderId")::int AS orders,
          COALESCE(SUM(i."priceCents"), 0)::bigint AS revenue,
          COALESCE(SUM(i."priceCents") FILTER (WHERE o."createdAt" >= ${currentMonthStart} AND o."createdAt" < ${nextMonthStart}), 0)::bigint AS "currentRevenue",
          COALESCE(SUM(i."priceCents") FILTER (WHERE o."createdAt" >= ${previousMonthStart} AND o."createdAt" < ${currentMonthStart}), 0)::bigint AS "previousRevenue"
        FROM order_items i JOIN orders o ON o.id = i."orderId"
        WHERE i."producerId" = ${producerId}::uuid AND o.status = 'PAID'`,
      this.prisma.$queryRaw<Array<{ month: number; sales: number; revenue: bigint }>>(Prisma.sql`
        WITH periods(month, start_at, end_at) AS (VALUES ${Prisma.join(monthStarts.map((start, index) => Prisma.sql`(${index}, ${start}::timestamp, ${monthStarts[index + 1] ?? nextMonthStart}::timestamp)`))})
        SELECT p.month::int, COUNT(i.id)::int AS sales, COALESCE(SUM(i."priceCents"), 0)::bigint AS revenue
        FROM periods p LEFT JOIN orders o ON o."createdAt" >= p.start_at AND o."createdAt" < p.end_at AND o.status = 'PAID'
        LEFT JOIN order_items i ON i."orderId" = o.id AND i."producerId" = ${producerId}::uuid
        GROUP BY p.month ORDER BY p.month`),
      this.prisma.$queryRaw<
        Array<{ beatId: string; title: string; sales: number; revenue: bigint; likes: number }>
      >`
        WITH top AS (
          SELECT i."beatId", (array_agg(i.title ORDER BY i."createdAt" DESC, i.id))[1] AS title,
            COUNT(*)::int AS sales, SUM(i."priceCents")::bigint AS revenue
          FROM order_items i JOIN orders o ON o.id = i."orderId"
          WHERE i."producerId" = ${producerId}::uuid AND o.status = 'PAID'
          GROUP BY i."beatId" ORDER BY sales DESC, revenue DESC, i."beatId" LIMIT 5
        ) SELECT top.*, (SELECT COUNT(*)::int FROM beat_likes l WHERE l."beatId" = top."beatId") AS likes FROM top
        ORDER BY sales DESC, revenue DESC, "beatId"`,
      this.prisma.beat.findMany({
        where: { ownerId: producerId },
        take: 5,
        orderBy: [{ likes: { _count: 'desc' } }, { id: 'asc' }],
        select: { id: true, title: true, _count: { select: { likes: true } } },
      }),
      this.prisma.orderItem.findMany({
        where: { producerId, order: { status: OrderStatus.PAID } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 8,
        select: {
          orderId: true,
          title: true,
          licenseName: true,
          priceCents: true,
          order: { select: { createdAt: true } },
        },
      }),
      this.prisma.beatLike.count({ where: { beat: { ownerId: producerId } } }),
      this.prisma.beatEvent.count({
        where: {
          beat: { ownerId: producerId },
          type: { in: [BeatEventType.PLAY, BeatEventType.PREVIEW_START] },
        },
      }),
      this.prisma.freeDownloadLead.count({ where: { beat: { ownerId: producerId } } }),
    ]);
    const totals = totalsRows[0];
    const sales = totals.sales;
    return {
      stats: {
        totalBeats,
        publishedBeats,
        draftBeats,
        sales,
        orders: totals.orders,
        grossRevenue: Number(totals.revenue) / 100,
        averageSale: sales > 0 ? Number(totals.revenue) / sales / 100 : 0,
        revenueChange: this.percentageChange(
          Number(totals.currentRevenue) / 100,
          Number(totals.previousRevenue) / 100,
        ),
        totalLikes,
        plays,
        freeDownloads,
        conversionRate: plays > 0 ? Math.round((sales / plays) * 10000) / 100 : 0,
      },
      salesTrend: monthStarts.map((monthStart, index) => ({
        monthStart: monthStart.toISOString(),
        month: new Intl.DateTimeFormat('es-AR', { month: 'short' })
          .format(monthStart)
          .replace('.', '')
          .replace(/^./, (letter) => letter.toUpperCase()),
        sales: months[index]?.sales ?? 0,
        revenue: Number(months[index]?.revenue ?? 0) / 100,
      })),
      topBeats: topSales.map((item) => ({ ...item, revenue: Number(item.revenue) / 100 })),
      topLikedBeats: topLiked.map((beat) => ({
        beatId: beat.id,
        title: beat.title,
        likes: beat._count.likes,
      })),
      recentSales: recentSales.map((item) => ({
        orderId: item.orderId,
        beatTitle: item.title,
        licenseName: item.licenseName,
        amount: item.priceCents / 100,
        createdAt: item.order.createdAt.toISOString(),
      })),
      period: { from: firstMonth.toISOString(), to: now.toISOString() },
    };
  }

  async listOrders(userId: string, role: UserRole, page = 1, pageSize = 10) {
    const where = role === UserRole.PRODUCER ? { items: { some: { producerId: userId } } } : {};
    const [total, orders] = await this.prisma.$transaction([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          items: {
            where: role === UserRole.PRODUCER ? { producerId: userId } : undefined,
            select: {
              id: true,
              title: true,
              licenseName: true,
              priceCents: true,
              producer: { select: { id: true, displayName: true, username: true } },
            },
          },
          payments: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: {
              status: true,
              statusDetail: true,
              amountCents: true,
              provider: true,
              updatedAt: true,
            },
          },
        },
      }),
    ]);
    return {
      items: orders.map((order) => ({
        id: order.id,
        buyerEmail: order.buyerEmail,
        currency: order.currency,
        totalCents: order.totalCents,
        subtotalCents: order.subtotalCents,
        discountCents: order.discountCents,
        status: order.status,
        createdAt: order.createdAt.toISOString(),
        items: order.items,
        payment: order.payments[0]
          ? { ...order.payments[0], updatedAt: order.payments[0].updatedAt.toISOString() }
          : null,
      })),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  async listPayments(userId: string, role: UserRole, page = 1, pageSize = 10) {
    const where =
      role === UserRole.PRODUCER ? { order: { items: { some: { producerId: userId } } } } : {};
    const [total, payments] = await this.prisma.$transaction([
      this.prisma.payment.count({ where }),
      this.prisma.payment.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          order: { select: { id: true, buyerEmail: true, currency: true, totalCents: true } },
        },
      }),
    ]);
    return {
      items: payments.map((payment) => ({
        id: payment.id,
        orderId: payment.orderId,
        provider: payment.provider,
        status: payment.status,
        statusDetail: payment.statusDetail,
        amountCents: payment.amountCents,
        marketplaceFeeCents: payment.marketplaceFeeCents,
        updatedAt: payment.updatedAt.toISOString(),
        order: payment.order,
      })),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  async listAfterSalesCases(query: ListAfterSalesCasesDto) {
    const { page = 1, pageSize = 10, type, status, q } = query;
    const where: Prisma.AfterSalesCaseWhereInput = {
      ...(type ? { type } : {}),
      ...(status ? { status } : {}),
      ...(q
        ? {
            OR: [
              { subject: { contains: q, mode: 'insensitive' } },
              { contactEmail: { contains: q, mode: 'insensitive' } },
              { description: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [total, items, open, inReview, resolved] = await this.prisma.$transaction([
      this.prisma.afterSalesCase.count({ where }),
      this.prisma.afterSalesCase.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          order: { select: { id: true, status: true, totalCents: true, currency: true } },
          payment: { select: { id: true, provider: true, providerPaymentId: true, status: true } },
        },
      }),
      this.prisma.afterSalesCase.count({ where: { status: 'OPEN' } }),
      this.prisma.afterSalesCase.count({ where: { status: 'IN_REVIEW' } }),
      this.prisma.afterSalesCase.count({ where: { status: 'RESOLVED' } }),
    ]);
    return {
      items,
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      stats: { open, inReview, resolved },
    };
  }

  async createAfterSalesCase(createdById: string, dto: CreateAfterSalesCaseDto) {
    const [order, payment] = await Promise.all([
      dto.orderId
        ? this.prisma.order.findUnique({
            where: { id: dto.orderId },
            select: { id: true, buyerEmail: true, currency: true, totalCents: true },
          })
        : null,
      dto.paymentId
        ? this.prisma.payment.findUnique({
            where: { id: dto.paymentId },
            select: { id: true, orderId: true, amountCents: true },
          })
        : null,
    ]);
    if (dto.orderId && !order) throw new NotFoundException('Order not found');
    if (dto.paymentId && !payment) throw new NotFoundException('Payment not found');
    if (payment && dto.orderId && payment.orderId !== dto.orderId)
      throw new BadRequestException('Payment does not belong to the selected order');
    return this.prisma.afterSalesCase.create({
      data: {
        type: dto.type,
        subject: dto.subject.trim(),
        description: dto.description.trim(),
        contactEmail: dto.contactEmail.trim().toLowerCase(),
        orderId: order?.id,
        paymentId: payment?.id,
        amountCents: dto.amountCents ?? payment?.amountCents ?? order?.totalCents,
        currency: dto.currency?.toUpperCase() ?? order?.currency,
        createdById,
      },
      include: {
        order: { select: { id: true, status: true, totalCents: true, currency: true } },
        payment: { select: { id: true, provider: true, providerPaymentId: true, status: true } },
      },
    });
  }

  async updateAfterSalesCase(caseId: string, dto: UpdateAfterSalesCaseDto) {
    const existing = await this.prisma.afterSalesCase.findUnique({
      where: { id: caseId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('After-sales case not found');
    return this.prisma.afterSalesCase.update({
      where: { id: caseId },
      data: {
        ...(dto.status ? { status: dto.status } : {}),
        ...(dto.internalNote !== undefined
          ? { internalNote: dto.internalNote.trim() || null }
          : {}),
      },
      include: {
        order: { select: { id: true, status: true, totalCents: true, currency: true } },
        payment: { select: { id: true, provider: true, providerPaymentId: true, status: true } },
      },
    });
  }

  private percentageChange(current: number, previous: number): number | null {
    if (previous === 0) return current === 0 ? null : 100;
    return Math.round(((current - previous) / previous) * 100);
  }
}
