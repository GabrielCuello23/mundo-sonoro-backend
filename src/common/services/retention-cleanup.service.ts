import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

@Injectable()
export class RetentionCleanupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RetentionCleanupService.name);
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    void this.cleanup();
    this.timer = setInterval(() => void this.cleanup(), CLEANUP_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async cleanup(): Promise<void> {
    const now = new Date();
    const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    try {
      await this.prisma.$transaction([
        this.prisma.authSession.deleteMany({ where: { expiresAt: { lt: now } } }),
        this.prisma.authRateLimit.deleteMany({ where: { windowStartedAt: { lt: oneDayAgo } } }),
        this.prisma.googleOAuthState.deleteMany({
          where: { OR: [{ expiresAt: { lt: now } }, { consumedAt: { not: null } }] },
        }),
        this.prisma.loginCode.deleteMany({
          where: { OR: [{ expiresAt: { lt: now } }, { createdAt: { lt: oneDayAgo } }] },
        }),
        this.prisma.adminLoginChallenge.deleteMany({
          where: { OR: [{ expiresAt: { lt: now } }, { consumedAt: { not: null } }] },
        }),
        this.prisma.emailVerificationCode.deleteMany({
          where: { OR: [{ expiresAt: { lt: now } }, { createdAt: { lt: oneDayAgo } }] },
        }),
        this.prisma.authIdempotency.deleteMany({ where: { createdAt: { lt: thirtyDaysAgo } } }),
      ]);
    } catch (error) {
      this.logger.warn(`No se pudo completar la limpieza de retención: ${String(error)}`);
    }
  }
}
