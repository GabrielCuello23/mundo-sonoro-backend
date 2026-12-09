import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { requestMetrics } from './request-metrics';

const logger = new Logger('HttpMetrics');
let activeRequests = 0;
const windows = new Map<string, { samples: number[]; total: number; startedAt: number }>();
const round = (n: number) => Math.round(n * 100) / 100;

export function httpMetrics(request: Request, response: Response, next: NextFunction): void {
  const suppliedId = request.get('x-request-id');
  const requestId =
    suppliedId && /^[a-zA-Z0-9_-]{1,100}$/.test(suppliedId) ? suppliedId : randomUUID();
  const metrics = { requestId, dbOperationCount: 0, dbOperationMs: 0 };
  const startedAt = performance.now();
  const inFlightAtStart = ++activeRequests;
  response.setHeader('x-request-id', requestId);
  let finished = false;
  const complete = () => {
    if (finished) return;
    finished = true;
    activeRequests = Math.max(0, activeRequests - 1);
    const durationMs = round(performance.now() - startedAt);
    const route = request.route?.path
      ? `${request.baseUrl ?? ''}${request.route.path}`
      : 'unmatched';
    logger.log(
      JSON.stringify({
        event: 'http_request',
        requestId,
        method: request.method,
        route,
        statusCode: response.statusCode,
        durationMs,
        inFlightAtStart,
        dbOperationCount: metrics.dbOperationCount,
        dbOperationMs: round(metrics.dbOperationMs),
        aborted: !response.writableFinished,
      }),
    );
    // Long-lived SSE connections are not ordinary HTTP latency samples.
    if (response.getHeader('content-type')?.toString().includes('text/event-stream')) return;
    const key = `${request.method} ${route}`;
    const window = windows.get(key) ?? { samples: [], total: 0, startedAt: Date.now() };
    window.total += 1;
    // Fixed-size reservoir, bounded even for high-volume routes.
    if (window.samples.length < 500) window.samples.push(durationMs);
    else {
      const index = Math.floor(Math.random() * window.total);
      if (index < 500) window.samples[index] = durationMs;
    }
    windows.set(key, window);
    if (Date.now() - window.startedAt >= 60_000) {
      const sorted = window.samples.sort((a, b) => a - b);
      const percentile = (p: number) => sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)];
      logger.log(
        JSON.stringify({
          event: 'http_latency_window',
          method: request.method,
          route,
          requestCount: window.total,
          sampleCount: sorted.length,
          windowMs: Date.now() - window.startedAt,
          p50Ms: percentile(0.5),
          p95Ms: percentile(0.95),
        }),
      );
      windows.delete(key);
    }
  };
  response.once('finish', complete);
  response.once('close', complete);
  requestMetrics.run(metrics, next);
}
