import { Injectable, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import Redis from 'ioredis';
import { createConnection } from 'node:net';
import { statfs } from 'node:fs/promises';
import { PrismaService } from '../../database/prisma.service';

export const FILE_SCAN_HEARTBEAT = 'mundo-sonoro:file-scan:heartbeat';

@Injectable()
export class HealthService implements OnModuleDestroy {
  private redis?: Redis;
  private storage?: S3Client;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  getLiveness() {
    return { status: 'ok', service: 'mundo-sonoro-api', timestamp: new Date().toISOString() };
  }

  async getStatus() {
    const checks = await Promise.all([
      this.check(async () => {
        await this.prisma.$queryRaw`SELECT 1`;
      }),
      this.check(async () => {
        if ((await this.getRedis().ping()) !== 'PONG') throw new Error();
      }),
      this.check(async () => {
        const bucket = this.config.getOrThrow<string>('r2.bucket');
        await this.getStorage().send(new HeadBucketCommand({ Bucket: bucket }), {
          abortSignal: AbortSignal.timeout(4000),
        });
      }),
      this.check(async () => {
        if (!(await this.getRedis().get(FILE_SCAN_HEARTBEAT))) throw new Error();
      }),
      this.check(() => this.checkAntivirus()),
      this.check(async () => {
        const disk = await statfs('/');
        if (disk.bavail * disk.bsize < 512 * 1024 * 1024 || disk.bavail / disk.blocks < 0.05)
          throw new Error('Low disk space');
      }),
    ]);
    const dependencies = {
      database: checks[0],
      redis: checks[1],
      storage: checks[2],
      fileScanWorker: checks[3],
      antivirus: checks[4],
      disk: checks[5],
    };
    const result = {
      status: checks.every((check) => check === 'ok') ? 'ok' : 'unavailable',
      service: 'mundo-sonoro-api',
      timestamp: new Date().toISOString(),
      dependencies,
    };
    if (result.status !== 'ok') throw new ServiceUnavailableException(result);
    return result;
  }

  async onModuleDestroy() {
    this.redis?.disconnect();
    this.storage?.destroy();
  }

  private checkAntivirus(): Promise<void> {
    return new Promise((resolve, reject) => {
      const socket = createConnection({
        host: this.config.get<string>('files.clamavHost') ?? 'clamav',
        port: this.config.get<number>('files.clamavPort') ?? 3310,
      });
      let response = '';
      const fail = (error: Error) => {
        socket.destroy();
        reject(error);
      };
      socket.setTimeout(3000, () => fail(new Error('Antivirus timeout')));
      socket.once('error', fail);
      socket.once('connect', () => socket.write('zPING\0'));
      socket.on('data', (chunk: Buffer) => {
        response += chunk.toString();
        if (response.includes('PONG')) {
          socket.destroy();
          resolve();
        } else if (response.includes('\0') || response.length > 100)
          fail(new Error('Invalid antivirus response'));
      });
      socket.once('end', () => {
        if (!response.includes('PONG')) fail(new Error('Antivirus disconnected'));
      });
    });
  }

  private async check(action: () => Promise<void>): Promise<'ok' | 'unavailable'> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        action(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), 5000);
        }),
      ]);
      return 'ok';
    } catch {
      return 'unavailable';
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private getRedis(): Redis {
    if (!this.redis) {
      this.redis = new Redis(this.config.getOrThrow<string>('redis.url'), {
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        connectTimeout: 4000,
        lazyConnect: true,
      });
      this.redis.on('error', () => {
        /* Health checks report availability without leaking connection details. */
      });
    }
    return this.redis;
  }

  private getStorage(): S3Client {
    if (!this.storage)
      this.storage = new S3Client({
        region: 'auto',
        endpoint: this.config.getOrThrow<string>('r2.endpoint'),
        forcePathStyle: true,
        credentials: {
          accessKeyId: this.config.getOrThrow<string>('r2.accessKeyId'),
          secretAccessKey: this.config.getOrThrow<string>('r2.secretAccessKey'),
        },
      });
    return this.storage;
  }
}
