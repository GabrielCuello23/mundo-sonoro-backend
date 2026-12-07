import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ProducerProspectStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { ListProducerProspectsDto } from './dto/producer-prospects.dto';

const NO_RESPONSE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
const CHECK_INTERVAL_MS = 60 * 60 * 1000;

@Injectable()
export class ProducerProspectsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ProducerProspectsService.name);
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    void this.expireStaleNegotiations();
    this.timer = setInterval(() => void this.expireStaleNegotiations(), CHECK_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async list(query: ListProducerProspectsDto) {
    await this.expireStaleNegotiations();
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    const status = query.status ?? query.type;
    const where: Prisma.ProducerProspectWhereInput = {
      ...(status ? { status } : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' } },
              { youtubeHandle: { contains: query.q, mode: 'insensitive' } },
              { youtubeChannelUrl: { contains: query.q, mode: 'insensitive' } },
              { emails: { has: query.q } },
            ],
          }
        : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.producerProspect.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { name: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { videos: { orderBy: { createdAt: 'desc' } } },
      }),
      this.prisma.producerProspect.count({ where }),
    ]);

    return {
      items,
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  async updateStatus(id: string, status: ProducerProspectStatus) {
    await this.expireStaleNegotiations();
    return this.prisma.producerProspect.update({
      where: { id },
      data: { status, statusChangedAt: new Date() },
      include: { videos: { orderBy: { createdAt: 'desc' } } },
    });
  }

  private async expireStaleNegotiations(): Promise<void> {
    const cutoff = new Date(Date.now() - NO_RESPONSE_AFTER_MS);
    try {
      await this.prisma.producerProspect.updateMany({
        where: {
          status: ProducerProspectStatus.IN_NEGOTIATION,
          statusChangedAt: { lte: cutoff },
        },
        data: { status: ProducerProspectStatus.NO_RESPONSE, statusChangedAt: new Date() },
      });
    } catch (error) {
      this.logger.warn(`No se pudieron actualizar prospectos sin respuesta: ${String(error)}`);
    }
  }
}
