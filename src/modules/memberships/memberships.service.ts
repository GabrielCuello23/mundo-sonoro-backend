import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { MembershipContentType, UserRole } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import {
  CreateMembershipContentDto,
  CreateMembershipPlanDto,
  UpdateMembershipContentDto,
  UpdateMembershipPlanDto,
} from './memberships.dto';

@Injectable()
export class MembershipsService {
  constructor(private readonly prisma: PrismaService) {}

  async listMinePlans(producerId: string) {
    return this.prisma.membershipPlan.findMany({
      where: { producerId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: { _count: { select: { subscriptions: true, contents: true } } },
    });
  }

  async createPlan(producerId: string, dto: CreateMembershipPlanDto) {
    await this.assertProducer(producerId);
    return this.prisma.membershipPlan.create({
      data: {
        producerId,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        priceCents: dto.priceCents,
        currency: (dto.currency ?? 'ARS').trim().toUpperCase(),
        monthlyDownloads: dto.monthlyDownloads ?? 0,
        benefits: this.normalizeBenefits(dto.benefits),
        sortOrder: dto.sortOrder ?? 0,
        active: dto.active ?? true,
      },
    });
  }

  async updatePlan(producerId: string, id: string, dto: UpdateMembershipPlanDto) {
    await this.findOwnedPlan(producerId, id);
    return this.prisma.membershipPlan.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.priceCents !== undefined ? { priceCents: dto.priceCents } : {}),
        ...(dto.currency !== undefined ? { currency: dto.currency.trim().toUpperCase() } : {}),
        ...(dto.monthlyDownloads !== undefined ? { monthlyDownloads: dto.monthlyDownloads } : {}),
        ...(dto.benefits !== undefined ? { benefits: this.normalizeBenefits(dto.benefits) } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        ...(dto.active !== undefined ? { active: dto.active } : {}),
      },
    });
  }

  async listMineContent(producerId: string) {
    return this.prisma.membershipContent.findMany({
      where: { producerId },
      orderBy: { publishedAt: 'desc' },
      include: { plan: { select: { id: true, name: true } } },
    });
  }

  async createContent(producerId: string, dto: CreateMembershipContentDto) {
    await this.assertProducer(producerId);
    await this.assertPlan(producerId, dto.planId);
    return this.prisma.membershipContent.create({
      data: {
        producerId,
        planId: dto.planId || null,
        title: dto.title.trim(),
        description: dto.description?.trim() || null,
        type: dto.type ?? MembershipContentType.POST,
        externalUrl: dto.externalUrl?.trim() || null,
        publishedAt: dto.publishedAt ?? new Date(),
      },
      include: { plan: { select: { id: true, name: true } } },
    });
  }

  async updateContent(producerId: string, id: string, dto: UpdateMembershipContentDto) {
    const content = await this.prisma.membershipContent.findFirst({ where: { id, producerId } });
    if (!content) throw new NotFoundException('Contenido de membresía no encontrado.');
    await this.assertPlan(producerId, dto.planId);
    return this.prisma.membershipContent.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.type !== undefined ? { type: dto.type } : {}),
        ...(dto.externalUrl !== undefined ? { externalUrl: dto.externalUrl?.trim() || null } : {}),
        ...(dto.planId !== undefined ? { planId: dto.planId || null } : {}),
        ...(dto.publishedAt !== undefined ? { publishedAt: dto.publishedAt } : {}),
      },
      include: { plan: { select: { id: true, name: true } } },
    });
  }

  async getPublicMemberships(handle: string) {
    const producer = await this.prisma.user.findFirst({
      where: {
        isActive: true,
        role: UserRole.PRODUCER,
        OR: [{ username: handle }, { displayName: { equals: handle, mode: 'insensitive' } }],
      },
      select: { id: true, displayName: true, username: true },
    });
    if (!producer) throw new NotFoundException('Productor no encontrado.');

    const [plans, contents] = await Promise.all([
      this.prisma.membershipPlan.findMany({
        where: { producerId: producer.id, active: true },
        orderBy: [{ sortOrder: 'asc' }, { priceCents: 'asc' }],
        select: {
          id: true,
          name: true,
          description: true,
          priceCents: true,
          currency: true,
          monthlyDownloads: true,
          benefits: true,
        },
      }),
      this.prisma.membershipContent.findMany({
        where: {
          producerId: producer.id,
          publishedAt: { lte: new Date() },
        },
        orderBy: { publishedAt: 'desc' },
        take: 12,
        select: {
          id: true,
          title: true,
          description: true,
          type: true,
          publishedAt: true,
          plan: { select: { id: true, name: true } },
        },
      }),
    ]);

    return {
      producer,
      plans: plans.map((plan) => ({ ...plan, monthlyPrice: plan.priceCents / 100 })),
      contents: contents.map((content) => ({
        ...content,
        publishedAt: content.publishedAt.toISOString(),
        requiredPlan: content.plan,
      })),
    };
  }

  private normalizeBenefits(benefits?: string[]) {
    return [...new Set((benefits ?? []).map((benefit) => benefit.trim()).filter(Boolean))].slice(
      0,
      12,
    );
  }

  private async assertProducer(producerId: string) {
    const producer = await this.prisma.user.findFirst({
      where: { id: producerId, role: UserRole.PRODUCER, isActive: true },
      select: { id: true },
    });
    if (!producer)
      throw new BadRequestException('Solo los productores activos pueden gestionar membresías.');
  }

  private async assertPlan(producerId: string, planId?: string) {
    if (!planId) return;
    await this.findOwnedPlan(producerId, planId);
  }

  private async findOwnedPlan(producerId: string, id: string) {
    const plan = await this.prisma.membershipPlan.findFirst({ where: { id, producerId } });
    if (!plan) throw new NotFoundException('Plan de membresía no encontrado.');
    return plan;
  }
}
