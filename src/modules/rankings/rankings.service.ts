import { Injectable } from '@nestjs/common';
import { BeatStatus, OrderStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';

@Injectable()
export class RankingsService {
  constructor(private readonly prisma: PrismaService) {}

  async getRankings() {
    const now = new Date();
    const [producers, publishedCounts, sales] = await Promise.all([
      this.prisma.user.findMany({
        where: { role: UserRole.PRODUCER, isActive: true },
        select: { id: true, displayName: true, username: true, storeName: true },
      }),
      this.prisma.beat.groupBy({
        by: ['ownerId'],
        where: {
          status: BeatStatus.PUBLISHED,
          OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }],
        },
        _count: { _all: true },
      }),
      this.prisma.orderItem.groupBy({
        by: ['producerId'],
        where: { order: { status: OrderStatus.PAID } },
        _count: { _all: true },
        _sum: { priceCents: true },
      }),
    ]);
    const producerById = new Map(producers.map((producer) => [producer.id, producer]));
    const profile = (producerId: string) => {
      const producer = producerById.get(producerId);
      if (!producer) return null;
      return {
        id: producer.id,
        displayName: producer.displayName,
        username: producer.username,
        storeName: producer.storeName,
      };
    };
    const topPublishers = publishedCounts
      .map((item) => ({ producer: profile(item.ownerId), publishedBeats: item._count._all }))
      .filter(
        (
          item,
        ): item is { producer: NonNullable<ReturnType<typeof profile>>; publishedBeats: number } =>
          Boolean(item.producer),
      )
      .sort(
        (a, b) =>
          b.publishedBeats - a.publishedBeats ||
          a.producer.displayName.localeCompare(b.producer.displayName),
      )
      .slice(0, 30)
      .map((item, index) => ({
        rank: index + 1,
        ...item.producer,
        publishedBeats: item.publishedBeats,
      }));
    const topSellers = sales
      .map((item) => ({
        producer: profile(item.producerId),
        sales: item._count._all,
        revenueCents: item._sum.priceCents ?? 0,
      }))
      .filter(
        (
          item,
        ): item is {
          producer: NonNullable<ReturnType<typeof profile>>;
          sales: number;
          revenueCents: number;
        } => Boolean(item.producer),
      )
      .sort(
        (a, b) =>
          b.sales - a.sales ||
          b.revenueCents - a.revenueCents ||
          a.producer.displayName.localeCompare(b.producer.displayName),
      )
      .slice(0, 30)
      .map((item, index) => ({
        rank: index + 1,
        ...item.producer,
        sales: item.sales,
        revenue: item.revenueCents / 100,
      }));
    return { topPublishers, topSellers, generatedAt: now.toISOString() };
  }
}
