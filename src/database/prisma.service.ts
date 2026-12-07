import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';

@Injectable()
export class PrismaService
  extends PrismaClient<Prisma.PrismaClientOptions, 'query'>
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    super({ log: [{ emit: 'event', level: 'query' }] });

    const configuredThreshold = Number(process.env.SLOW_QUERY_THRESHOLD_MS ?? 250);
    const slowQueryThresholdMs =
      Number.isFinite(configuredThreshold) && configuredThreshold > 0 ? configuredThreshold : 250;
    this.$on('query', (event) => {
      if (event.duration < slowQueryThresholdMs) return;
      const fingerprint = createHash('sha256').update(event.query).digest('hex').slice(0, 16);
      this.logger.warn(
        JSON.stringify({
          event: 'slow_database_query',
          durationMs: event.duration,
          thresholdMs: slowQueryThresholdMs,
          fingerprint,
        }),
      );
    });
  }

  async onModuleInit(): Promise<void> {
    if (process.env.NODE_ENV === 'test') {
      return;
    }

    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
