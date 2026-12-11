import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { PaymentsService } from './payments.service';

@Injectable()
export class PaymentReconciliationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PaymentReconciliationService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  private cursors: Partial<Record<'order' | 'digital' | 'service', string>> = {};
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.reconcile(), 60_000);
    this.timer.unref();
    void this.reconcile();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async reconcile() {
    if (this.running) return;
    this.running = true;
    try {
      const since = new Date(Date.now() - 7 * 86_400_000);
      for (const kind of ['order', 'digital', 'service'] as const) {
        const cursor = this.cursors[kind];
        const where = {
          ...(cursor ? { id: { gt: cursor } } : {}),
          createdAt: { lt: new Date(Date.now() - 30_000) },
        };
        const rows =
          kind === 'order'
            ? await this.prisma.order.findMany({
                where: { ...where, OR: [{ status: 'PENDING' }, { updatedAt: { gte: since } }] },
                select: { id: true },
                orderBy: { id: 'asc' },
                take: 5,
              })
            : kind === 'digital'
              ? await this.prisma.digitalProductPurchase.findMany({
                  where: { ...where, OR: [{ status: 'PENDING' }, { updatedAt: { gte: since } }] },
                  select: { id: true },
                  orderBy: { id: 'asc' },
                  take: 5,
                })
              : await this.prisma.serviceOrder.findMany({
                  where: {
                    ...where,
                    OR: [
                      { paymentStatus: { in: ['PENDING', 'IN_PROCESS'] } },
                      { updatedAt: { gte: since } },
                    ],
                  },
                  select: { id: true },
                  orderBy: { id: 'asc' },
                  take: 5,
                });
        for (const row of rows) {
          try {
            if (kind === 'order') await this.payments.reconcileOrderPayment(row.id);
            else if (kind === 'digital') await this.payments.reconcileDigitalPayment(row.id);
            else await this.payments.reconcileServicePayment(row.id);
          } catch {
            this.logger.warn(`Payment reconciliation pending: ${kind} ${row.id}`);
          }
          this.cursors[kind] = row.id;
        }
        if (rows.length < 5) delete this.cursors[kind];
      }
    } catch {
      this.logger.warn('Payment reconciliation unavailable; the next batch will retry.');
    } finally {
      this.running = false;
    }
  }
}
