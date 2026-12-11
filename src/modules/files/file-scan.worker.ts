import 'dotenv/config';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { FileAssetKind, FileAssetStatus, PrismaClient } from '@prisma/client';
import { Worker, type Job } from 'bullmq';
import Redis from 'ioredis';
import { FILE_SCAN_HEARTBEAT } from '../health/health.service';
import net from 'node:net';
import { freezeUpload } from './immutable-upload';
import { FILE_SCAN_QUEUE, type FileScanJob } from './file-scan-queue.service';

import { generateAudioPreview } from './audio-preview';

const prisma = new PrismaClient();
const redisUrl = requiredEnv('REDIS_URL');
const bucket = requiredEnv('R2_BUCKET');
const s3 = new S3Client({
  region: 'auto',
  endpoint: requiredEnv('R2_ENDPOINT'),
  forcePathStyle: true,
  credentials: {
    accessKeyId: requiredEnv('R2_ACCESS_KEY_ID'),
    secretAccessKey: requiredEnv('R2_SECRET_ACCESS_KEY'),
  },
});
const redis = new Redis(redisUrl, { maxRetriesPerRequest: null });
const clamavHost = process.env.CLAMAV_HOST ?? 'clamav';
const clamavPort = Number(process.env.CLAMAV_PORT ?? 3310);
const clamavTimeoutMs = Number(process.env.CLAMAV_SCAN_TIMEOUT_MS ?? 180_000);
const scanConcurrency = Number(process.env.CLAMAV_CONCURRENCY ?? 2);

async function scanAsset(job: Job<FileScanJob>): Promise<void> {
  const asset = await prisma.fileAsset.findUnique({ where: { id: job.data.assetId } });
  if (!asset) return;
  if (job.data.previewOnly) {
    if (
      asset.status !== FileAssetStatus.READY ||
      asset.kind !== FileAssetKind.AUDIO ||
      asset.previewObjectKey
    )
      return;
    const preview = await generateAudioPreview(s3, bucket, asset);
    await prisma.fileAsset.update({ where: { id: asset.id }, data: preview });
    return;
  }
  if (asset.status !== FileAssetStatus.SCANNING) return;

  const startedAt = Date.now();
  let antivirusDurationMs: number | undefined;
  let outcome: 'clean' | 'infected' | 'error' = 'error';
  let frozenKey: string | undefined;
  try {
    const frozen = await freezeUpload(s3, bucket, asset);
    frozenKey = frozen.objectKey;
    await prisma.storageDeletionJob.create({
      data: { objectKey: frozenKey, availableAt: new Date(Date.now() + 86400000) },
    });
    const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: frozenKey }));
    if (Number(object.ContentLength) !== asset.sizeBytes)
      throw new Error('Frozen upload size mismatch.');
    if (!object.Body) throw new Error('El archivo no tiene contenido para analizar.');

    const scanStartedAt = Date.now();
    const result = await scanStream(object.Body as AsyncIterable<Uint8Array>);
    antivirusDurationMs = Date.now() - scanStartedAt;
    if (!result.clean) {
      outcome = 'infected';
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: asset.objectKey }));
      await prisma.fileAsset.update({
        where: { id: asset.id },
        data: {
          status: FileAssetStatus.INFECTED,
          scanEngine: 'clamav',
          scanResult: result.signature?.slice(0, 255) ?? 'MALWARE_FOUND',
          scanError: null,
          scannedAt: new Date(),
        },
      });
      return;
    }

    const preview =
      asset.kind === FileAssetKind.AUDIO ? await generateAudioPreview(s3, bucket, frozen) : {};
    const cleanKey = asset.objectKey.replace(/^quarantine\//, '');
    await s3.send(
      new CopyObjectCommand({
        Bucket: bucket,
        CopySource: `${bucket}/${frozenKey.split('/').map(encodeURIComponent).join('/')}`,
        Key: cleanKey,
        MetadataDirective: 'COPY',
      }),
    );
    await prisma.fileAsset.update({
      where: { id: asset.id },
      data: {
        ...preview,
        objectKey: cleanKey,
        status: FileAssetStatus.READY,
        scanEngine: 'clamav',
        scanResult: 'CLEAN',
        scanError: null,
        scannedAt: new Date(),
      },
    });
    await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: asset.objectKey }));
    await prisma.storageDeletionJob.upsert({
      where: { objectKey: asset.objectKey },
      create: {
        objectKey: asset.objectKey,
        availableAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
      },
      update: { availableAt: new Date(Date.now() + 2 * 60 * 60 * 1000) },
    });
    outcome = 'clean';
  } finally {
    try {
      if (frozenKey) {
        await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: frozenKey }));
        await prisma.storageDeletionJob.deleteMany({ where: { objectKey: frozenKey } });
      }
    } catch {
      if (frozenKey)
        await prisma.storageDeletionJob.upsert({
          where: { objectKey: frozenKey },
          create: { objectKey: frozenKey },
          update: {},
        });
    }
    console.info(
      JSON.stringify({
        event: 'file_scan_completed',
        assetId: asset.id,
        kind: asset.kind,
        sizeBytes: asset.sizeBytes,
        status: outcome,
        antivirusDurationMs,
        processingDurationMs: Date.now() - startedAt,
        queueWaitMs: Math.max(0, startedAt - job.timestamp),
        attempt: job.attemptsMade + 1,
      }),
    );
  }
}

async function scanStream(
  body: AsyncIterable<Uint8Array>,
): Promise<{ clean: boolean; signature?: string }> {
  const socket = net.createConnection({ host: clamavHost, port: clamavPort });
  socket.setTimeout(clamavTimeoutMs);

  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('error', reject);
    });

    const responsePromise = new Promise<string>((resolve, reject) => {
      let response = '';
      const onData = (chunk: Buffer) => {
        response += chunk.toString('utf8');
        if (response.includes('\0') || response.includes('\n')) {
          socket.off('data', onData);
          resolve(response);
        }
      };
      socket.on('data', onData);
      socket.once('error', reject);
      socket.once('timeout', () =>
        reject(new Error('ClamAV superó el tiempo máximo de análisis.')),
      );
    });

    await writeSocket(socket, Buffer.from('zINSTREAM\0', 'ascii'));
    for await (const chunk of body) {
      const data = Buffer.from(chunk);
      const length = Buffer.alloc(4);
      length.writeUInt32BE(data.length, 0);
      await writeSocket(socket, length);
      await writeSocket(socket, data);
    }
    await writeSocket(socket, Buffer.alloc(4));
    const response = await responsePromise;
    if (/FOUND/i.test(response)) {
      return { clean: false, signature: response.replace(/[\0\r\n]+/g, ' ').trim() };
    }
    if (!/OK/i.test(response)) throw new Error(`Respuesta inesperada de ClamAV: ${response}`);
    return { clean: true };
  } finally {
    socket.destroy();
  }
}

function writeSocket(socket: net.Socket, data: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once('error', reject);
    if (socket.write(data)) {
      socket.off('error', reject);
      resolve();
    } else {
      socket.once('drain', () => {
        socket.off('error', reject);
        resolve();
      });
    }
  });
}

async function markFailed(job: Job<FileScanJob> | undefined, error: Error): Promise<void> {
  if (!job) return;
  const asset = await prisma.fileAsset.findUnique({ where: { id: job.data.assetId } });
  if (!asset || asset.status !== FileAssetStatus.SCANNING) return;
  await prisma.fileAsset.update({
    where: { id: asset.id },
    data: {
      status: FileAssetStatus.FAILED,
      scanEngine: 'clamav',
      scanError: error.message.slice(0, 500),
      scannedAt: new Date(),
    },
  });
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} es requerido para el worker de análisis.`);
  return value;
}

const worker = new Worker<FileScanJob>(FILE_SCAN_QUEUE, scanAsset, {
  connection: redis,
  concurrency: Number.isInteger(scanConcurrency) && scanConcurrency > 0 ? scanConcurrency : 2,
});

// A short-lived heartbeat distinguishes a connected API from a running scan worker.
const heartbeat = () => {
  if (!worker.isRunning() || redis.status !== 'ready') return;
  void redis.set(FILE_SCAN_HEARTBEAT, '1', 'EX', 60).catch((error: unknown) => {
    console.error('No se pudo actualizar el estado del worker:', error);
  });
};
worker.on('ready', heartbeat);
const heartbeatTimer = setInterval(heartbeat, 15_000);

worker.on('failed', (job, error) => {
  if (job && job.attemptsMade < (job.opts.attempts ?? 1)) return;
  void markFailed(job, error).catch((failure) => {
    console.error('No se pudo marcar como fallido el análisis:', failure);
  });
});
worker.on('error', (error) => console.error('Error del worker de análisis:', error));

async function shutdown(): Promise<void> {
  clearInterval(heartbeatTimer);
  await worker.close();
  await redis.quit();
  await prisma.$disconnect();
}

process.once('SIGTERM', () => void shutdown().finally(() => process.exit(0)));
process.once('SIGINT', () => void shutdown().finally(() => process.exit(0)));
