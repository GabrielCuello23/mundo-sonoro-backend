import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, type RedisClientType } from 'redis';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

@Injectable()
export class RedisRateLimitService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisRateLimitService.name);
  private readonly redisUrl?: string;
  private readonly production: boolean;
  private client?: RedisClientType;
  private connectPromise?: Promise<void>;

  constructor(private readonly config: ConfigService) {
    this.redisUrl = this.config.get<string>('redis.url');
    this.production = this.config.get<string>('app.nodeEnv') === 'production';
  }

  async consume(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
    if (!this.redisUrl) {
      return {
        allowed: !this.production,
        remaining: this.production ? 0 : limit,
        retryAfterSeconds: windowSeconds,
      };
    }

    try {
      await this.connect();
      const count = await this.client!.incr(key);
      if (count === 1) await this.client!.expire(key, windowSeconds);
      return {
        allowed: count <= limit,
        remaining: Math.max(0, limit - count),
        retryAfterSeconds: windowSeconds,
      };
    } catch (error) {
      this.logger.error(`Redis rate limit unavailable: ${String(error)}`);
      return {
        allowed: !this.production,
        remaining: this.production ? 0 : limit,
        retryAfterSeconds: windowSeconds,
      };
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client?.isOpen) await this.client.quit();
  }

  private async connect(): Promise<void> {
    if (!this.client) {
      this.client = createClient({ url: this.redisUrl });
      this.client.on('error', (error) => this.logger.error(`Redis error: ${String(error)}`));
    }
    if (this.client.isOpen) return;
    this.connectPromise ??= this.client.connect().then(() => undefined);
    try {
      await this.connectPromise;
    } catch (error) {
      this.connectPromise = undefined;
      throw error;
    }
  }
}
