/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { FileAssetStatus, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import { FilesService } from '../files/files.service';
import { CreatePlaylistDto } from './dto/create-playlist.dto';
import { UpdatePlaylistDto } from './dto/update-playlist.dto';
import { AddPlaylistItemDto } from './dto/add-playlist-item.dto';
import { ReorderPlaylistDto } from './dto/reorder-playlist.dto';

const beatInclude = {
  owner: { select: { username: true, displayName: true, avatarAsset: true } },
  licenses: { where: { enabled: true }, orderBy: { sortOrder: 'asc' as const } },
  audioAsset: true,
  coverAsset: true,
  _count: { select: { likes: true } },
} satisfies Prisma.BeatInclude;

@Injectable()
export class PlaylistsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
  ) {}

  async listMine(ownerId: string) {
    const playlists = await this.prisma.playlist.findMany({
      where: { ownerId },
      orderBy: { updatedAt: 'desc' },
      include: {
        items: { orderBy: { sortOrder: 'asc' }, include: { beat: { include: beatInclude } } },
      },
    });
    return Promise.all(playlists.map((playlist) => this.toPlaylistView(playlist)));
  }

  async create(ownerId: string, dto: CreatePlaylistDto) {
    const name = dto.name.trim();
    const playlist = await this.prisma.playlist.create({
      data: {
        ownerId,
        name,
        description: dto.description?.trim() || null,
        isPublic: dto.isPublic ?? false,
        slug: `${this.slugify(name)}-${randomBytes(4).toString('hex')}`,
      },
      include: { items: { include: { beat: { include: beatInclude } } } },
    });
    return this.toPlaylistView(playlist);
  }

  async update(ownerId: string, id: string, dto: UpdatePlaylistDto) {
    await this.assertOwner(ownerId, id);
    const playlist = await this.prisma.playlist.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.isPublic !== undefined ? { isPublic: dto.isPublic } : {}),
      },
      include: {
        items: { orderBy: { sortOrder: 'asc' }, include: { beat: { include: beatInclude } } },
      },
    });
    return this.toPlaylistView(playlist);
  }

  async remove(ownerId: string, id: string) {
    await this.assertOwner(ownerId, id);
    await this.prisma.playlist.delete({ where: { id } });
    return { ok: true };
  }

  async addItem(ownerId: string, playlistId: string, dto: AddPlaylistItemDto) {
    await this.assertOwner(ownerId, playlistId);
    const beat = await this.prisma.beat.findFirst({
      where: {
        id: dto.beatId,
        status: 'PUBLISHED',
        OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }],
        owner: { isActive: true, role: 'PRODUCER' },
      },
      select: { id: true },
    });
    if (!beat) throw new NotFoundException('Beat no encontrado.');
    const last = await this.prisma.playlistItem.findFirst({
      where: { playlistId },
      orderBy: { sortOrder: 'desc' },
      select: { sortOrder: true },
    });
    await this.prisma.playlistItem.upsert({
      where: { playlistId_beatId: { playlistId, beatId: dto.beatId } },
      update: {},
      create: { playlistId, beatId: dto.beatId, sortOrder: (last?.sortOrder ?? -1) + 1 },
    });
    return this.getMine(ownerId, playlistId);
  }

  async removeItem(ownerId: string, playlistId: string, beatId: string) {
    await this.assertOwner(ownerId, playlistId);
    await this.prisma.playlistItem.deleteMany({ where: { playlistId, beatId } });
    return this.getMine(ownerId, playlistId);
  }

  async reorder(ownerId: string, playlistId: string, dto: ReorderPlaylistDto) {
    await this.assertOwner(ownerId, playlistId);
    const current = await this.prisma.playlistItem.findMany({
      where: { playlistId },
      select: { beatId: true },
    });
    const currentIds = new Set(current.map((item) => item.beatId));
    if (currentIds.size !== dto.beatIds.length || dto.beatIds.some((id) => !currentIds.has(id))) {
      throw new BadRequestException('La playlist debe contener exactamente los beats actuales.');
    }
    await this.prisma.$transaction(
      dto.beatIds.map((beatId, index) =>
        this.prisma.playlistItem.update({
          where: { playlistId_beatId: { playlistId, beatId } },
          data: { sortOrder: index },
        }),
      ),
    );
    return this.getMine(ownerId, playlistId);
  }

  async getMine(ownerId: string, id: string) {
    const playlist = await this.prisma.playlist.findFirst({
      where: { id, ownerId },
      include: {
        items: { orderBy: { sortOrder: 'asc' }, include: { beat: { include: beatInclude } } },
      },
    });
    if (!playlist) throw new NotFoundException('Playlist no encontrada.');
    return this.toPlaylistView(playlist);
  }

  async recommendations(
    ownerId: string,
    genre?: string,
    sort: 'popular' | 'recent' = 'popular',
    surprise = false,
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: ownerId },
      select: { musicPreferences: true, surpriseMe: true },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado.');
    const preferences = surprise || user.surpriseMe ? [] : user.musicPreferences;
    const conditions: Prisma.BeatWhereInput[] = [
      { status: 'PUBLISHED' },
      { OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }] },
      { owner: { isActive: true, role: 'PRODUCER' } },
    ];
    if (genre && genre !== 'Todos')
      conditions.push({ genre: { contains: genre, mode: 'insensitive' } });
    if (preferences.length > 0) {
      conditions.push({
        OR: preferences.flatMap((preference) => [
          { genre: { contains: preference, mode: 'insensitive' as const } },
          { mood: { contains: preference, mode: 'insensitive' as const } },
          { tags: { has: preference.toLowerCase() } },
        ]),
      });
    }
    const beats = await this.prisma.beat.findMany({
      where: { AND: conditions },
      take: surprise || user.surpriseMe ? 60 : 30,
      orderBy: sort === 'recent' ? { createdAt: 'desc' } : { likes: { _count: 'desc' } },
      include: beatInclude,
    });
    const selected =
      surprise || user.surpriseMe ? [...beats].sort(() => Math.random() - 0.5).slice(0, 30) : beats;
    return {
      preferences: user.musicPreferences,
      surpriseMe: user.surpriseMe,
      currency: 'ARS',
      items: await Promise.all(selected.map((beat) => this.toBeatView(beat))),
    };
  }

  async getPublic(slug: string) {
    const playlist = await this.prisma.playlist.findFirst({
      where: { slug, isPublic: true, owner: { isActive: true } },
      include: {
        owner: { select: { username: true, displayName: true } },
        items: {
          orderBy: { sortOrder: 'asc' },
          where: {
            beat: {
              status: 'PUBLISHED',
              owner: { isActive: true, role: 'PRODUCER' },
              OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }],
            },
          },
          include: { beat: { include: beatInclude } },
        },
      },
    });
    if (!playlist) throw new NotFoundException('Playlist no encontrada.');
    return {
      id: playlist.id,
      name: playlist.name,
      description: playlist.description,
      slug: playlist.slug,
      owner: playlist.owner,
      items: await Promise.all(
        playlist.items.map(async (item) => ({
          id: item.id,
          sortOrder: item.sortOrder,
          beat: await this.toBeatView(item.beat),
        })),
      ),
    };
  }

  async listPublicByOwner(handle: string) {
    const normalizedHandle = decodeURIComponent(handle).trim().toLowerCase();
    const playlists = await this.prisma.playlist.findMany({
      where: {
        isPublic: true,
        owner: { isActive: true, role: 'PRODUCER', username: normalizedHandle },
      },
      orderBy: { updatedAt: 'desc' },
      select: {
        name: true,
        description: true,
        slug: true,
        items: {
          where: {
            beat: {
              status: 'PUBLISHED',
              owner: { isActive: true, role: 'PRODUCER' },
              OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }],
            },
          },
          select: { id: true },
        },
      },
    });
    return playlists.map(({ items, ...playlist }) => ({ ...playlist, itemCount: items.length }));
  }

  async copyPublic(ownerId: string, slug: string, name?: string) {
    const source = await this.prisma.playlist.findFirst({
      where: { slug, isPublic: true, owner: { isActive: true } },
      include: {
        items: {
          where: {
            beat: {
              status: 'PUBLISHED',
              owner: { isActive: true, role: 'PRODUCER' },
              OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }],
            },
          },
          orderBy: { sortOrder: 'asc' },
          select: { beatId: true, sortOrder: true },
        },
      },
    });
    if (!source) throw new NotFoundException('Playlist no encontrada.');

    const copyName = name?.trim() || `${source.name} (copia)`;
    const playlist = await this.prisma.playlist.create({
      data: {
        ownerId,
        name: copyName.slice(0, 120),
        description: source.description,
        isPublic: false,
        slug: `${this.slugify(copyName)}-${randomBytes(4).toString('hex')}`,
        items: {
          create: source.items.map((item) => ({ beatId: item.beatId, sortOrder: item.sortOrder })),
        },
      },
      include: {
        items: { orderBy: { sortOrder: 'asc' }, include: { beat: { include: beatInclude } } },
      },
    });
    return this.toPlaylistView(playlist);
  }

  async listPublicIndex() {
    const playlists = await this.prisma.playlist.findMany({
      where: { isPublic: true, owner: { isActive: true } },
      select: { slug: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
    });
    return playlists.map((playlist) => ({
      slug: playlist.slug,
      updatedAt: playlist.updatedAt.toISOString(),
    }));
  }

  private async assertOwner(ownerId: string, id: string) {
    const playlist = await this.prisma.playlist.findFirst({
      where: { id, ownerId },
      select: { id: true },
    });
    if (!playlist) throw new NotFoundException('Playlist no encontrada.');
  }

  private async toPlaylistView(playlist: any) {
    return {
      id: playlist.id,
      name: playlist.name,
      description: playlist.description,
      slug: playlist.slug,
      isPublic: playlist.isPublic,
      createdAt: playlist.createdAt,
      updatedAt: playlist.updatedAt,
      items: await Promise.all(
        (playlist.items ?? []).map(async (item: any) => ({
          id: item.id,
          sortOrder: item.sortOrder,
          beat: await this.toBeatView(item.beat),
        })),
      ),
    };
  }

  private async toBeatView(beat: any) {
    const audio =
      beat.audioAsset?.status === FileAssetStatus.READY
        ? await this.files.publicAudioPreview(beat.audioAsset)
        : null;
    const cover =
      beat.coverAsset?.status === FileAssetStatus.READY
        ? await this.files.withUrl(beat.coverAsset)
        : null;
    return {
      id: beat.id,
      title: beat.title,
      description: beat.description,
      tags: beat.tags,
      genre: beat.genre,
      mood: beat.mood,
      bpm: beat.bpm,
      musicalKey: beat.musicalKey,
      status: beat.status,
      scheduledAt: beat.scheduledAt,
      createdAt: beat.createdAt,
      updatedAt: beat.updatedAt,
      freeDownloadEnabled: beat.freeDownloadEnabled,
      freeDownloadMode: beat.freeDownloadMode,
      likeCount: beat._count?.likes ?? 0,
      audio: audio?.audioUrl
        ? {
            id: beat.audioAsset.id,
            originalName: beat.audioAsset.originalName,
            extension: beat.audioAsset.extension,
            sizeBytes: beat.audioAsset.sizeBytes,
            audioUrl: audio.audioUrl,
          }
        : null,
      cover: cover?.imageUrl
        ? {
            id: beat.coverAsset.id,
            originalName: beat.coverAsset.originalName,
            imageUrl: cover.imageUrl,
          }
        : null,
      licenses: beat.licenses.map((license: any) => ({
        id: license.id,
        type: license.type,
        name: license.name,
        priceCents: license.priceCents,
        deliveryFormat: license.deliveryFormat,
        maxStreams: license.maxStreams,
        maxDownloads: license.maxDownloads,
        maxVideos: license.maxVideos,
        commercialUse: license.commercialUse,
        exclusive: license.exclusive,
        terms: license.terms,
        requiresCredit: license.requiresCredit,
        enabled: license.enabled,
        sortOrder: license.sortOrder,
      })),
      producer: beat.owner
        ? {
            username: beat.owner.username ?? this.slugify(beat.owner.displayName),
            displayName: beat.owner.displayName,
            avatarUrl: null,
          }
        : undefined,
    };
  }

  private slugify(value: string) {
    return (
      value
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 80) || 'playlist'
    );
  }
}
