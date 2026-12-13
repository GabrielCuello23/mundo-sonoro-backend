import { ListBeatCommentsDto } from './dto/list-beat-comments.dto';
import { ResponseCacheService } from '../../common/services/response-cache.service';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  Beat,
  BeatLicense,
  BeatLicenseType,
  BeatStatus,
  FileAsset,
  FileAssetKind,
  FileAssetStatus,
  FreeDownloadMode,
  BeatFileRole,
  Prisma,
} from '@prisma/client';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { PrismaService } from '../../database/prisma.service';
import { FilesService } from '../files/files.service';
import { IdentityService } from '../identity/identity.service';
import { CreateBeatDto } from './dto/create-beat.dto';
import { UpdateBeatDto } from './dto/update-beat.dto';
import {
  isProducerSubscriptionActive,
  SubscriptionsService,
} from '../subscriptions/subscriptions.service';
import { TrackBeatEventDto } from './dto/track-beat-event.dto';
import { AttachBeatFileDto } from './dto/attach-beat-file.dto';
import { ListPublicCatalogDto } from './dto/list-public-catalog.dto';
import { CreateBeatCommentDto } from './dto/create-beat-comment.dto';
import { NotificationsService } from '../notifications/notifications.service';

type BeatWithAssets = Beat & {
  licenses: BeatLicense[];
  audioAsset: FileAsset;
  coverAsset: FileAsset | null;
  _count?: { likes: number };
};

export type BeatCommentTreeNode = {
  id: string;
  authorName: string | null;
  content: string;
  isAnonymous: boolean;
  parentId?: string | null;
  createdAt: string;
  likeCount: number;
  likedByViewer: boolean;
  replies: BeatCommentTreeNode[];
};

export interface BeatView {
  id: string;
  title: string;
  description: string | null;
  tags: string[];
  genre: string | null;
  mood: string | null;
  bpm: number | null;
  musicalKey: string | null;
  status: BeatStatus;
  scheduledAt: string | null;
  freeDownloadMode: FreeDownloadMode;
  createdAt: string;
  updatedAt: string;
  freeDownloadEnabled: boolean;
  exclusiveSoldAt: string | null;
  likeCount: number;
  audio: {
    id: string;
    originalName: string;
    extension: string;
    sizeBytes: number;
    audioUrl: string;
  };
  cover: { id: string; originalName: string; imageUrl: string } | null;
  licenses: BeatLicenseView[];
  freeDownloadLicense: BeatLicenseView | null;
}

type BeatLicenseView = {
  id: string;
  type: BeatLicenseType;
  name: string;
  priceCents: number;
  deliveryFormat: string;
  maxStreams: number | null;
  maxDownloads: number | null;
  maxVideos: number | null;
  commercialUse: boolean;
  exclusive: boolean;
  includesStems: boolean;
  terms: string | null;
  requiresCredit: boolean;
  enabled: boolean;
  sortOrder: number;
  version: number;
  contractVersion: string;
};

export interface PublicCatalogBeatView extends BeatView {
  producer: {
    username: string;
    displayName: string;
    avatarUrl: string | null;
    verified: boolean;
  };
}

@Injectable()
export class CatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly config: ConfigService,
    private readonly identity: IdentityService,
    private readonly subscriptions: SubscriptionsService,
    private readonly notifications: NotificationsService,
    private readonly cache: ResponseCacheService,
  ) {}

  async create(ownerId: string, dto: CreateBeatDto): Promise<BeatView> {
    await this.subscriptions.assertCanCreateBeat(ownerId);
    const status = dto.status ?? BeatStatus.DRAFT;
    const scheduledAt = this.validateScheduledAt(dto.scheduledAt, status);
    let licenses = dto.licenses ?? [];
    if (dto.licensePresetId) {
      const preset = await this.prisma.licensePreset.findFirst({
        where: { id: dto.licensePresetId, ownerId },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });
      if (!preset) throw new BadRequestException('El preset de licencias no existe.');
      if (licenses.length === 0) {
        licenses = preset.items.map((item) => ({
          type: item.type,
          name: item.name,
          priceCents: item.priceCents,
          deliveryFormat: item.deliveryFormat,
          maxStreams: item.maxStreams,
          maxDownloads: item.maxDownloads,
          maxVideos: item.maxVideos,
          commercialUse: item.commercialUse,
          exclusive: item.exclusive,
          includesStems: item.includesStems,
          terms: item.terms ?? undefined,
          requiresCredit: item.requiresCredit,
          enabled: item.enabled,
          sortOrder: item.sortOrder,
          contractVersion: item.contractVersion,
        }));
      }
    }
    const assets = await this.prisma.fileAsset.findMany({
      where: {
        ownerId,
        id: { in: [dto.audioAssetId, ...(dto.coverAssetId ? [dto.coverAssetId] : [])] },
        status: FileAssetStatus.READY,
      },
    });
    const audio = assets.find((asset) => asset.id === dto.audioAssetId);
    const cover = dto.coverAssetId
      ? assets.find((asset) => asset.id === dto.coverAssetId)
      : undefined;
    if (!audio || audio.kind !== FileAssetKind.AUDIO) {
      throw new BadRequestException('El audio debe estar subido y listo antes de crear el beat.');
    }
    if (dto.coverAssetId && (!cover || cover.kind !== FileAssetKind.IMAGE)) {
      throw new BadRequestException(
        'La portada debe ser una imagen subida por el mismo productor.',
      );
    }
    const linkedAudio = await this.prisma.beat.findUnique({
      where: { audioAssetId: audio.id },
      select: { id: true },
    });
    if (linkedAudio) throw new BadRequestException('Ese audio ya está asociado a un beat.');
    if (status === BeatStatus.PUBLISHED && !licenses.some((license) => license.enabled !== false)) {
      throw new BadRequestException('Un beat publicado necesita al menos una licencia.');
    }
    const freeDownloadEnabled = dto.freeDownloadEnabled ?? false;
    const freeDownloadMode = dto.freeDownloadMode ?? FreeDownloadMode.PERSONAL;
    this.assertFreeDownloadConfiguration(freeDownloadEnabled, freeDownloadMode, licenses);

    const beat = await this.prisma.beat.create({
      data: {
        ownerId,
        audioAssetId: audio.id,
        coverAssetId: cover?.id,
        title: dto.title.trim(),
        description: dto.description?.trim() || null,
        tags: [...new Set((dto.tags ?? []).map((tag) => tag.trim().toLowerCase()).filter(Boolean))],
        genre: dto.genre?.trim() || null,
        mood: dto.mood?.trim() || null,
        bpm: dto.bpm,
        musicalKey: dto.musicalKey?.trim() || null,
        status,
        scheduledAt,
        freeDownloadEnabled,
        freeDownloadMode,
        licenses: {
          create: licenses.map((license, index) => ({
            ...license,
            sortOrder: license.sortOrder ?? index,
          })),
        },
      },
      include: {
        licenses: { orderBy: { sortOrder: 'asc' } },
        audioAsset: true,
        coverAsset: true,
        _count: { select: { likes: true } },
      },
    });
    return this.toView(beat);
  }

  async listMine(ownerId: string, page = 1, pageSize = 10) {
    const [total, beats] = await this.prisma.$transaction([
      this.prisma.beat.count({ where: { ownerId } }),
      this.prisma.beat.findMany({
        where: { ownerId },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          licenses: { orderBy: { sortOrder: 'asc' } },
          audioAsset: true,
          coverAsset: true,
          _count: { select: { likes: true } },
        },
      }),
    ]);
    return {
      items: await Promise.all(beats.map((beat) => this.toView(beat))),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  async getMine(ownerId: string, beatId: string): Promise<BeatView> {
    const beat = await this.prisma.beat.findFirst({
      where: { id: beatId, ownerId },
      include: {
        licenses: { orderBy: { sortOrder: 'asc' } },
        audioAsset: true,
        coverAsset: true,
        _count: { select: { likes: true } },
      },
    });
    if (!beat) throw new NotFoundException('Beat no encontrado.');
    return this.toView(beat);
  }

  async listPublicBeats(query: ListPublicCatalogDto = {}) {
    if (query.cursor && query.sort && !['newest', 'oldest'].includes(query.sort))
      throw new BadRequestException('El cursor requiere ordenar por fecha.');
    const now = new Date();
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 30));
    const search = query.q?.trim().slice(0, 120);
    const conditions: Prisma.BeatWhereInput[] = [
      { status: BeatStatus.PUBLISHED },
      { OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }] },
      { owner: { isActive: true, role: 'PRODUCER' } },
      { audioAsset: { status: FileAssetStatus.READY } },
    ];
    if (query.ownerId) conditions.push({ ownerId: query.ownerId });
    if (query.verifiedOnly === 'true')
      conditions.push({ owner: { emailVerifiedAt: { not: null } } });
    if (query.licenseType)
      conditions.push({ licenses: { some: { enabled: true, type: query.licenseType } } });
    if (query.fileType)
      conditions.push({
        OR: [
          { tags: { hasSome: [query.fileType] } },
          {
            licenses: {
              some: {
                enabled: true,
                deliveryFormat: { contains: query.fileType, mode: 'insensitive' },
              },
            },
          },
        ],
      });
    if (query.priceRange === 'free')
      conditions.push({
        OR: [{ freeDownloadEnabled: true }, { minimumPriceCents: 0 }],
      });
    if (query.priceRange === 'under-10k' || query.priceRange === 'under-25k')
      conditions.push({
        minimumPriceCents: { lte: query.priceRange === 'under-10k' ? 1_000_000 : 2_500_000 },
      });
    if (query.priceRange === 'over-25k') conditions.push({ minimumPriceCents: { gt: 2_500_000 } });
    if (search) {
      conditions.push({
        OR: [
          { tags: { has: search.toLowerCase() } },
          { title: { contains: search, mode: 'insensitive' } },
          { description: { contains: search, mode: 'insensitive' } },
          { genre: { contains: search, mode: 'insensitive' } },
          { mood: { contains: search, mode: 'insensitive' } },
          {
            owner: {
              OR: [
                { displayName: { contains: search, mode: 'insensitive' } },
                { username: { contains: search, mode: 'insensitive' } },
              ],
            },
          },
        ],
      });
    }
    if (query.genre) conditions.push({ genre: query.genre });
    if (query.mood) conditions.push({ mood: query.mood });
    if (query.musicalKey) conditions.push({ musicalKey: query.musicalKey });
    if (query.minBpm || query.maxBpm) {
      conditions.push({
        bpm: {
          ...(query.minBpm ? { gte: query.minBpm } : {}),
          ...(query.maxBpm ? { lte: query.maxBpm } : {}),
        },
      });
    }
    if (query.maxPriceCents !== undefined) {
      conditions.push({
        minimumPriceCents: { lte: query.maxPriceCents },
      });
    }
    const where: Prisma.BeatWhereInput = { AND: conditions };
    const orderBy: Prisma.BeatOrderByWithRelationInput[] = [
      ...(query.sort === 'oldest'
        ? [{ createdAt: 'asc' as const }]
        : query.sort === 'popular'
          ? [{ likes: { _count: 'desc' as const } }, { createdAt: 'desc' as const }]
          : query.sort === 'title'
            ? [{ title: 'asc' as const }]
            : query.sort === 'priceAsc'
              ? [{ minimumPriceCents: { sort: 'asc' as const, nulls: 'last' as const } }]
              : query.sort === 'priceDesc'
                ? [{ minimumPriceCents: { sort: 'desc' as const, nulls: 'last' as const } }]
                : [{ createdAt: 'desc' as const }]),
      { id: 'desc' },
    ];
    const [total, beats] = await Promise.all([
      this.prisma.beat.count({ where }),
      this.prisma.beat.findMany({
        where,
        skip: query.cursor ? 1 : (page - 1) * pageSize,
        ...(query.cursor ? { cursor: { id: query.cursor } } : {}),
        take: pageSize,
        orderBy,
        include: {
          owner: {
            select: { username: true, displayName: true, avatarAsset: true, emailVerifiedAt: true },
          },
          licenses: { where: { enabled: true }, orderBy: { sortOrder: 'asc' } },
          audioAsset: true,
          coverAsset: true,
          _count: { select: { likes: true } },
        },
      }),
    ]);

    const items = await Promise.all(
      beats.map(async (beat) => {
        const producerAvatar =
          beat.owner.avatarAsset?.status === FileAssetStatus.READY
            ? await this.files.withUrl(beat.owner.avatarAsset)
            : null;
        return {
          ...(await this.toView(beat, true)),
          producer: {
            username: beat.owner.username ?? this.identity.slugify(beat.owner.displayName),
            displayName: beat.owner.displayName,
            avatarUrl: producerAvatar?.imageUrl ?? null,
            verified: Boolean(beat.owner.emailVerifiedAt),
          },
        };
      }),
    );
    return {
      items,
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      nextCursor: beats.length === pageSize ? beats[beats.length - 1].id : null,
      currency: 'ARS',
    };
  }

  async publicFacets(ownerId?: string) {
    return this.cache.remember(
      `mundo-sonoro:catalog-facets:v1:${ownerId ?? 'all'}`,
      120,
      async () => {
        const rows = await this.prisma.$queryRaw<
          Array<{ genres: string[]; moods: string[]; keys: string[] }>
        >`
        SELECT COALESCE(array_agg(DISTINCT b.genre) FILTER (WHERE b.genre IS NOT NULL), '{}') AS genres,
          COALESCE(array_agg(DISTINCT b.mood) FILTER (WHERE b.mood IS NOT NULL), '{}') AS moods,
          COALESCE(array_agg(DISTINCT b."musicalKey") FILTER (WHERE b."musicalKey" IS NOT NULL), '{}') AS keys
        FROM beats b JOIN users u ON u.id = b."ownerId"
        WHERE b.status = 'PUBLISHED' AND u."isActive" = true AND u.role = 'PRODUCER'
          AND EXISTS (
            SELECT 1 FROM file_assets audio
            WHERE audio.id = b."audioAssetId" AND audio.status = 'READY'
          )
          AND (b."scheduledAt" IS NULL OR b."scheduledAt" <= ${new Date()})
          ${ownerId ? Prisma.sql`AND b."ownerId" = ${ownerId}::uuid` : Prisma.empty}`;
        return rows[0];
      },
    );
  }

  async getPublicBeat(id: string): Promise<PublicCatalogBeatView> {
    const beat = await this.prisma.beat.findFirst({
      where: {
        id,
        status: BeatStatus.PUBLISHED,
        OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }],
        owner: { isActive: true, role: 'PRODUCER' },
        audioAsset: { status: FileAssetStatus.READY },
      },
      include: {
        owner: {
          select: { username: true, displayName: true, avatarAsset: true, emailVerifiedAt: true },
        },
        licenses: { where: { enabled: true }, orderBy: { sortOrder: 'asc' } },
        audioAsset: true,
        coverAsset: true,
        _count: { select: { likes: true } },
      },
    });
    if (!beat) throw new NotFoundException('Beat no encontrado.');

    const producerAvatar =
      beat.owner.avatarAsset?.status === FileAssetStatus.READY
        ? await this.files.withUrl(beat.owner.avatarAsset)
        : null;

    return {
      ...(await this.toView(beat, true)),
      producer: {
        username: beat.owner.username ?? this.identity.slugify(beat.owner.displayName),
        displayName: beat.owner.displayName,
        avatarUrl: producerAvatar?.imageUrl ?? null,
        verified: Boolean(beat.owner.emailVerifiedAt),
      },
    };
  }

  async listPublicProducerHandles() {
    const producers = await this.prisma.user.findMany({
      where: {
        isActive: true,
        role: 'PRODUCER',
        beats: {
          some: {
            status: BeatStatus.PUBLISHED,
            OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }],
            audioAsset: { status: FileAssetStatus.READY },
          },
        },
      },
      select: {
        username: true,
        displayName: true,
        updatedAt: true,
        producerLanding: { select: { enabled: true } },
        producerSubscription: {
          select: {
            plan: true,
            status: true,
            trialEndsAt: true,
            freeAccessEndsAt: true,
            currentPeriodEndsAt: true,
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    return producers.map((producer) => ({
      handle: producer.username ?? this.identity.slugify(producer.displayName),
      updatedAt: producer.updatedAt.toISOString(),
      hasCustomStore: Boolean(
        this.publicLanding({
          producerLanding: producer.producerLanding
            ? {
                enabled: producer.producerLanding.enabled,
                heroTitle: null,
                heroSubtitle: null,
                logoUrl: null,
                coverUrl: null,
                primaryColor: '#d8fa6d',
                secondaryColor: '#ff846c',
                seoTitle: null,
                seoDescription: null,
                document: null,
              }
            : null,
          producerSubscription: producer.producerSubscription,
        }),
      ),
    }));
  }

  async publicProducerOptions(handle: string, page = 1, pageSize = 100) {
    const producer = await this.findPublicProducer(handle);
    const where = {
      ownerId: producer.id,
      status: BeatStatus.PUBLISHED,
      OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }],
      audioAsset: { status: FileAssetStatus.READY },
    };
    const [total, items] = await Promise.all([
      this.prisma.beat.count({ where }),
      this.prisma.beat.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          title: true,
          licenses: {
            where: { enabled: true },
            orderBy: { sortOrder: 'asc' },
            select: { id: true, name: true, type: true, priceCents: true },
          },
        },
      }),
    ]);
    return {
      items,
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  async getPublicProducer(handle: string): Promise<{
    producer: {
      id: string;
      email: string | null;
      username: string;
      displayName: string;
      storeName: string | null;
      bio: string | null;
      socialLinks: unknown;
      paypalEmail: string | null;
      avatarUrl: string | null;
      followersCount: number;
      followingCount: number;
      paymentMethods: { mercadopago: boolean; paypal: boolean };
    };
    landing: {
      enabled: boolean;
      heroTitle: string | null;
      heroSubtitle: string | null;
      logoUrl: string | null;
      coverUrl: string | null;
      primaryColor: string;
      secondaryColor: string;
      seoTitle: string | null;
      seoDescription: string | null;
      document: unknown | null;
    } | null;
    beats: BeatView[];
    pagination: { page: number; pageSize: number; total: number; totalPages: number };
    facets: { genres: string[]; moods: string[]; keys: string[] };
    bundles: Array<{
      id: string;
      name: string;
      description: string | null;
      licenseType: BeatLicenseType;
      priceCents: number;
      items: Array<{ beatId: string; title: string }>;
    }>;
  }> {
    const normalizedHandle = this.identity.slugify(decodeURIComponent(handle));
    const profileSelect = {
      id: true,
      username: true,
      displayName: true,
      storeName: true,
      bio: true,
      socialLinks: true,
      publicContactEmail: true,
      paypalEmail: true,
      avatarAsset: true,
      mercadopagoConnection: { select: { id: true } },
      producerLanding: {
        select: {
          enabled: true,
          heroTitle: true,
          heroSubtitle: true,
          logoUrl: true,
          coverUrl: true,
          primaryColor: true,
          secondaryColor: true,
          seoTitle: true,
          seoDescription: true,
          document: true,
        },
      },
      producerSubscription: {
        select: {
          plan: true,
          status: true,
          trialEndsAt: true,
          freeAccessEndsAt: true,
          currentPeriodEndsAt: true,
        },
      },
    } satisfies Prisma.UserSelect;
    let producer = await this.prisma.user.findFirst({
      where: { isActive: true, role: 'PRODUCER', username: normalizedHandle },
      select: profileSelect,
    });

    if (!producer) {
      const candidates = await this.prisma.user.findMany({
        where: { isActive: true, role: 'PRODUCER' },
        select: { id: true, displayName: true },
      });
      const match = candidates.find(
        (candidate) => this.identity.slugify(candidate.displayName) === normalizedHandle,
      );
      producer = match
        ? await this.prisma.user.findFirst({
            where: { id: match.id, isActive: true, role: 'PRODUCER' },
            select: profileSelect,
          })
        : null;
    }
    if (!producer) throw new NotFoundException('Productor no encontrado.');

    const [followersCount, followingCount, avatar, catalog, facets, bundles] = await Promise.all([
      this.prisma.producerFollow.count({ where: { producerId: producer.id } }),
      this.prisma.producerFollow.count({ where: { followerId: producer.id } }),
      producer.avatarAsset?.status === FileAssetStatus.READY
        ? this.files.withUrl(producer.avatarAsset)
        : Promise.resolve(null),
      this.listPublicBeats({ ownerId: producer.id, page: 1, pageSize: 30, sort: 'newest' }),
      this.publicFacets(producer.id),
      this.prisma.producerBundle.findMany({
        where: {
          ownerId: producer.id,
          active: true,
          OR: [{ startsAt: null }, { startsAt: { lte: new Date() } }],
          AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gte: new Date() } }] }],
          items: {
            every: {
              beat: {
                status: BeatStatus.PUBLISHED,
                audioAsset: { status: FileAssetStatus.READY },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        include: {
          items: {
            orderBy: { sortOrder: 'asc' },
            include: { beat: { select: { id: true, title: true } } },
          },
        },
      }),
    ]);

    return {
      producer: {
        id: producer.id,
        email: producer.publicContactEmail,
        username: producer.username ?? normalizedHandle,
        displayName: producer.displayName,
        storeName: producer.storeName,
        bio: producer.bio,
        socialLinks: producer.socialLinks,
        paypalEmail: producer.paypalEmail,
        avatarUrl: avatar?.imageUrl ?? null,
        followersCount,
        followingCount,
        paymentMethods: {
          mercadopago: Boolean(producer.mercadopagoConnection),
          paypal: Boolean(producer.paypalEmail),
        },
      },
      landing: this.publicLanding(producer),
      beats: catalog.items,
      pagination: catalog.pagination,
      facets,
      bundles: bundles.map((bundle) => ({
        id: bundle.id,
        name: bundle.name,
        description: bundle.description,
        licenseType: bundle.licenseType,
        priceCents: bundle.priceCents,
        items: bundle.items.map((item) => ({ beatId: item.beat.id, title: item.beat.title })),
      })),
    };
  }

  async isEnabledLandingDomain(domain: string): Promise<boolean> {
    const normalizedDomain = domain?.trim().toLowerCase();
    const suffix = '.mundosonoro.com';
    if (!normalizedDomain?.endsWith(suffix)) return false;

    const handle = normalizedDomain.slice(0, -suffix.length);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(handle)) return false;

    const producer = await this.prisma.user.findFirst({
      where: {
        username: handle,
        role: 'PRODUCER',
        isActive: true,
        producerLanding: { is: { enabled: true } },
      },
      select: { id: true },
    });
    return Boolean(producer);
  }

  private publicLanding(producer: {
    producerLanding: {
      enabled: boolean;
      heroTitle: string | null;
      heroSubtitle: string | null;
      logoUrl: string | null;
      coverUrl: string | null;
      primaryColor: string;
      secondaryColor: string;
      seoTitle: string | null;
      seoDescription: string | null;
      document: unknown | null;
    } | null;
    producerSubscription: {
      plan: 'MONTHLY' | 'PRO';
      status: 'TRIAL' | 'ACTIVE' | 'EXPIRED' | 'PAST_DUE' | 'CANCELLED';
      trialEndsAt: Date;
      freeAccessEndsAt: Date | null;
      currentPeriodEndsAt: Date | null;
    } | null;
  }) {
    if (
      !producer.producerLanding ||
      !producer.producerLanding.enabled ||
      producer.producerSubscription?.plan !== 'PRO' ||
      !isProducerSubscriptionActive(producer.producerSubscription)
    )
      return null;
    return producer.producerLanding;
  }

  async toggleLike(beatId: string, visitorId?: string, userId?: string) {
    if (!visitorId && !userId) throw new BadRequestException('Falta identificar al usuario.');
    const beat = await this.prisma.beat.findFirst({
      where: {
        id: beatId,
        status: BeatStatus.PUBLISHED,
        OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }],
        owner: { isActive: true, role: 'PRODUCER' },
        audioAsset: { status: FileAssetStatus.READY },
      },
      select: { id: true, ownerId: true, title: true },
    });
    if (!beat) throw new NotFoundException('Beat no encontrado.');

    const existingUserLike = userId
      ? await this.prisma.beatLike.findUnique({ where: { beatId_userId: { beatId, userId } } })
      : null;
    const existingVisitorLike = visitorId
      ? await this.prisma.beatLike.findUnique({
          where: { beatId_visitorId: { beatId, visitorId } },
        })
      : null;
    const existing = existingUserLike ?? existingVisitorLike;
    let liked: boolean;
    if (existing) {
      await this.prisma.beatLike.delete({ where: { id: existing.id } });
      if (userId && visitorId)
        await this.prisma.beatLike.deleteMany({ where: { beatId, visitorId } });
      liked = false;
    } else {
      await this.prisma.beatLike.create({
        data: { beatId, visitorId: userId ? null : (visitorId ?? null), userId: userId ?? null },
      });
      liked = true;
    }
    if (liked) {
      await this.notifications.create({
        userId: beat.ownerId,
        type: 'BEAT_LIKED',
        title: 'Nuevo like en tu beat',
        message: `A alguien le gustó "${beat.title}".`,
        entityId: beat.id,
      });
    }
    const likeCount = await this.prisma.beatLike.count({ where: { beatId } });
    return { beatId, liked, likeCount };
  }

  async listComments(
    beatId: string,
    visitorId?: string,
    userId?: string,
    query: Partial<ListBeatCommentsDto> = {},
  ) {
    await this.assertPublicBeat(beatId);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 30;
    const filters = [...(userId ? [{ userId }] : []), ...(visitorId ? [{ visitorId }] : [])];
    const [total, rows] = await Promise.all([
      this.prisma.beatComment.count({ where: { beatId } }),
      this.prisma.beatComment.findMany({
        where: { beatId, parentId: query.parentId ?? null },
        orderBy: [
          { createdAt: query.parentId ? 'asc' : 'desc' },
          { id: query.parentId ? 'asc' : 'desc' },
        ],
        skip: (page - 1) * pageSize,
        take: pageSize + 1,
        select: {
          id: true,
          authorName: true,
          content: true,
          isAnonymous: true,
          createdAt: true,
          _count: { select: { likes: true, replies: true } },
          likes: {
            where: filters.length ? { OR: filters } : { id: { in: [] } },
            select: { id: true },
          },
        },
      }),
    ]);
    return {
      items: rows.slice(0, pageSize).map((row) => ({
        id: row.id,
        authorName: row.authorName,
        content: row.content,
        isAnonymous: row.isAnonymous,
        createdAt: row.createdAt.toISOString(),
        likeCount: row._count.likes,
        replyCount: row._count.replies,
        likedByViewer: row.likes.length > 0,
        replies: [],
      })),
      total,
      pagination: { page, pageSize, hasMore: rows.length > pageSize },
    };
  }

  async createComment(beatId: string, dto: CreateBeatCommentDto, userId?: string) {
    const beat = await this.assertPublicBeat(beatId);
    const anonymous = dto.anonymous ?? !userId;
    if (!anonymous && !userId) {
      throw new BadRequestException('Iniciá sesión para comentar con tu nombre.');
    }

    const content = dto.content.trim();
    if (!content) throw new BadRequestException('El comentario no puede estar vacío.');
    if (dto.parentId) {
      const parent = await this.prisma.beatComment.findFirst({
        where: { id: dto.parentId, beatId },
        select: { id: true },
      });
      if (!parent) throw new NotFoundException('Comentario no encontrado.');
    }

    let authorName: string | null = null;
    if (anonymous) {
      authorName = dto.displayName?.trim() || null;
    } else if (userId) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { displayName: true },
      });
      authorName = user?.displayName ?? null;
    }

    const comment = await this.prisma.beatComment.create({
      data: {
        beatId,
        userId: anonymous ? null : (userId ?? null),
        authorName,
        content,
        isAnonymous: anonymous,
        parentId: dto.parentId,
      },
      select: {
        id: true,
        authorName: true,
        content: true,
        isAnonymous: true,
        parentId: true,
        createdAt: true,
      },
    });

    return {
      ...comment,
      beatId: beat.id,
      createdAt: comment.createdAt.toISOString(),
      likeCount: 0,
      likedByViewer: false,
      replies: [],
    };
  }

  async toggleCommentLike(beatId: string, commentId: string, visitorId?: string, userId?: string) {
    if (!userId && !visitorId) throw new BadRequestException('Falta identificar al usuario.');
    await this.assertPublicBeat(beatId);
    const comment = await this.prisma.beatComment.findFirst({
      where: { id: commentId, beatId },
      select: { id: true },
    });
    if (!comment) throw new NotFoundException('Comentario no encontrado.');
    const existingUserLike = userId
      ? await this.prisma.beatCommentLike.findUnique({
          where: { commentId_userId: { commentId, userId } },
        })
      : null;
    const existingVisitorLike = visitorId
      ? await this.prisma.beatCommentLike.findUnique({
          where: { commentId_visitorId: { commentId, visitorId: visitorId! } },
        })
      : null;
    const existing = existingUserLike ?? existingVisitorLike;
    let liked: boolean;
    if (existing) {
      await this.prisma.beatCommentLike.delete({ where: { id: existing.id } });
      if (userId && visitorId) {
        await this.prisma.beatCommentLike.deleteMany({ where: { commentId, visitorId } });
      }
      liked = false;
    } else {
      await this.prisma.beatCommentLike.create({
        data: { commentId, userId: userId ?? null, visitorId: userId ? null : visitorId },
      });
      liked = true;
    }
    const likeCount = await this.prisma.beatCommentLike.count({ where: { commentId } });
    return { commentId, liked, likeCount };
  }

  private async assertPublicBeat(beatId: string) {
    const beat = await this.prisma.beat.findFirst({
      where: {
        id: beatId,
        status: BeatStatus.PUBLISHED,
        OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }],
        owner: { isActive: true, role: 'PRODUCER' },
        audioAsset: { status: FileAssetStatus.READY },
      },
      select: { id: true },
    });
    if (!beat) throw new NotFoundException('Beat no encontrado.');
    return beat;
  }

  async toggleProducerFavorite(handle: string, userId: string) {
    const normalizedHandle = this.identity.slugify(decodeURIComponent(handle));
    const producer = await this.prisma.user.findFirst({
      where: { isActive: true, role: 'PRODUCER', username: normalizedHandle },
      select: { id: true, displayName: true },
    });
    if (!producer) throw new NotFoundException('Productor no encontrado.');
    const existing = await this.prisma.producerFavorite.findUnique({
      where: { userId_producerId: { userId, producerId: producer.id } },
    });
    const favorited = existing
      ? (await this.prisma.producerFavorite.delete({ where: { id: existing.id } }), false)
      : (await this.prisma.producerFavorite.create({ data: { userId, producerId: producer.id } }),
        true);
    return { producerId: producer.id, favorited, displayName: producer.displayName };
  }

  async toggleProducerFollow(handle: string, userId: string) {
    const producer = await this.findPublicProducer(handle);
    if (producer.id === userId) throw new BadRequestException('No podés seguirte a vos mismo.');
    const existing = await this.prisma.producerFollow.findUnique({
      where: { followerId_producerId: { followerId: userId, producerId: producer.id } },
    });
    const following = existing
      ? (await this.prisma.producerFollow.delete({ where: { id: existing.id } }), false)
      : (await this.prisma.producerFollow.create({
          data: { followerId: userId, producerId: producer.id },
        }),
        true);
    const followersCount = await this.prisma.producerFollow.count({
      where: { producerId: producer.id },
    });
    return {
      producerId: producer.id,
      following,
      followersCount,
      displayName: producer.displayName,
    };
  }

  async listLikedBeatIds(visitorId?: string, userId?: string) {
    if (!visitorId && !userId) return [];
    const likes = await this.prisma.beatLike.findMany({
      where: {
        OR: [...(userId ? [{ userId }] : []), ...(visitorId ? [{ visitorId }] : [])],
      },
      select: { beatId: true },
    });
    return [...new Set(likes.map((like) => like.beatId))];
  }

  async getProducerEngagements(handles: string[], visitorId?: string, userId?: string) {
    const normalizedHandles = [
      ...new Set(
        handles
          .map((handle) => this.identity.slugify(decodeURIComponent(handle.trim())))
          .filter(Boolean),
      ),
    ];
    if (normalizedHandles.length === 0) return {};

    const candidates = await this.prisma.user.findMany({
      where: {
        isActive: true,
        role: 'PRODUCER',
        OR: [{ username: { in: normalizedHandles } }, { username: null }],
      },
      select: { id: true, username: true, displayName: true },
    });
    const producers = candidates.filter((producer) =>
      normalizedHandles.includes(this.identity.slugify(producer.username ?? producer.displayName)),
    );
    if (producers.length === 0) return {};

    const producerIds = producers.map((producer) => producer.id);
    const [follows, favorites, preferences] = await Promise.all([
      userId
        ? this.prisma.producerFollow.findMany({
            where: { followerId: userId, producerId: { in: producerIds } },
            select: { producerId: true },
          })
        : Promise.resolve([]),
      userId
        ? this.prisma.producerFavorite.findMany({
            where: { userId, producerId: { in: producerIds } },
            select: { producerId: true },
          })
        : Promise.resolve([]),
      this.prisma.producerEngagementPreference.findMany({
        where: {
          producerId: { in: producerIds },
          OR: [...(userId ? [{ userId }] : []), ...(visitorId ? [{ visitorId }] : [])],
        },
      }),
    ]);

    return Object.fromEntries(
      producers.map((producer) => {
        const handle = producer.username ?? this.identity.slugify(producer.displayName);
        const producerPreferences = preferences.filter(
          (preference) => preference.producerId === producer.id,
        );
        const userPreferences = producerPreferences.find(
          (preference) => preference.userId === userId,
        );
        const visitorPreferences = producerPreferences.find(
          (preference) => preference.visitorId === visitorId,
        );
        return [
          handle,
          {
            producerId: producer.id,
            following:
              follows.some((follow) => follow.producerId === producer.id) ||
              Boolean(userPreferences?.followed ?? visitorPreferences?.followed),
            favorited: favorites.some((favorite) => favorite.producerId === producer.id),
            subscribed: Boolean(userPreferences?.subscribed ?? visitorPreferences?.subscribed),
            notificationsEnabled: Boolean(
              userPreferences?.notificationsEnabled ?? visitorPreferences?.notificationsEnabled,
            ),
          },
        ];
      }),
    );
  }

  async setProducerEngagement(
    handle: string,
    visitorId: string | undefined,
    userId: string | undefined,
    changes: { following?: boolean; subscribed?: boolean; notificationsEnabled?: boolean },
  ) {
    if (!visitorId && !userId) throw new BadRequestException('Falta identificar al usuario.');
    if (Object.keys(changes).length === 0) {
      throw new BadRequestException('No hay preferencias para actualizar.');
    }
    const producer = await this.findPublicProducer(handle);

    if (typeof changes.following === 'boolean') {
      if (userId) {
        if (producer.id === userId && changes.following) {
          throw new BadRequestException('No podés seguirte a vos mismo.');
        }
        if (changes.following) {
          await this.prisma.producerFollow.upsert({
            where: { followerId_producerId: { followerId: userId, producerId: producer.id } },
            create: { followerId: userId, producerId: producer.id },
            update: {},
          });
        } else {
          await this.prisma.producerFollow.deleteMany({
            where: { followerId: userId, producerId: producer.id },
          });
        }
        await this.prisma.producerEngagementPreference.updateMany({
          where: { producerId: producer.id, userId },
          data: { followed: changes.following },
        });
        if (visitorId) {
          await this.prisma.producerEngagementPreference.updateMany({
            where: { producerId: producer.id, visitorId },
            data: { followed: changes.following },
          });
        }
      } else {
        await this.upsertProducerPreference(producer.id, visitorId, undefined, {
          followed: changes.following,
        });
      }
    }

    const preferenceChanges = {
      ...(typeof changes.subscribed === 'boolean' ? { subscribed: changes.subscribed } : {}),
      ...(typeof changes.notificationsEnabled === 'boolean'
        ? { notificationsEnabled: changes.notificationsEnabled }
        : {}),
    };
    if (Object.keys(preferenceChanges).length > 0) {
      await this.upsertProducerPreference(producer.id, visitorId, userId, preferenceChanges);
    }

    const statuses = await this.getProducerEngagements([handle], visitorId, userId);
    return (
      statuses[this.identity.slugify(handle)] ?? {
        producerId: producer.id,
        following: false,
        favorited: false,
        subscribed: false,
        notificationsEnabled: false,
      }
    );
  }

  private async upsertProducerPreference(
    producerId: string,
    visitorId: string | undefined,
    userId: string | undefined,
    changes: { followed?: boolean; subscribed?: boolean; notificationsEnabled?: boolean },
  ) {
    const where = userId
      ? { producerId_userId: { producerId, userId } }
      : { producerId_visitorId: { producerId, visitorId: visitorId! } };
    const visitorPreference =
      userId && visitorId
        ? await this.prisma.producerEngagementPreference.findUnique({
            where: { producerId_visitorId: { producerId, visitorId } },
          })
        : null;
    return this.prisma.producerEngagementPreference.upsert({
      where,
      create: {
        producerId,
        userId: userId ?? null,
        visitorId: userId ? null : visitorId,
        followed: visitorPreference?.followed ?? false,
        subscribed: visitorPreference?.subscribed ?? false,
        notificationsEnabled: visitorPreference?.notificationsEnabled ?? false,
        ...changes,
      },
      update: changes,
    });
  }

  private async findPublicProducer(handle: string): Promise<{ id: string; displayName: string }> {
    const normalizedHandle = this.identity.slugify(decodeURIComponent(handle));
    const producer = await this.prisma.user.findFirst({
      where: { isActive: true, role: 'PRODUCER', username: normalizedHandle },
      select: { id: true, displayName: true },
    });
    if (producer) return producer;
    const candidates = await this.prisma.user.findMany({
      where: { isActive: true, role: 'PRODUCER' },
      select: { id: true, username: true, displayName: true },
    });
    const fallback = candidates.find(
      (candidate) => this.identity.slugify(candidate.displayName) === normalizedHandle,
    );
    if (!fallback) throw new NotFoundException('Productor no encontrado.');
    return { id: fallback.id, displayName: fallback.displayName };
  }

  async trackEvent(beatId: string, dto: TrackBeatEventDto) {
    const beat = await this.prisma.beat.findFirst({
      where: {
        id: beatId,
        status: BeatStatus.PUBLISHED,
        OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }],
        owner: { isActive: true, role: 'PRODUCER' },
        audioAsset: { status: FileAssetStatus.READY },
      },
      select: { id: true, ownerId: true, title: true },
    });
    if (!beat) throw new NotFoundException('Beat no encontrado.');

    let metadata: Prisma.InputJsonValue | undefined;
    if (dto.metadata) {
      const serialized = JSON.stringify(dto.metadata);
      if (serialized.length > 4096) {
        throw new BadRequestException('Los metadatos del evento son demasiado grandes.');
      }
      metadata = dto.metadata as Prisma.InputJsonValue;
    }

    await this.prisma.beatEvent.create({
      data: {
        beatId,
        type: dto.type,
        visitorId: dto.visitorId,
        sessionId: dto.sessionId,
        ...(metadata ? { metadata } : {}),
      },
    });

    if (dto.type === 'FREE_DOWNLOAD') {
      await this.notifications.create({
        userId: beat.ownerId,
        type: 'FREE_DOWNLOAD',
        title: 'Nueva descarga gratuita',
        message: `Alguien descargó "${beat.title}".`,
        entityId: beat.id,
      });
    }
    return { ok: true };
  }

  async attachFile(ownerId: string, beatId: string, dto: AttachBeatFileDto) {
    const beat = await this.prisma.beat.findFirst({
      where: { id: beatId, ownerId },
      select: { id: true },
    });
    if (!beat) throw new NotFoundException('Beat no encontrado.');
    const asset = await this.prisma.fileAsset.findFirst({
      where: { id: dto.assetId, ownerId, status: FileAssetStatus.READY },
    });
    if (!asset) throw new NotFoundException('Archivo no encontrado o todavía no está listo.');
    const allowedKinds: Record<BeatFileRole, FileAssetKind[]> = {
      MASTER: [FileAssetKind.AUDIO],
      STEMS: [FileAssetKind.STEMS],
      MIDI: [FileAssetKind.MIDI],
      LICENSE: [FileAssetKind.DOCUMENT],
      OTHER: [FileAssetKind.STEMS, FileAssetKind.MIDI, FileAssetKind.DOCUMENT],
    };
    if (!allowedKinds[dto.role].includes(asset.kind)) {
      throw new BadRequestException('El tipo de archivo no coincide con el rol elegido.');
    }
    return this.prisma.beatFile.upsert({
      where: { beatId_assetId: { beatId, assetId: dto.assetId } },
      update: { role: dto.role, label: dto.label?.trim() || null, sortOrder: dto.sortOrder ?? 0 },
      create: {
        beatId,
        assetId: dto.assetId,
        role: dto.role,
        label: dto.label?.trim() || null,
        sortOrder: dto.sortOrder ?? 0,
      },
      include: { asset: true },
    });
  }

  async listFiles(ownerId: string, beatId: string) {
    const beat = await this.prisma.beat.findFirst({
      where: { id: beatId, ownerId },
      select: { id: true },
    });
    if (!beat) throw new NotFoundException('Beat no encontrado.');
    const files = await this.prisma.beatFile.findMany({
      where: { beatId },
      orderBy: [{ role: 'asc' }, { sortOrder: 'asc' }],
      include: { asset: true },
    });
    return Promise.all(
      files.map(async (file) => ({
        id: file.id,
        role: file.role,
        label: file.label,
        sortOrder: file.sortOrder,
        asset: await this.files.withUrl(file.asset),
      })),
    );
  }

  async requestFreeDownload(beatId: string, name: string, email: string) {
    const beat = await this.prisma.beat.findFirst({
      where: {
        id: beatId,
        status: BeatStatus.PUBLISHED,
        OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }],
        freeDownloadEnabled: true,
        owner: { isActive: true, role: 'PRODUCER' },
      },
      include: { audioAsset: true, licenses: { where: { enabled: true } } },
    });
    if (!beat) throw new NotFoundException('La descarga gratuita no está disponible.');
    if (beat.audioAsset.status !== FileAssetStatus.READY) {
      throw new BadRequestException('El archivo todavía no está disponible para descargar.');
    }
    const freeDownloadLicense =
      beat.freeDownloadMode === FreeDownloadMode.COMMERCIAL
        ? beat.licenses.find(
            (license) => license.priceCents === 0 && license.commercialUse && !license.exclusive,
          )
        : null;
    if (beat.freeDownloadMode === FreeDownloadMode.COMMERCIAL && !freeDownloadLicense) {
      throw new BadRequestException('La licencia comercial gratuita no está configurada.');
    }

    await this.prisma.freeDownloadLead.create({
      data: { beatId, name: name.trim(), email: email.trim().toLowerCase() },
    });
    const file = await this.files.withUrl(beat.audioAsset);
    const downloadUrl = file.audioUrl ?? null;
    const delivery = downloadUrl
      ? await this.identity.sendFreeDownload(
          email.trim().toLowerCase(),
          name.trim(),
          beat.title,
          downloadUrl,
        )
      : 'development';
    return {
      beatId,
      fileName: beat.audioAsset.originalName,
      downloadUrl,
      delivery,
      freeDownloadMode: beat.freeDownloadMode,
      licenseId: freeDownloadLicense?.id ?? null,
      message:
        delivery === 'resend'
          ? 'Te enviamos el enlace de descarga a tu email.'
          : 'La descarga está lista. Guardamos tu nombre y email para que el productor pueda contactarte.',
    };
  }

  async listModerationQueue(page = 1, pageSize = 10, query = '') {
    const search = query.trim().slice(0, 120);
    const where: Prisma.BeatWhereInput = {
      status: BeatStatus.DRAFT,
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: 'insensitive' } },
              { owner: { displayName: { contains: search, mode: 'insensitive' } } },
              { owner: { email: { contains: search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const [total, beats] = await this.prisma.$transaction([
      this.prisma.beat.count({ where }),
      this.prisma.beat.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          licenses: { orderBy: { sortOrder: 'asc' } },
          audioAsset: true,
          coverAsset: true,
          owner: { select: { id: true, displayName: true, username: true, email: true } },
          _count: { select: { likes: true } },
        },
      }),
    ]);
    return {
      items: await Promise.all(
        beats.map(async (beat) => ({ ...(await this.toView(beat)), producer: beat.owner })),
      ),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  async reviewBeat(
    actorId: string,
    beatId: string,
    decision: 'approve' | 'reject',
    reason?: string,
  ) {
    const existing = await this.prisma.beat.findUnique({
      where: { id: beatId },
      include: {
        licenses: { orderBy: { sortOrder: 'asc' } },
        audioAsset: true,
        coverAsset: true,
        owner: { select: { id: true, displayName: true, username: true, email: true } },
        _count: { select: { likes: true } },
      },
    });
    if (!existing) throw new NotFoundException('Beat no encontrado.');
    if (existing.status !== BeatStatus.DRAFT)
      throw new BadRequestException('Este beat ya no está pendiente de revisión.');
    const nextStatus = decision === 'approve' ? BeatStatus.PUBLISHED : BeatStatus.ARCHIVED;
    if (decision === 'approve') {
      if (!existing.licenses.some((license) => license.enabled))
        throw new BadRequestException('El beat necesita al menos una licencia habilitada.');
      this.assertFreeDownloadConfiguration(
        existing.freeDownloadEnabled,
        existing.freeDownloadMode,
        existing.licenses,
      );
      if (existing.audioAsset.status !== FileAssetStatus.READY) {
        throw new BadRequestException(
          'El audio debe estar subido y listo antes de aprobar el beat.',
        );
      }
    }
    const updated = await this.prisma.$transaction(async (transaction) => {
      const beat = await transaction.beat.update({
        where: { id: beatId },
        data: { status: nextStatus, scheduledAt: null },
        include: {
          licenses: { orderBy: { sortOrder: 'asc' } },
          audioAsset: true,
          coverAsset: true,
          _count: { select: { likes: true } },
        },
      });
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: decision === 'approve' ? 'BEAT_MODERATION_APPROVED' : 'BEAT_MODERATION_REJECTED',
          entityType: 'BEAT',
          entityId: beatId,
          metadata: {
            title: existing.title,
            producerId: existing.ownerId,
            producerName: existing.owner.displayName,
            previousStatus: existing.status,
            nextStatus,
            reason: reason?.trim() || null,
          },
        },
      });
      return beat;
    });
    return {
      decision,
      reason: reason?.trim() || null,
      producer: existing.owner,
      beat: await this.toView(updated),
    };
  }

  async updateStatus(
    ownerId: string,
    id: string,
    status: BeatStatus,
    scheduledAtInput?: string | null,
  ): Promise<BeatView> {
    const beat = await this.prisma.beat.findFirst({
      where: { id, ownerId },
      include: { licenses: true, audioAsset: { select: { status: true } } },
    });
    if (!beat) throw new NotFoundException('Beat no encontrado.');
    if (status === BeatStatus.PUBLISHED && !beat.licenses.some((license) => license.enabled)) {
      throw new BadRequestException('Un beat publicado necesita al menos una licencia.');
    }
    if (status === BeatStatus.PUBLISHED) {
      if (beat.audioAsset.status !== FileAssetStatus.READY) {
        throw new BadRequestException(
          'El audio debe estar subido y listo antes de publicar el beat.',
        );
      }
      this.assertFreeDownloadConfiguration(
        beat.freeDownloadEnabled,
        beat.freeDownloadMode,
        beat.licenses,
      );
    }
    const scheduledAt = this.validateScheduledAt(
      status === BeatStatus.PUBLISHED ? scheduledAtInput : null,
      status,
    );
    const updated = await this.prisma.beat.update({
      where: { id },
      data: { status, scheduledAt },
      include: { licenses: { orderBy: { sortOrder: 'asc' } }, audioAsset: true, coverAsset: true },
    });
    return this.toView(updated);
  }

  async update(ownerId: string, id: string, dto: UpdateBeatDto): Promise<BeatView> {
    const existing = await this.prisma.beat.findFirst({
      where: { id, ownerId },
      include: { licenses: true, audioAsset: { select: { status: true } } },
    });
    if (!existing) throw new NotFoundException('Beat no encontrado.');

    const nextStatus = dto.status ?? existing.status;
    const nextScheduledAt =
      nextStatus === BeatStatus.PUBLISHED
        ? dto.scheduledAt !== undefined
          ? dto.scheduledAt
          : existing.scheduledAt
        : null;
    const scheduledAt = this.validateScheduledAt(nextScheduledAt, nextStatus);
    const licenses = dto.licenses ?? existing.licenses;
    if (existing.exclusiveSoldAt && dto.licenses?.some((license) => license.enabled !== false)) {
      throw new BadRequestException('Este beat quedó bloqueado por una venta exclusiva.');
    }
    if (nextStatus === BeatStatus.PUBLISHED && !licenses.some((license) => license.enabled)) {
      throw new BadRequestException('Un beat publicado necesita al menos una licencia.');
    }
    const freeDownloadEnabled = dto.freeDownloadEnabled ?? existing.freeDownloadEnabled;
    const freeDownloadMode = dto.freeDownloadMode ?? existing.freeDownloadMode;
    this.assertFreeDownloadConfiguration(freeDownloadEnabled, freeDownloadMode, licenses);

    const assetIds = [dto.audioAssetId, dto.coverAssetId].filter((assetId): assetId is string =>
      Boolean(assetId),
    );
    let audioReady = existing.audioAsset.status === FileAssetStatus.READY;
    if (assetIds.length > 0) {
      const assets = await this.prisma.fileAsset.findMany({
        where: { ownerId, id: { in: assetIds }, status: FileAssetStatus.READY },
      });
      if (dto.audioAssetId) {
        const audio = assets.find((asset) => asset.id === dto.audioAssetId);
        if (!audio || audio.kind !== FileAssetKind.AUDIO)
          throw new BadRequestException('El audio debe estar subido y listo.');
        audioReady = true;
        const linkedAudio = await this.prisma.beat.findFirst({
          where: { audioAssetId: audio.id, id: { not: id } },
          select: { id: true },
        });
        if (linkedAudio) throw new BadRequestException('Ese audio ya está asociado a otro beat.');
      }
      if (dto.coverAssetId) {
        const cover = assets.find((asset) => asset.id === dto.coverAssetId);
        if (!cover || cover.kind !== FileAssetKind.IMAGE)
          throw new BadRequestException('La portada debe ser una imagen subida por vos.');
        const linkedCover = await this.prisma.beat.findFirst({
          where: { coverAssetId: cover.id, id: { not: id } },
          select: { id: true },
        });
        if (linkedCover) throw new BadRequestException('Esa portada ya está asociada a otro beat.');
      }
    }
    if (nextStatus === BeatStatus.PUBLISHED && !audioReady) {
      throw new BadRequestException(
        'El audio debe estar subido y listo antes de publicar el beat.',
      );
    }

    const updated = await this.prisma.$transaction(async (transaction) => {
      if (dto.licenses) {
        const nextTypes = dto.licenses.map((license) => license.type);
        for (const current of existing.licenses) {
          if (!nextTypes.includes(current.type) && current.enabled) {
            await transaction.beatLicense.update({
              where: { id: current.id },
              data: { enabled: false, version: { increment: 1 } },
            });
          }
        }
        for (const [index, license] of dto.licenses.entries()) {
          const current = existing.licenses.find((candidate) => candidate.type === license.type);
          const data = {
            type: license.type,
            name: license.name.trim(),
            priceCents: license.priceCents,
            deliveryFormat: license.deliveryFormat.trim(),
            maxStreams: license.maxStreams ?? null,
            maxDownloads: license.maxDownloads ?? null,
            maxVideos: license.maxVideos ?? null,
            commercialUse: license.commercialUse,
            exclusive: license.exclusive,
            includesStems: license.includesStems ?? current?.includesStems ?? false,
            terms: license.terms?.trim() || null,
            requiresCredit: license.requiresCredit ?? true,
            enabled: license.enabled ?? true,
            sortOrder: license.sortOrder ?? index,
            contractVersion: license.contractVersion?.trim() || current?.contractVersion || '1.0',
          };
          if (!current) {
            await transaction.beatLicense.create({ data: { beatId: id, ...data } });
          } else {
            const changed = this.licenseChanged(current, data);
            await transaction.beatLicense.update({
              where: { id: current.id },
              data: { ...data, version: changed ? { increment: 1 } : current.version },
            });
          }
        }
      }
      return transaction.beat.update({
        where: { id },
        data: {
          ...(dto.audioAssetId ? { audioAssetId: dto.audioAssetId } : {}),
          ...(dto.coverAssetId !== undefined ? { coverAssetId: dto.coverAssetId } : {}),
          ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description?.trim() || null }
            : {}),
          ...(dto.tags !== undefined
            ? {
                tags: [
                  ...new Set(
                    (dto.tags ?? []).map((tag) => tag.trim().toLowerCase()).filter(Boolean),
                  ),
                ],
              }
            : {}),
          ...(dto.genre !== undefined ? { genre: dto.genre?.trim() || null } : {}),
          ...(dto.mood !== undefined ? { mood: dto.mood?.trim() || null } : {}),
          ...(dto.bpm !== undefined ? { bpm: dto.bpm } : {}),
          ...(dto.musicalKey !== undefined ? { musicalKey: dto.musicalKey?.trim() || null } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          scheduledAt,
          ...(dto.freeDownloadEnabled !== undefined
            ? { freeDownloadEnabled: dto.freeDownloadEnabled }
            : {}),
          ...(dto.freeDownloadMode !== undefined ? { freeDownloadMode: dto.freeDownloadMode } : {}),
        },
        include: {
          licenses: { orderBy: { sortOrder: 'asc' } },
          audioAsset: true,
          coverAsset: true,
        },
      });
    });
    if (dto.licenses) {
      await this.prisma.auditLog.create({
        data: {
          userId: ownerId,
          action: 'BEAT_LICENSES_UPDATED',
          entityType: 'BEAT_LICENSE',
          entityId: id,
          metadata: {
            beatId: id,
            versions: updated.licenses.map((license) => ({
              type: license.type,
              version: license.version,
              contractVersion: license.contractVersion,
              enabled: license.enabled,
            })),
          },
        },
      });
    }
    return this.toView(updated);
  }

  private licenseChanged(
    current: BeatLicense,
    next: {
      type: BeatLicenseType;
      name: string;
      priceCents: number;
      deliveryFormat: string;
      maxStreams: number | null;
      maxDownloads: number | null;
      maxVideos: number | null;
      commercialUse: boolean;
      exclusive: boolean;
      includesStems: boolean;
      terms: string | null;
      requiresCredit: boolean;
      enabled: boolean;
      sortOrder: number;
      contractVersion: string;
    },
  ) {
    return (
      current.name !== next.name ||
      current.priceCents !== next.priceCents ||
      current.deliveryFormat !== next.deliveryFormat ||
      current.maxStreams !== next.maxStreams ||
      current.maxDownloads !== next.maxDownloads ||
      current.maxVideos !== next.maxVideos ||
      current.commercialUse !== next.commercialUse ||
      current.exclusive !== next.exclusive ||
      current.includesStems !== next.includesStems ||
      current.terms !== next.terms ||
      current.requiresCredit !== next.requiresCredit ||
      current.enabled !== next.enabled ||
      current.sortOrder !== next.sortOrder ||
      current.contractVersion !== next.contractVersion
    );
  }

  private async toView(beat: BeatWithAssets, publicPreview = false): Promise<BeatView> {
    const [audioUrl, imageUrl] = await Promise.all([
      publicPreview
        ? this.files.publicAudioPreview(beat.audioAsset).then((file) => file.audioUrl ?? '')
        : this.signedUrl(beat.audioAsset),
      beat.coverAsset ? this.signedUrl(beat.coverAsset) : Promise.resolve(null),
    ]);
    const licenses = beat.licenses.map((license): BeatLicenseView => ({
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
      includesStems: license.includesStems,
      terms: license.terms,
      requiresCredit: license.requiresCredit,
      enabled: license.enabled,
      sortOrder: license.sortOrder,
      version: license.version,
      contractVersion: license.contractVersion,
    }));
    const freeDownloadLicense =
      beat.freeDownloadEnabled && beat.freeDownloadMode === FreeDownloadMode.COMMERCIAL
        ? (licenses.find(
            (license) =>
              license.enabled &&
              license.priceCents === 0 &&
              license.commercialUse &&
              !license.exclusive,
          ) ?? null)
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
      scheduledAt: beat.scheduledAt?.toISOString() ?? null,
      freeDownloadEnabled: beat.freeDownloadEnabled,
      freeDownloadMode: beat.freeDownloadMode,
      exclusiveSoldAt: beat.exclusiveSoldAt?.toISOString() ?? null,
      likeCount: beat._count?.likes ?? 0,
      createdAt: beat.createdAt.toISOString(),
      updatedAt: beat.updatedAt.toISOString(),
      audio: {
        id: beat.audioAsset.id,
        originalName: publicPreview ? 'preview.mp3' : beat.audioAsset.originalName,
        extension: publicPreview ? 'mp3' : beat.audioAsset.extension,
        sizeBytes: publicPreview
          ? (beat.audioAsset.previewSizeBytes ?? 0)
          : beat.audioAsset.sizeBytes,
        audioUrl,
      },
      cover:
        beat.coverAsset && imageUrl
          ? { id: beat.coverAsset.id, originalName: beat.coverAsset.originalName, imageUrl }
          : null,
      licenses,
      freeDownloadLicense,
    };
  }

  private validateScheduledAt(
    scheduledAtInput: string | Date | null | undefined,
    status: BeatStatus,
  ): Date | null {
    if (scheduledAtInput === null || scheduledAtInput === undefined) return null;
    if (status !== BeatStatus.PUBLISHED) {
      throw new BadRequestException('Solo se puede programar la publicación de un beat.');
    }
    const scheduledAt =
      scheduledAtInput instanceof Date ? scheduledAtInput : new Date(scheduledAtInput);
    if (Number.isNaN(scheduledAt.getTime())) {
      throw new BadRequestException('La fecha de publicación programada no es válida.');
    }
    if (scheduledAt.getTime() < Date.now()) {
      throw new BadRequestException(
        'La fecha de publicación no puede ser anterior al momento actual.',
      );
    }
    return scheduledAt;
  }

  private assertFreeDownloadConfiguration(
    freeDownloadEnabled: boolean,
    freeDownloadMode: FreeDownloadMode,
    licenses: Array<
      Pick<BeatLicense, 'priceCents' | 'commercialUse' | 'exclusive'> & {
        enabled?: boolean;
      }
    >,
  ) {
    if (!freeDownloadEnabled || freeDownloadMode !== FreeDownloadMode.COMMERCIAL) return;
    const hasCommercialFreeLicense = licenses.some(
      (license) =>
        license.enabled !== false &&
        license.priceCents === 0 &&
        license.commercialUse &&
        !license.exclusive,
    );
    if (!hasCommercialFreeLicense) {
      throw new BadRequestException(
        'La descarga comercial gratuita necesita una licencia habilitada a USD 0, no exclusiva y con uso comercial.',
      );
    }
  }

  private async signedUrl(asset: FileAsset): Promise<string> {
    const endpoint = this.config.get<string>('r2.endpoint');
    const accessKeyId = this.config.get<string>('r2.accessKeyId');
    const secretAccessKey = this.config.get<string>('r2.secretAccessKey');
    const bucket = this.config.getOrThrow<string>('r2.bucket');
    if (!endpoint || !accessKeyId || !secretAccessKey)
      throw new BadRequestException('El almacenamiento R2 no está configurado.');
    return getSignedUrl(
      this.files.getClientForPresign(),
      new GetObjectCommand({ Bucket: bucket, Key: asset.objectKey }),
      { expiresIn: this.config.get<number>('r2.presignTtlSeconds') ?? 900 },
    );
  }
}
