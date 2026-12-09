import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DigitalPurchaseStatus, OrderStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { ReceiptQueueService } from './receipt-queue.service';

@Injectable()
export class ReceiptReconciliationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReceiptReconciliationService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  private cursor?: string;
  private digitalCursor?: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly receipts: ReceiptQueueService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.reconcile(), 60_000);
    void this.reconcile();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async reconcile() {
    if (this.running) return;
    this.running = true;
    try {
      const orders = await this.prisma.order.findMany({
        where: {
          status: OrderStatus.PAID,
          receiptEmailSentAt: null,
          ...(this.cursor ? { id: { gt: this.cursor } } : {}),
        },
        orderBy: { id: 'asc' },
        take: 25,
        select: { id: true },
      });
      for (const order of orders) {
        await this.receipts.enqueue('order', order.id);
        this.cursor = order.id;
      }
      if (orders.length < 25) this.cursor = undefined;
      const kits = await this.prisma.digitalProductPurchase.findMany({
        where: {
          status: DigitalPurchaseStatus.PAID,
          receiptEmailSentAt: null,
          ...(this.digitalCursor ? { id: { gt: this.digitalCursor } } : {}),
        },
        orderBy: { id: 'asc' },
        take: 25,
        select: { id: true },
      });
      for (const kit of kits) {
        await this.receipts.enqueue('digital', kit.id);
        this.digitalCursor = kit.id;
      }
      if (kits.length < 25) this.digitalCursor = undefined;
    } catch (error) {
      this.logger.error(
        'Falló la reconciliación de recibos',
        error instanceof Error ? error.stack : undefined,
      );
    } finally {
      this.running = false;
    }
  }
}
