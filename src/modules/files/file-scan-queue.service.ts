import { Injectable, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import Redis from 'ioredis';

export const FILE_SCAN_QUEUE = 'mundo-sonoro-file-scan';

export interface FileScanJob {
  assetId: string;
  previewOnly?: boolean;
}

@Injectable()
export class FileScanQueueService implements OnModuleDestroy {
  private queue?: Queue<FileScanJob>;
  private connection?: Redis;

  constructor(private readonly config: ConfigService) {}

  async enqueue(assetId: string): Promise<void> {
    const queue = this.getQueue();
    const existing = await queue.getJob(`file-scan-${assetId}`);
    if (existing) {
      const state = await existing.getState();
      if (state === 'failed') await existing.retry();
      if (state !== 'completed') return;
      await existing.remove();
    }
    await queue.add(
      'scan-file',
      { assetId },
      {
        jobId: `file-scan-${assetId}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: 1_000,
        removeOnFail: 5_000,
      },
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue?.close();
    await this.connection?.quit();
  }

  private getQueue(): Queue<FileScanJob> {
    if (this.queue) return this.queue;
    const redisUrl = this.config.get<string>('redis.url');
    if (!redisUrl) {
      throw new ServiceUnavailableException('La cola de análisis no está configurada.');
    }
    this.connection = new Redis(redisUrl, {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 5_000,
    });
    this.queue = new Queue<FileScanJob>(FILE_SCAN_QUEUE, { connection: this.connection });
    return this.queue;
  }
}
