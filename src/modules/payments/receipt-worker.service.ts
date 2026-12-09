import { recoverPaidPurchases } from '../purchases/purchase-recovery.service';
import { PrismaService } from '../../database/prisma.service';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Worker } from 'bullmq';
import Redis from 'ioredis';
import { PaymentsService } from './payments.service';
import { RECEIPT_QUEUE, ReceiptJob } from './receipt-queue.service';

@Injectable()
export class ReceiptWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReceiptWorkerService.name);
  private worker?: Worker<ReceiptJob>;
  private connection?: Redis;
  constructor(
    private readonly config: ConfigService,
    private readonly payments: PaymentsService,
    private readonly prisma: PrismaService,
  ) {}
  onModuleInit() {
    const url = this.config.get<string>('redis.url');
    if (!url || process.env.NODE_ENV === 'test' || !this.config.get<string>('email.resendApiKey'))
      return;
    this.connection = new Redis(url, { maxRetriesPerRequest: null });
    this.connection.on('error', () => undefined);
    this.worker = new Worker<ReceiptJob>(
      RECEIPT_QUEUE,
      async ({ data }) => {
        await recoverPaidPurchases(this.prisma, data.kind, data.id);
        if (data.kind === 'order') await this.payments.sendOrderReceipt(data.id, true);
        else await this.payments.sendDigitalReceipt(data.id, true);
      },
      { connection: this.connection, concurrency: 2 },
    );
    this.worker.on('error', (error) => this.logger.error(`Receipt worker: ${error.message}`));
    this.worker.on('failed', (job) => this.logger.warn(`Receipt job failed: ${job?.id}`));
  }
  async onModuleDestroy() {
    await this.worker?.close();
    this.connection?.disconnect();
  }
}
