import { Injectable } from '@nestjs/common';
import { BeatEventType, BeatStatus, OrderStatus, PaymentStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';

@Injectable()
export class AdminService {
  constructor(private readonly prisma: PrismaService) {}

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
      publishedInRange,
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
      this.prisma.beat.findMany({
        where: { ...publicBeatFilter, createdAt: { gte: firstMonth } },
        select: { createdAt: true },
      }),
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

    return {
      stats: {
        grossRevenue: revenue,
        revenueChange: this.percentageChange(currentRevenueValue, previousRevenueValue),
        orders: paidOrders,
        ordersChange: this.percentageChange(currentOrders, previousOrders),
        publishedBeats,
        pendingReviews,
      },
      publicationTrend: monthStarts.map((monthStart, index) => ({
        month: new Intl.DateTimeFormat('es-AR', { month: 'short' })
          .format(monthStart)
          .replace('.', '')
          .replace(/^./, (letter) => letter.toUpperCase()),
        publishedBeats: publishedInRange.filter(
          (beat) =>
            beat.createdAt >= monthStart &&
            beat.createdAt <
              (monthStarts[index + 1] ?? new Date(now.getFullYear(), now.getMonth() + 1, 1)),
        ).length,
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

    const [totalBeats, publishedBeats, draftBeats, paidItems, likedBeats, plays, freeDownloads] =
      await Promise.all([
        this.prisma.beat.count({ where: { ownerId: producerId } }),
        this.prisma.beat.count({ where: { ownerId: producerId, ...publicBeatFilter } }),
        this.prisma.beat.count({ where: { ownerId: producerId, status: BeatStatus.DRAFT } }),
        this.prisma.orderItem.findMany({
          where: { producerId, order: { status: OrderStatus.PAID } },
          orderBy: { createdAt: 'desc' },
          select: {
            orderId: true,
            beatId: true,
            title: true,
            licenseName: true,
            priceCents: true,
            createdAt: true,
            order: { select: { createdAt: true } },
          },
        }),
        this.prisma.beat.findMany({
          where: { ownerId: producerId },
          select: { id: true, title: true, _count: { select: { likes: true } } },
        }),
        this.prisma.beatEvent.count({
          where: {
            beat: { ownerId: producerId },
            type: { in: [BeatEventType.PLAY, BeatEventType.PREVIEW_START] },
          },
        }),
        this.prisma.freeDownloadLead.count({ where: { beat: { ownerId: producerId } } }),
      ]);

    const orders = new Set(paidItems.map((item) => item.orderId));
    const grossRevenueCents = paidItems.reduce((total, item) => total + item.priceCents, 0);
    const currentRevenueCents = paidItems
      .filter(
        (item) =>
          item.order.createdAt >= currentMonthStart && item.order.createdAt < nextMonthStart,
      )
      .reduce((total, item) => total + item.priceCents, 0);
    const previousRevenueCents = paidItems
      .filter(
        (item) =>
          item.order.createdAt >= previousMonthStart && item.order.createdAt < currentMonthStart,
      )
      .reduce((total, item) => total + item.priceCents, 0);

    const beatTotals = new Map<
      string,
      { beatId: string; title: string; sales: number; revenueCents: number }
    >();
    for (const item of paidItems) {
      const current = beatTotals.get(item.beatId) ?? {
        beatId: item.beatId,
        title: item.title,
        sales: 0,
        revenueCents: 0,
      };
      current.sales += 1;
      current.revenueCents += item.priceCents;
      beatTotals.set(item.beatId, current);
    }

    const likeCounts = new Map(likedBeats.map((beat) => [beat.id, beat._count.likes]));
    const totalLikes = likedBeats.reduce((total, beat) => total + beat._count.likes, 0);

    return {
      stats: {
        totalBeats,
        publishedBeats,
        draftBeats,
        sales: paidItems.length,
        orders: orders.size,
        grossRevenue: grossRevenueCents / 100,
        averageSale: paidItems.length > 0 ? grossRevenueCents / paidItems.length / 100 : 0,
        revenueChange: this.percentageChange(currentRevenueCents / 100, previousRevenueCents / 100),
        totalLikes,
        plays,
        freeDownloads,
        conversionRate: plays > 0 ? Math.round((paidItems.length / plays) * 10000) / 100 : 0,
      },
      salesTrend: monthStarts.map((monthStart, index) => {
        const end = monthStarts[index + 1] ?? nextMonthStart;
        const items = paidItems.filter(
          (item) => item.order.createdAt >= monthStart && item.order.createdAt < end,
        );
        return {
          month: new Intl.DateTimeFormat('es-AR', { month: 'short' })
            .format(monthStart)
            .replace('.', '')
            .replace(/^./, (letter) => letter.toUpperCase()),
          sales: items.length,
          revenue: items.reduce((total, item) => total + item.priceCents, 0) / 100,
        };
      }),
      topBeats: [...beatTotals.values()]
        .sort((a, b) => b.sales - a.sales || b.revenueCents - a.revenueCents)
        .slice(0, 5)
        .map(({ revenueCents, ...beat }) => ({
          ...beat,
          likes: likeCounts.get(beat.beatId) ?? 0,
          revenue: revenueCents / 100,
        })),
      topLikedBeats: likedBeats
        .map((beat) => ({ beatId: beat.id, title: beat.title, likes: beat._count.likes }))
        .sort((a, b) => b.likes - a.likes)
        .slice(0, 5),
      recentSales: paidItems.slice(0, 8).map((item) => ({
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

  private percentageChange(current: number, previous: number): number | null {
    if (previous === 0) return current === 0 ? null : 100;
    return Math.round(((current - previous) / previous) * 100);
  }
}
