import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';

/** Reconcile only purchases whose verified owner signed in after creating them. */
export async function recoverPaidPurchases(
  prisma: PrismaService,
  kind: 'order' | 'digital',
  id?: string,
) {
  const table = kind === 'order' ? Prisma.sql`orders` : Prisma.sql`digital_product_purchases`;
  const clearToken =
    kind === 'order'
      ? Prisma.sql`"guestAccessTokenHash" = NULL, "guestAccessTokenExpiresAt" = NULL`
      : Prisma.sql`"accessTokenHash" = NULL, "accessTokenExpiresAt" = NULL`;
  return prisma.$executeRaw(Prisma.sql`
    WITH candidates AS (
      SELECT p.id, u.id AS user_id FROM ${table} p
      JOIN LATERAL (
        SELECT id FROM users WHERE lower(email) = lower(p."buyerEmail")
          AND "emailVerifiedAt" IS NOT NULL AND "isActive" = true
          AND EXISTS (SELECT 1 FROM auth_sessions s WHERE s."userId" = users.id
            AND s."revokedAt" IS NULL AND s."expiresAt" > NOW()
            AND s."createdAt" >= p."createdAt" AND s."createdAt" >= users."emailVerifiedAt")
        ORDER BY "createdAt", id LIMIT 1
      ) u ON true
      WHERE p."buyerId" IS NULL AND p.status = 'PAID'
        ${id ? Prisma.sql`AND p.id = ${id}::uuid` : Prisma.empty}
      ORDER BY p.id LIMIT 100
    ) UPDATE ${table} p SET "buyerId" = c.user_id, ${clearToken}, "updatedAt" = NOW()
      FROM candidates c WHERE p.id = c.id AND p."buyerId" IS NULL AND p.status = 'PAID'`);
}

@Injectable()
export class PurchaseRecoveryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PurchaseRecoveryService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  constructor(private readonly prisma: PrismaService) {}
  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    void this.recover();
    this.timer = setInterval(() => void this.recover(), 60_000);
    this.timer.unref();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  async recover() {
    if (this.running) return;
    this.running = true;
    try {
      await recoverPaidPurchases(this.prisma, 'order');
      await recoverPaidPurchases(this.prisma, 'digital');
    } catch {
      this.logger.warn('Purchase recovery failed; next batch will retry');
    } finally {
      this.running = false;
    }
  }
}
