import { Logger } from '@nestjs/common';
import express from 'express';
import request from 'supertest';
import { httpMetrics } from './http-metrics.middleware';
import { measureDatabaseOperation, requestMetrics } from './request-metrics';

describe('request measurements', () => {
  it('includes rejected requests and asynchronous guard work, without logging secrets', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    try {
      const app = express();
      app.use(httpMetrics);
      app.use(async (_req, res) => {
        await measureDatabaseOperation(async () => {
          await new Promise((resolve) => setTimeout(resolve, 15));
        });
        res.status(401).end();
      });
      await request(app).get('/private?token=secret').expect(401);
      const entry = log.mock.calls
        .map(([value]) => JSON.parse(String(value)))
        .find((value) => value.event === 'http_request');
      expect(entry).toMatchObject({
        statusCode: 401,
        route: 'unmatched',
        dbOperationCount: 1,
        aborted: false,
      });
      expect(entry.durationMs).toBeGreaterThanOrEqual(10);
      expect(entry.dbOperationMs).toBeGreaterThanOrEqual(10);
      expect(JSON.stringify(entry)).not.toContain('secret');
    } finally {
      log.mockRestore();
    }
  });
  it('keeps database counts separate for concurrent requests', async () => {
    const a = { requestId: 'a', dbOperationCount: 0, dbOperationMs: 0 };
    const b = { requestId: 'b', dbOperationCount: 0, dbOperationMs: 0 };
    await Promise.all([
      requestMetrics.run(a, () => measureDatabaseOperation(async () => 'a')),
      requestMetrics.run(b, async () => {
        await measureDatabaseOperation(async () => 'b');
        await measureDatabaseOperation(async () => 'b');
      }),
    ]);
    expect(a.dbOperationCount).toBe(1);
    expect(b.dbOperationCount).toBe(2);
  });
});
