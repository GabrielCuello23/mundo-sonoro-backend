import { AsyncLocalStorage } from 'node:async_hooks';

export type RequestMetrics = { requestId: string; dbOperationCount: number; dbOperationMs: number };
export const requestMetrics = new AsyncLocalStorage<RequestMetrics>();

/** ORM operation time includes pool waits and relation loading; parallel durations may overlap. */
export async function measureDatabaseOperation<T>(operation: () => Promise<T>): Promise<T> {
  const metrics = requestMetrics.getStore();
  const start = performance.now();
  if (metrics) metrics.dbOperationCount += 1;
  try {
    return await operation();
  } finally {
    if (metrics) metrics.dbOperationMs += performance.now() - start;
  }
}
