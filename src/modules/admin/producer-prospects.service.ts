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
    const contact = query.contact ?? 'ANY';
    const where: Prisma.ProducerProspectWhereInput = {
      ...(status ? { status } : {}),
      ...(contact === 'EMAIL' || contact === 'BOTH' ? { emails: { isEmpty: false } } : {}),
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
    if (contact === 'SOCIALS' || contact === 'BOTH') {
      const candidates = await this.prisma.producerProspect.findMany({
        where,
        select: { id: true, socialLinks: true, youtubeChannelUrl: true, youtubeHandle: true },
      });
      where.id = {
        in: candidates
          .filter(({ socialLinks, youtubeChannelUrl, youtubeHandle }) =>
            this.hasSocialLinks(socialLinks, youtubeChannelUrl, youtubeHandle),
          )
          .map(({ id }) => id),
      };
    }
    const cutoff = query.periodDays
      ? new Date(Date.now() - query.periodDays * 24 * 60 * 60 * 1000)
      : undefined;
    const videoFilter = cutoff ? { publishedAt: { gte: cutoff } } : undefined;
    const include = {
      videos: {
        ...(videoFilter ? { where: videoFilter } : {}),
        orderBy: [{ publishedAt: 'desc' as const }, { createdAt: 'desc' as const }],
      },
    };
    const skip = (page - 1) * pageSize;
    let items;
    let total;
    if (query.sortBy === 'MOST_PUBLISHED') {
      const [groups, allProspectsTotal] = await this.prisma.$transaction([
        this.prisma.producerProspectVideo.groupBy({
          by: ['prospectId'],
          where: {
            ...(videoFilter ? { publishedAt: videoFilter.publishedAt } : {}),
            prospect: { is: where },
          },
          _count: { prospectId: true },
          orderBy: [{ _count: { prospectId: 'desc' } }, { prospectId: 'asc' }],
        }),
        this.prisma.producerProspect.count({ where }),
      ]);
      total = cutoff ? groups.length : allProspectsTotal;
      const groupIds = groups.slice(skip, skip + pageSize).map(({ prospectId }) => prospectId);
      const zeroSkip = Math.max(0, skip - groups.length);
      const zeroTake = cutoff ? 0 : Math.max(0, skip + pageSize - groups.length);
      const [groupItems, zeroItems] = await Promise.all([
        groupIds.length
          ? this.prisma.producerProspect.findMany({ where: { id: { in: groupIds } }, include })
          : Promise.resolve([]),
        zeroTake
          ? this.prisma.producerProspect.findMany({
              where: { ...where, videos: { none: {} } },
              orderBy: [
                { latestBeatPublishedAt: { sort: 'desc', nulls: 'last' } },
                { createdAt: 'desc' },
              ],
              skip: zeroSkip,
              take: zeroTake,
              include,
            })
          : Promise.resolve([]),
      ]);
      const order = new Map(groupIds.map((id, index) => [id, index]));
      groupItems.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
      items = [...groupItems, ...zeroItems];
    } else {
      const recentWhere: Prisma.ProducerProspectWhereInput = {
        ...where,
        ...(videoFilter ? { videos: { some: videoFilter } } : {}),
      };
      [items, total] = await this.prisma.$transaction([
        this.prisma.producerProspect.findMany({
          where: recentWhere,
          orderBy: [
            { latestBeatPublishedAt: { sort: 'desc', nulls: 'last' } },
            { createdAt: 'desc' },
          ],
          skip,
          take: pageSize,
          include,
        }),
        this.prisma.producerProspect.count({ where: recentWhere }),
      ]);
    }

    return {
      items,
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  private hasSocialLinks(
    value: Prisma.JsonValue | null,
    youtubeChannelUrl?: string | null,
    youtubeHandle?: string | null,
  ): boolean {
    if (youtubeChannelUrl || youtubeHandle) return true;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    return Object.values(value).some((entry) =>
      typeof entry === 'string' ? Boolean(entry.trim()) : Boolean(entry),
    );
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
