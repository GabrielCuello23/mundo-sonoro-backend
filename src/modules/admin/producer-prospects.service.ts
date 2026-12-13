import { Injectable } from '@nestjs/common';
import { ProducerProspectStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { ListProducerProspectsDto } from './dto/producer-prospects.dto';

@Injectable()
export class ProducerProspectsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: ListProducerProspectsDto) {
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
        take: 10,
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
    return this.prisma.producerProspect.update({
      where: { id },
      data: { status, statusChangedAt: new Date() },
      include: {
        videos: {
          orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
          take: 10,
        },
      },
    });
  }
}
