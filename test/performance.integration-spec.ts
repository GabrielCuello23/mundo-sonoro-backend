import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { S3Client } from '@aws-sdk/client-s3';
import { PrismaService } from '../src/database/prisma.service';
import { CatalogService } from '../src/modules/catalog/catalog.service';
import { ProductsService } from '../src/modules/products/products.service';
import { AdminService } from '../src/modules/admin/admin.service';
import { RankingsService } from '../src/modules/rankings/rankings.service';
import { ResponseCacheService } from '../src/common/services/response-cache.service';
import { IdentityService } from '../src/modules/identity/identity.service';
import { recoverPaidPurchases } from '../src/modules/purchases/purchase-recovery.service';
import { requestMetrics } from '../src/common/observability/request-metrics';

// This suite writes fixtures. It is intentionally restricted to a disposable local database.
const url = new URL(process.env.PERFORMANCE_DATABASE_URL ?? 'http://missing');
if (
  !['127.0.0.1', 'localhost'].includes(url.hostname) ||
  !url.pathname.includes('performance_test')
) {
  throw new Error(
    'Set PERFORMANCE_DATABASE_URL to an isolated local performance_test database with all migrations applied.',
  );
}
process.env.DATABASE_URL = url.toString();
const db = new PrismaService();
const config = new ConfigService({
  r2: {
    endpoint: 'https://storage.example.test',
    bucket: 'test',
    accessKeyId: 'test',
    secretAccessKey: 'test',
    presignTtlSeconds: 900,
  },
});
const storage = new S3Client({
  region: 'auto',
  endpoint: 'https://storage.example.test',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
});
const files = {
  getClientForPresign: () => storage,
  withUrl: async (asset: { id: string }) => ({ imageUrl: `https://example.test/${asset.id}` }),
};
const cache = new ResponseCacheService(config);
const identity = new IdentityService(db, config, files as never);
const catalog = new CatalogService(
  db,
  files as never,
  config,
  identity,
  {} as never,
  {} as never,
  cache,
);
const products = new ProductsService(db, files as never, identity);
const admin = new AdminService(db);
const producerId = randomUUID();
const buyerId = randomUUID();
const inactiveId = randomUUID();
const beatIds = Array.from({ length: 35 }, () => randomUUID());
const assetIds = beatIds.map(() => randomUUID());
const licenseIds = beatIds.map(() => randomUUID());
const kitIds = beatIds.map(() => randomUUID());
const orderIds = [randomUUID(), randomUUID()];
const marker = producerId.slice(0, 8);

describe('performance changes against PostgreSQL', () => {
  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [
        {
          id: producerId,
          email: `${marker}-producer@example.test`,
          username: `performance-${marker}`,
          displayName: 'Performance producer',
          role: 'PRODUCER',
          emailVerifiedAt: new Date(),
        },
        {
          id: buyerId,
          email: `${marker}-buyer@example.test`,
          displayName: 'Performance buyer',
          emailVerifiedAt: new Date(),
        },
        {
          id: inactiveId,
          email: `${marker}-inactive@example.test`,
          username: `inactive-${marker}`,
          displayName: 'Inactive',
          role: 'PRODUCER',
          isActive: false,
        },
      ],
    });
    await db.fileAsset.createMany({
      data: assetIds.map((id) => ({
        id,
        ownerId: producerId,
        originalName: 'preview.mp3',
        objectKey: `${marker}/${id}`,
        extension: 'mp3',
        mimeType: 'audio/mpeg',
        sizeBytes: 10,
        status: 'READY',
      })),
    });
    await db.beat.createMany({
      data: beatIds.map((id, index) => ({
        id,
        ownerId: producerId,
        audioAssetId: assetIds[index],
        title: `Track ${String(index).padStart(2, '0')}`,
        tags: ['wav'],
        genre: index % 2 ? 'Trap' : 'Jazz',
        mood: 'Calm',
        bpm: 90 + index,
        status: 'PUBLISHED',
        createdAt: new Date('2026-12-01T00:00:00Z'),
      })),
    });
    await db.beatLicense.createMany({
      data: licenseIds.map((id, index) => ({
        id,
        beatId: beatIds[index],
        type: 'BASIC',
        name: 'Basic',
        deliveryFormat: 'WAV',
        priceCents: (index + 1) * 1000,
      })),
    });
    await db.digitalProduct.createMany({
      data: kitIds.map((id, index) => ({
        id,
        ownerId: producerId,
        title: `Kit ${index}`,
        slug: `kit-${id}`,
        tags: [],
        priceCents: 1000,
        licenseName: 'Kit license',
        status: 'PUBLISHED',
        visibility: 'PUBLIC',
      })),
    });
    await db.serviceOffering.createMany({
      data: beatIds.map((id) => ({
        ownerId: producerId,
        title: 'Mixing',
        slug: `service-${id}`,
        category: 'MIXING',
        description: 'Mixing service',
        includes: [],
        priceCents: 1000,
        deliveryDays: 3,
      })),
    });
    await db.serviceOffering.updateMany({
      where: { ownerId: producerId },
      data: { status: 'PUBLISHED' },
    });
    for (const [index, id] of orderIds.entries()) {
      await db.order.create({
        data: {
          id,
          buyerEmail: `${marker}-buyer@example.test`,
          externalReference: id,
          status: 'PAID',
          totalCents: index === 0 ? 3000 : 3000,
          items: {
            create: (index === 0 ? [0, 1] : [2]).map((i) => ({
              beatId: beatIds[i],
              producerId,
              licenseId: licenseIds[i],
              title: `Track ${i}`,
              licenseName: 'Basic',
              priceCents: (i + 1) * 1000,
              deliveryFormat: 'WAV',
            })),
          },
        },
      });
    }
    await db.beatLike.createMany({
      data: [0, 1, 2].map((i) => ({
        beatId: beatIds[0],
        visitorId: randomUUID(),
        createdAt: new Date(Date.now() + i),
      })),
    });
    await db.beatComment.createMany({
      data: beatIds.map((id) => ({ id: randomUUID(), beatId: beatIds[0], content: id })),
    });
  }, 30000);
  afterAll(async () => {
    await db.$disconnect();
    storage.destroy();
    cache.onModuleDestroy();
  });

  it('maintains minimum prices on enabled-license edits, deletions and rollback', async () => {
    const beatId = beatIds[34];
    const alternate = await db.beatLicense.create({
      data: { beatId, type: 'PREMIUM', name: 'Premium', deliveryFormat: 'WAV', priceCents: 200 },
    });
    expect((await db.beat.findUniqueOrThrow({ where: { id: beatId } })).minimumPriceCents).toBe(
      200,
    );
    await db.beatLicense.update({ where: { id: alternate.id }, data: { enabled: false } });
    expect((await db.beat.findUniqueOrThrow({ where: { id: beatId } })).minimumPriceCents).toBe(
      35000,
    );
    await expect(
      db.$transaction(async (tx) => {
        await tx.beatLicense.update({ where: { id: alternate.id }, data: { enabled: true } });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect((await db.beat.findUniqueOrThrow({ where: { id: beatId } })).minimumPriceCents).toBe(
      35000,
    );
    await Promise.all([
      db.beatLicense.update({ where: { id: licenseIds[34] }, data: { priceCents: 90 } }),
      db.beatLicense.update({
        where: { id: alternate.id },
        data: { enabled: true, priceCents: 80 },
      }),
    ]);
    expect((await db.beat.findUniqueOrThrow({ where: { id: beatId } })).minimumPriceCents).toBe(80);
    await db.beatLicense.update({ where: { id: licenseIds[34] }, data: { priceCents: 35000 } });
    await db.beatLicense.delete({ where: { id: alternate.id } });
  });

  it('paginates ties and chronological cursors without dropping or duplicating beats', async () => {
    const first = await catalog.listPublicBeats({
      ownerId: producerId,
      pageSize: 10,
      sort: 'newest',
    });
    const next = await catalog.listPublicBeats({
      ownerId: producerId,
      pageSize: 10,
      sort: 'newest',
      cursor: first.nextCursor!,
    });
    expect(first.pagination.total).toBe(35);
    expect(first.items).toHaveLength(10);
    expect(new Set([...first.items, ...next.items].map(({ id }) => id)).size).toBe(20);
    expect(
      (
        await catalog.listPublicBeats({
          ownerId: producerId,
          sort: 'priceAsc',
          maxPriceCents: 5000,
        })
      ).items.map((beat) => beat.licenses[0].priceCents),
    ).toEqual([1000, 2000, 3000, 4000, 5000]);
    expect(
      (await catalog.listPublicBeats({ ownerId: producerId, genre: 'Trap', verifiedOnly: 'true' }))
        .pagination.total,
    ).toBe(17);
  });

  it('bounds store, extras, services and comments and exposes lightweight editor options', async () => {
    const store = await catalog.getPublicProducer(`performance-${marker}`);
    expect(store.beats).toHaveLength(30);
    expect(store.pagination.total).toBe(35);
    const extras = await products.getPublicProducerExtras(`performance-${marker}`);
    expect(extras.products).toHaveLength(30);
    expect(extras.services).toHaveLength(30);
    expect(extras.pagination).toMatchObject({ productsHasMore: true, servicesHasMore: true });
    expect(extras.products[0].files).toEqual([]);
    const last = await products.getPublicProducerExtras(`performance-${marker}`, 2);
    expect(last.products).toHaveLength(5);
    expect(last.pagination.productsHasMore).toBe(false);
    const options = await catalog.publicProducerOptions(`performance-${marker}`, 2, 30);
    expect(options.items).toHaveLength(5);
    expect(options.items[0]).not.toHaveProperty('audio');
    const comments = await catalog.listComments(beatIds[0]);
    expect(comments.items).toHaveLength(30);
    expect(comments.pagination.hasMore).toBe(true);
    const child = await db.beatComment.create({
      data: { beatId: beatIds[0], parentId: comments.items[0].id, content: 'Reply' },
    });
    const replies = await catalog.listComments(beatIds[0], undefined, undefined, {
      parentId: comments.items[0].id,
    });
    expect(replies.items.map(({ id }) => id)).toEqual([child.id]);
  });

  it('calculates dashboard totals, monthly series and rankings in SQL', async () => {
    const dashboard = await admin.getProducerDashboard(producerId);
    expect(dashboard.stats).toMatchObject({ sales: 3, orders: 2, grossRevenue: 60, totalLikes: 3 });
    expect(dashboard.salesTrend.reduce((sum, month) => sum + month.revenue, 0)).toBe(60);
    expect(dashboard.topLikedBeats[0]).toMatchObject({ beatId: beatIds[0], likes: 3 });
    expect(dashboard.recentSales).toHaveLength(3);
    const rankings = await new RankingsService(db, cache).getRankings();
    expect(rankings.topSellers.find(({ id }) => id === producerId)).toMatchObject({
      sales: 3,
      revenue: 60,
    });
  });

  it('recovers paid purchases only for verified active email owners', async () => {
    const unverified = await db.user.create({
      data: { email: `${marker}-unverified@example.test`, displayName: 'Unverified' },
    });
    const untouched = await db.order.create({
      data: {
        buyerEmail: unverified.email,
        totalCents: 1,
        externalReference: randomUUID(),
        status: 'PAID',
      },
    });
    // A purchase access token must remain usable until the owner explicitly signs in.
    await recoverPaidPurchases(db, 'order');
    expect((await db.order.findUniqueOrThrow({ where: { id: orderIds[0] } })).buyerId).toBeNull();
    await db.authSession.create({
      data: { userId: buyerId, expiresAt: new Date(Date.now() + 60000) },
    });
    await recoverPaidPurchases(db, 'order');
    expect((await db.order.findUniqueOrThrow({ where: { id: orderIds[0] } })).buyerId).toBe(
      buyerId,
    );
    expect((await db.order.findUniqueOrThrow({ where: { id: untouched.id } })).buyerId).toBeNull();
  });

  it('attributes real delegates, raw queries and interactive transactions to the request', async () => {
    const metrics = { requestId: randomUUID(), dbOperationCount: 0, dbOperationMs: 0 };
    await requestMetrics.run(metrics, async () => {
      await db.user.count();
      await db.$queryRaw`SELECT 1`;
      await db.$transaction(async (tx) => {
        await tx.user.count();
      });
    });
    expect(metrics.dbOperationCount).toBe(3);
    expect(metrics.dbOperationMs).toBeGreaterThan(0);
  });
});
