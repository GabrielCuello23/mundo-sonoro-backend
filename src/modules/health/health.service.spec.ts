import { ServiceUnavailableException } from '@nestjs/common';
import type Redis from 'ioredis';
import type { S3Client } from '@aws-sdk/client-s3';
import { HealthService } from './health.service';

describe('HealthService', () => {
  const query = jest.fn();
  const ping = jest.fn();
  const get = jest.fn();
  const send = jest.fn();

  function service() {
    const result = new HealthService(
      { $queryRaw: query } as never,
      { getOrThrow: jest.fn(() => 'bucket') } as never,
    );
    const internals = result as unknown as { redis: Redis; storage: S3Client };
    internals.redis = { ping, get } as unknown as Redis;
    internals.storage = { send } as unknown as S3Client;
    return result;
  }

  beforeEach(() => {
    jest.resetAllMocks();
    query.mockResolvedValue([{ '?column?': 1 }]);
    ping.mockResolvedValue('PONG');
    get.mockResolvedValue('1');
    send.mockResolvedValue({});
  });

  it('reports healthy only when all dependencies respond', async () => {
    await expect(service().getStatus()).resolves.toMatchObject({
      status: 'ok',
      dependencies: { database: 'ok', redis: 'ok', storage: 'ok', fileScanWorker: 'ok' },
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
