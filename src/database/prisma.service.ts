import { measureDatabaseOperation } from '../common/observability/request-metrics';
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
    const instrumented = this.$extends({
      name: 'request-database-metrics',
      query: {
        $allOperations: ({ args, query }) => measureDatabaseOperation(() => query(args)),
      },
    });
    const models = new Set(
      Prisma.dmmf.datamodel.models.map(({ name }) => name[0].toLowerCase() + name.slice(1)),
    );
    const rawMethods = new Set([
      '$queryRaw',
      '$queryRawUnsafe',
      '$executeRaw',
      '$executeRawUnsafe',
      '$transaction',
    ]);
    // Keep Nest lifecycle methods on the service and forward delegates to the extended client.
    return new Proxy(this, {
      get(target, property, receiver) {
        if (typeof property === 'string' && (models.has(property) || rawMethods.has(property))) {
          const value = Reflect.get(instrumented, property);
          return typeof value === 'function' ? value.bind(instrumented) : value;
        }
        return Reflect.get(target, property, receiver);
      },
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
