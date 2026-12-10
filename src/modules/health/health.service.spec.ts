import { ServiceUnavailableException } from '@nestjs/common';
import type Redis from 'ioredis';
import type { S3Client } from '@aws-sdk/client-s3';
import { statfs } from 'node:fs/promises';
import { ConfigService } from '@nestjs/config';
import { createServer, Server } from 'node:net';
import { HealthService } from './health.service';

jest.mock('node:fs/promises', () => ({ statfs: jest.fn() }));

describe('HealthService', () => {
  const query = jest.fn();
  const ping = jest.fn();
  const get = jest.fn();
  const send = jest.fn();

  let antivirus: Server;
  let antivirusPort: number;
  beforeAll(async () => {
    antivirus = createServer((socket) => {
      socket.on('data', () => socket.end('PONG\0'));
    });
    await new Promise<void>((done) => antivirus.listen(0, '127.0.0.1', done));
    antivirusPort = (antivirus.address() as { port: number }).port;
  });
  afterAll(async () => {
    await new Promise<void>((done) => antivirus.close(() => done()));
  });

  function service(port = antivirusPort) {
    const result = new HealthService(
      { $queryRaw: query } as never,
      new ConfigService({
        r2: { bucket: 'bucket' },
        files: { clamavHost: '127.0.0.1', clamavPort: port },
      }),
    );
    const internals = result as unknown as { redis: Redis; storage: S3Client };
    internals.redis = { ping, get } as unknown as Redis;
    internals.storage = { send } as unknown as S3Client;
    return result;
  }

  beforeEach(() => {
    jest.resetAllMocks();
    (statfs as jest.Mock).mockResolvedValue({ bavail: 50, blocks: 100, bsize: 1024 * 1024 * 1024 });
    query.mockResolvedValue([{ '?column?': 1 }]);
    ping.mockResolvedValue('PONG');
    get.mockResolvedValue('1');
    send.mockResolvedValue({});
  });

  it('reports healthy only when all dependencies respond', async () => {
    await expect(service().getStatus()).resolves.toMatchObject({
      status: 'ok',
      dependencies: {
        database: 'ok',
        redis: 'ok',
        storage: 'ok',
        fileScanWorker: 'ok',
        antivirus: 'ok',
        disk: 'ok',
      },
    });
  });

  it('fails readiness when the antivirus is unreachable even with a worker heartbeat', async () => {
    await expect(service(1).getStatus()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('fails readiness when disk space is critically low', async () => {
    (statfs as jest.Mock).mockResolvedValue({ bavail: 1, blocks: 100, bsize: 1024 * 1024 * 1024 });
    const error = await service()
      .getStatus()
      .catch((failure: ServiceUnavailableException) => failure);
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).getResponse()).toMatchObject({
      dependencies: { disk: 'unavailable' },
    });
  });

  it('returns 503 and identifies failing dependencies', async () => {
    query.mockRejectedValue(new Error('database credentials must not be exposed'));
    get.mockResolvedValue(null);
    const error = await service()
      .getStatus()
      .catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).getResponse()).toMatchObject({
      status: 'unavailable',
      dependencies: { database: 'unavailable', fileScanWorker: 'unavailable' },
    });
    expect(JSON.stringify((error as ServiceUnavailableException).getResponse())).not.toContain(
      'credentials',
    );
  });
});

// A connected worker is insufficient if clamd itself is down.
