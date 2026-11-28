import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  BeatLicenseType,
  LicensePreset,
  LicensePresetItem,
  Prisma,
  UserRole,
} from '@prisma/client';
import { ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import {
  CreateLicensePresetDto,
  LicensePresetItemDto,
  UpdateLicensePresetDto,
} from './dto/license-preset.dto';
import { UpdateProducerLandingDto } from './dto/update-producer-landing.dto';

type PresetWithItems = LicensePreset & { items: LicensePresetItem[] };

const DEFAULT_ITEMS: LicensePresetItemDto[] = [
  {
    type: BeatLicenseType.BASIC,
    name: 'MP3 Lease',
    priceCents: 2999,
    deliveryFormat: 'MP3',
    maxStreams: 2500,
    maxDownloads: 500,
    maxVideos: 1,
    commercialUse: true,
    exclusive: false,
    enabled: true,
    sortOrder: 0,
  },
  {
    type: BeatLicenseType.PREMIUM,
    name: 'WAV Lease',
    priceCents: 5999,
    deliveryFormat: 'WAV + MP3',
    maxStreams: 10000,
    maxDownloads: 2000,
    maxVideos: 2,
    commercialUse: true,
    exclusive: false,
    enabled: true,
    sortOrder: 1,
  },
  {
    type: BeatLicenseType.UNLIMITED,
    name: 'Unlimited',
    priceCents: 9999,
    deliveryFormat: 'WAV + MP3',
    maxStreams: null,
    maxDownloads: null,
    maxVideos: null,
    commercialUse: true,
    exclusive: false,
    enabled: true,
    sortOrder: 2,
  },
  {
    type: BeatLicenseType.EXCLUSIVE,
    name: 'Exclusiva',
    priceCents: 29999,
    deliveryFormat: 'WAV + MP3',
    maxStreams: null,
    maxDownloads: null,
    maxVideos: null,
    commercialUse: true,
    exclusive: true,
    enabled: false,
    sortOrder: 3,
  },
];

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionsService,
  ) {}

  async getProducerLanding(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });
    if (!user || user.role !== UserRole.PRODUCER)
      throw new ForbiddenException('Solo los productores pueden configurar una landing.');
    const subscription = await this.subscriptions.getStatus(userId);
    const landing = await this.prisma.producerLanding.findUnique({ where: { userId } });
    return {
      canCustomize: subscription.canUseProStorefront,
      plan: subscription.plan,
      subscriptionPlan: subscription.subscriptionPlan,
      public: landing ?? this.defaultLanding(),
    };
  }

  async updateProducerLanding(userId: string, dto: UpdateProducerLandingDto) {
    const subscription = await this.subscriptions.getStatus(userId);
    if (!subscription.canUseProStorefront)
      throw new ForbiddenException('La landing propia requiere el Plan Pro activo.');
    const landing = await this.prisma.producerLanding.upsert({
      where: { userId },
      create: { userId, ...this.landingData(dto) },
      update: this.landingData(dto),
    });
    return {
      canCustomize: true,
      plan: subscription.plan,
      subscriptionPlan: subscription.subscriptionPlan,
      public: landing,
    };
  }

  private defaultLanding() {
    return {
      enabled: true,
      heroTitle: null,
      heroSubtitle: null,
      logoUrl: null,
      coverUrl: null,
      primaryColor: '#d8fa6d',
      secondaryColor: '#ff846c',
      seoTitle: null,
      seoDescription: null,
      document: null,
    };
  }

  private landingData(dto: UpdateProducerLandingDto) {
    return {
      ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
      ...(dto.heroTitle !== undefined ? { heroTitle: dto.heroTitle?.trim() || null } : {}),
      ...(dto.heroSubtitle !== undefined ? { heroSubtitle: dto.heroSubtitle?.trim() || null } : {}),
      ...(dto.logoUrl !== undefined ? { logoUrl: dto.logoUrl?.trim() || null } : {}),
      ...(dto.coverUrl !== undefined ? { coverUrl: dto.coverUrl?.trim() || null } : {}),
      ...(dto.primaryColor ? { primaryColor: dto.primaryColor.toLowerCase() } : {}),
      ...(dto.secondaryColor ? { secondaryColor: dto.secondaryColor.toLowerCase() } : {}),
      ...(dto.seoTitle !== undefined ? { seoTitle: dto.seoTitle?.trim() || null } : {}),
      ...(dto.seoDescription !== undefined
        ? { seoDescription: dto.seoDescription?.trim() || null }
        : {}),
      ...(dto.document !== undefined
        ? { document: dto.document as unknown as Prisma.InputJsonValue }
        : {}),
    };
  }

  async listPresets(ownerId: string) {
    let presets = await this.prisma.licensePreset.findMany({
      where: { ownerId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    if (presets.length === 0) {
      await this.create(ownerId, {
        name: 'Estándar',
        description: 'Preset inicial para empezar a publicar beats.',
        isDefault: true,
        items: DEFAULT_ITEMS,
      });
      presets = await this.prisma.licensePreset.findMany({
        where: { ownerId },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });
    }
    return presets.map((preset) => this.toView(preset));
  }

  async create(ownerId: string, dto: CreateLicensePresetDto) {
    this.validateItems(dto.items);
    if (dto.isDefault)
      await this.prisma.licensePreset.updateMany({
        where: { ownerId },
        data: { isDefault: false },
      });
    const preset = await this.prisma.licensePreset.create({
      data: {
        ownerId,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        isDefault: dto.isDefault ?? false,
        contractVersion: dto.contractVersion?.trim() || '1.0',
        items: { create: this.itemsData(dto.items) },
      },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    await this.recordAudit(ownerId, 'LICENSE_PRESET_CREATED', preset.id, {
      name: preset.name,
      version: preset.version,
      contractVersion: preset.contractVersion,
    });
    return this.toView(preset);
  }

  async update(ownerId: string, id: string, dto: UpdateLicensePresetDto) {
    const existing = await this.prisma.licensePreset.findFirst({
      where: { id, ownerId },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!existing) throw new NotFoundException('Preset no encontrado.');
    if (dto.items) this.validateItems(dto.items);
    const changed = Boolean(
      dto.name !== undefined ||
      dto.description !== undefined ||
      dto.contractVersion !== undefined ||
      dto.items,
    );
    if (dto.isDefault)
      await this.prisma.licensePreset.updateMany({
        where: { ownerId, id: { not: id } },
        data: { isDefault: false },
      });
    const preset = await this.prisma.$transaction(async (transaction) => {
      if (dto.items) await transaction.licensePresetItem.deleteMany({ where: { presetId: id } });
      return transaction.licensePreset.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          description: dto.description?.trim() || undefined,
          isDefault: dto.isDefault,
          ...(changed ? { version: { increment: 1 } } : {}),
          ...(dto.contractVersion !== undefined
            ? { contractVersion: dto.contractVersion.trim() || '1.0' }
            : {}),
          ...(dto.items ? { items: { create: this.itemsData(dto.items) } } : {}),
        },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });
    });
    await this.recordAudit(ownerId, 'LICENSE_PRESET_UPDATED', preset.id, {
      name: preset.name,
      version: preset.version,
      contractVersion: preset.contractVersion,
      itemCount: preset.items.length,
    });
    return this.toView(preset);
  }

  async remove(ownerId: string, id: string) {
    const existing = await this.prisma.licensePreset.findFirst({
      where: { id, ownerId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Preset no encontrado.');
    await this.prisma.licensePreset.delete({ where: { id } });
    await this.recordAudit(ownerId, 'LICENSE_PRESET_DELETED', id, {});
  }

  async listLicenseAudit(ownerId: string) {
    const entries = await this.prisma.auditLog.findMany({
      where: { userId: ownerId, entityType: { in: ['LICENSE_PRESET', 'BEAT_LICENSE'] } },
      orderBy: { createdAt: 'desc' },
      take: 80,
    });
    return entries.map((entry) => ({
      id: entry.id,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      metadata: entry.metadata,
      createdAt: entry.createdAt.toISOString(),
    }));
  }

  private validateItems(items: LicensePresetItemDto[]) {
    const types = items.map((item) => item.type);
    if (new Set(types).size !== types.length)
      throw new BadRequestException('No podés repetir el tipo de licencia dentro de un preset.');
  }

  private itemsData(items: LicensePresetItemDto[]) {
    return items.map((item, index) => ({
      ...item,
      contractVersion: item.contractVersion?.trim() || '1.0',
      sortOrder: item.sortOrder ?? index,
    }));
  }

  private toView(preset: PresetWithItems) {
    return {
      id: preset.id,
      name: preset.name,
      description: preset.description,
      isDefault: preset.isDefault,
      version: preset.version,
      contractVersion: preset.contractVersion,
      createdAt: preset.createdAt.toISOString(),
      updatedAt: preset.updatedAt.toISOString(),
      items: preset.items,
    };
  }

  private recordAudit(userId: string, action: string, entityId: string, metadata: object) {
    return this.prisma.auditLog.create({
      data: { userId, action, entityType: 'LICENSE_PRESET', entityId, metadata },
    });
  }
}
