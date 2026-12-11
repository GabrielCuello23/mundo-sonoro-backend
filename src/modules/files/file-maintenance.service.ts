import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service';
import { FilesService } from './files.service';
import { FileScanQueueService } from './file-scan-queue.service';

@Injectable()
export class FileMaintenanceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FileMaintenanceService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly scans: FileScanQueueService,
    private readonly config: ConfigService,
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
    if (this.running || !this.config.get<string>('r2.bucket')) return;
    this.running = true;
    try {
      const deletions = await this.prisma.storageDeletionJob.findMany({
        where: { availableAt: { lte: new Date() } },
        orderBy: { availableAt: 'asc' },
        take: 25,
      });
      for (const job of deletions) await this.files.purgeObject(job.objectKey);
      if (this.config.get<string>('redis.url')) {
        const stranded = await this.prisma.fileAsset.findMany({
          where: { status: 'SCANNING', updatedAt: { lt: new Date(Date.now() - 5 * 60_000) } },
          orderBy: { updatedAt: 'asc' },
          take: 25,
          select: { id: true },
        });
        for (const asset of stranded) await this.scans.enqueue(asset.id);
      }
      const abandoned = await this.prisma.fileAsset.findMany({
        where: {
          status: { in: ['PENDING', 'FAILED', 'INFECTED'] },
          updatedAt: { lt: new Date(Date.now() - 7 * 86_400_000) },
        },
        orderBy: { updatedAt: 'asc' },
        take: 10,
        select: { id: true, ownerId: true },
      });
      for (const asset of abandoned) {
        try {
          await this.files.remove(asset.ownerId, asset.id);
        } catch {
          /* Referenced files are never deleted. */
        }
      }
    } catch {
      this.logger.warn('File maintenance pending; the next batch will retry.');
    } finally {
      this.running = false;
    }
  }
}
