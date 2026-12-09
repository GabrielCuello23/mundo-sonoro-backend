import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { ResponseCacheService } from '../../common/services/response-cache.service';

type RankedProducer = {
  id: string;
  displayName: string;
  username: string | null;
  storeName: string | null;
};

@Injectable()
export class RankingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: ResponseCacheService,
  ) {}

  getRankings() {
    return this.cache.remember('mundo-sonoro:rankings:v2', 120, async () => {
      const now = new Date();
      const [publishers, sellers] = await Promise.all([
        this.prisma.$queryRaw<Array<RankedProducer & { publishedBeats: number }>>`
          SELECT u.id, u."displayName", u.username, u."storeName", COUNT(*)::int AS "publishedBeats"
          FROM beats b JOIN users u ON u.id = b."ownerId"
          WHERE u.role = 'PRODUCER' AND u."isActive" = true AND b.status = 'PUBLISHED'
            AND (b."scheduledAt" IS NULL OR b."scheduledAt" <= ${now})
          GROUP BY u.id ORDER BY "publishedBeats" DESC, u."displayName", u.id LIMIT 30`,
        this.prisma.$queryRaw<Array<RankedProducer & { sales: number; revenueCents: bigint }>>`
          SELECT u.id, u."displayName", u.username, u."storeName", COUNT(*)::int AS sales,
            SUM(i."priceCents")::bigint AS "revenueCents"
          FROM order_items i JOIN orders o ON o.id = i."orderId"
          JOIN users u ON u.id = i."producerId"
          WHERE o.status = 'PAID' AND u.role = 'PRODUCER' AND u."isActive" = true
          GROUP BY u.id ORDER BY sales DESC, "revenueCents" DESC, u."displayName", u.id LIMIT 30`,
      ]);
      return {
        topPublishers: publishers.map((item, index) => ({ rank: index + 1, ...item })),
        topSellers: sellers.map(({ revenueCents, ...item }, index) => ({
          rank: index + 1,
          ...item,
          revenue: Number(revenueCents) / 100,
        })),
        generatedAt: now.toISOString(),
      };
    });
  }
}
