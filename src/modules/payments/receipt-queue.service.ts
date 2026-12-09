import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import Redis from 'ioredis';

export const RECEIPT_QUEUE = 'mundo-sonoro-receipts';
export type ReceiptJob = { kind: 'order' | 'digital'; id: string };

@Injectable()
export class ReceiptQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(ReceiptQueueService.name);
  private queue?: Queue<ReceiptJob>;
  private connection?: Redis;
  constructor(private readonly config: ConfigService) {}

  async enqueue(kind: ReceiptJob['kind'], id: string): Promise<void> {
    const url = this.config.get<string>('redis.url');
    if (!url || !this.config.get<string>('email.resendApiKey')) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (!this.queue) {
        this.connection = new Redis(url, {
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
          connectTimeout: 1000,
          commandTimeout: 1500,
        });
        this.connection.on('error', () => undefined);
        this.queue = new Queue<ReceiptJob>(RECEIPT_QUEUE, { connection: this.connection });
        this.queue.on('error', () => undefined);
      }
      await Promise.race([
        this.queue.add(
          'send-receipt',
          { kind, id },
          {
            jobId: `receipt-${kind}-${id}`,
            attempts: 5,
            backoff: { type: 'exponential', delay: 5000 },
            removeOnComplete: true,
            removeOnFail: true,
          },
        ),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Receipt queue timeout')), 1500);
        }),
      ]);
    } catch {
      // receiptEmailSentAt remains null: reconciliation will enqueue it again.
      this.logger.warn(`Receipt enqueue failed for ${kind} ${id}; reconciliation will retry`);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async onModuleDestroy() {
    await this.queue?.close();
    this.connection?.disconnect();
  }
}
