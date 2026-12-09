import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

/** Shared cache with request coalescing. Redis failures fall back to the source of truth. */
@Injectable()
export class ResponseCacheService implements OnModuleDestroy {
  private readonly logger = new Logger(ResponseCacheService.name);
  private client?: Redis;
  private unavailableUntil = 0;
  private readonly pending = new Map<string, Promise<unknown>>();
  constructor(private readonly config: ConfigService) {}

  remember<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
    const pending = this.pending.get(key);
    if (pending) return pending as Promise<T>;
    const result = this.readOrLoad(key, ttlSeconds, load).finally(() => this.pending.delete(key));
    this.pending.set(key, result);
    return result;
  }

  private async readOrLoad<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
    const redis = this.getClient();
    if (redis) {
      try {
        const cached = await redis.get(key);
        if (cached !== null) return JSON.parse(cached) as T;
      } catch {
        this.unavailableUntil = Date.now() + 5000;
        this.logger.warn('Response cache unavailable; querying database');
      }
    }
    const value = await load();
    if (redis) {
      try {
        await redis.set(key, JSON.stringify(value), 'EX', ttl);
      } catch {
        /* A cache outage must not fail the request. */
      }
    }
    return value;
  }

  private getClient(): Redis | undefined {
    const url = this.config.get<string>('redis.url');
    if (Date.now() < this.unavailableUntil) return undefined;
    if (!url || process.env.NODE_ENV === 'test') return undefined;
    if (!this.client) {
      this.client = new Redis(url, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        connectTimeout: 1000,
        commandTimeout: 250,
        enableOfflineQueue: false,
      });
      this.client.on('error', () => undefined);
      void this.client.connect().catch(() => undefined);
    }
    return this.client.status === 'ready' ? this.client : undefined;
  }

  onModuleDestroy() {
    this.client?.disconnect();
  }
}
