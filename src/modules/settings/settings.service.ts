import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { BeatLicenseType, LicensePreset, LicensePresetItem } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import {
  CreateLicensePresetDto,
  LicensePresetItemDto,
  UpdateLicensePresetDto,
} from './dto/license-preset.dto';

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
  constructor(private readonly prisma: PrismaService) {}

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
        items: { create: this.itemsData(dto.items) },
      },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    return this.toView(preset);
  }

  async update(ownerId: string, id: string, dto: UpdateLicensePresetDto) {
    const existing = await this.prisma.licensePreset.findFirst({ where: { id, ownerId } });
    if (!existing) throw new NotFoundException('Preset no encontrado.');
    if (dto.items) this.validateItems(dto.items);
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
          ...(dto.items ? { items: { create: this.itemsData(dto.items) } } : {}),
        },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });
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
  }

  private validateItems(items: LicensePresetItemDto[]) {
    const types = items.map((item) => item.type);
    if (new Set(types).size !== types.length)
      throw new BadRequestException('No podés repetir el tipo de licencia dentro de un preset.');
  }

  private itemsData(items: LicensePresetItemDto[]) {
    return items.map((item, index) => ({ ...item, sortOrder: item.sortOrder ?? index }));
  }

  private toView(preset: PresetWithItems) {
    return {
      id: preset.id,
      name: preset.name,
      description: preset.description,
      isDefault: preset.isDefault,
      createdAt: preset.createdAt.toISOString(),
      updatedAt: preset.updatedAt.toISOString(),
      items: preset.items,
    };
  }
}
