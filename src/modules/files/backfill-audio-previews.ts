import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { FILE_SCAN_QUEUE, FileScanJob } from './file-scan-queue.service';

async function main() {
  if (!process.env.REDIS_URL) throw new Error('REDIS_URL is required');
  const prisma = new PrismaClient();
  const connection = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1 });
  const queue = new Queue<FileScanJob>(FILE_SCAN_QUEUE, { connection });
  try {
    let cursor: string | undefined;
    let queued = 0;
    for (;;) {
      const assets = await prisma.fileAsset.findMany({
        where: { kind: 'AUDIO', status: 'READY', previewObjectKey: null },
        orderBy: { id: 'asc' },
        take: 100,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true },
      });
      if (!assets.length) break;
      for (const asset of assets) {
        await queue.add(
          'generate-preview',
          { assetId: asset.id, previewOnly: true },
          {
            jobId: `preview-${asset.id}`,
            attempts: 3,
            backoff: { type: 'exponential', delay: 5000 },
            removeOnComplete: true,
            removeOnFail: true,
          },
        );
        queued++;
      }
      cursor = assets[assets.length - 1].id;
    }
    console.info(JSON.stringify({ event: 'audio_preview_backfill_queued', queued }));
  } finally {
    await queue.close();
    await connection.quit();
    await prisma.$disconnect();
  }
}
void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
