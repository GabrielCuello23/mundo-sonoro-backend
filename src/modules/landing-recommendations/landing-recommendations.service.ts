import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { SaveLandingRecommendationDto } from './landing-recommendations.dto';

@Injectable()
export class LandingRecommendationsService {
  constructor(private readonly prisma: PrismaService) {}

  async listPublic() {
    const settings = await this.prisma.landingRecommendationSettings.findUnique({
      where: { id: 'global' },
    });
    const displayCount = settings?.displayCount ?? 4;
    const items = await this.prisma.landingRecommendation.findMany({
      where: { enabled: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
      take: displayCount,
    });
    return { displayCount, items };
  }

  async listAdmin() {
    const [settings, items] = await Promise.all([
      this.prisma.landingRecommendationSettings.findUnique({ where: { id: 'global' } }),
      this.prisma.landingRecommendation.findMany({
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
      }),
    ]);
    return { displayCount: settings?.displayCount ?? 4, items };
  }

  async updateSettings(displayCount: number) {
    return this.prisma.landingRecommendationSettings.upsert({
      where: { id: 'global' },
      create: { id: 'global', displayCount },
      update: { displayCount },
    });
  }

  async create(dto: SaveLandingRecommendationDto) {
    const last = await this.prisma.landingRecommendation.aggregate({ _max: { sortOrder: true } });
    return this.prisma.landingRecommendation.create({
      data: { ...dto, sortOrder: (last._max.sortOrder ?? -1) + 1 },
    });
  }

  async update(id: string, dto: Partial<SaveLandingRecommendationDto>) {
    const exists = await this.prisma.landingRecommendation.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!exists) throw new NotFoundException('Recomendación no encontrada');
    return this.prisma.landingRecommendation.update({ where: { id }, data: dto });
  }

  async remove(id: string) {
    const exists = await this.prisma.landingRecommendation.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!exists) throw new NotFoundException('Recomendación no encontrada');
    await this.prisma.landingRecommendation.delete({ where: { id } });
    return { success: true };
  }

  async reorder(ids: string[]) {
    const existing = await this.prisma.landingRecommendation.findMany({ select: { id: true } });
    const existingIds = new Set(existing.map((item) => item.id));
    const validIds = ids.filter((id) => existingIds.has(id));
    const included = new Set(validIds);
    const remaining = existing.map((item) => item.id).filter((id) => !included.has(id));
    await this.prisma.$transaction(
      [...validIds, ...remaining].map((id, sortOrder) =>
        this.prisma.landingRecommendation.update({ where: { id }, data: { sortOrder } }),
      ),
    );
    return this.listAdmin();
  }
}
