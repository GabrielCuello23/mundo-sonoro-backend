import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, ProducerSubscriptionStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { IdentityService } from '../identity/identity.service';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { FilesService } from '../files/files.service';
import { FileAssetKind, FileAssetStatus } from '@prisma/client';
import { createReferralCode } from '../rewards/reward-code';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: IdentityService,
    private readonly subscriptions: SubscriptionsService,
    private readonly files: FilesService,
    private readonly config: ConfigService,
  ) {}

  async getSavedSearches(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { savedSearches: true },
    });
    return user.savedSearches;
  }

  async saveSearches(
    userId: string,
    searches: Array<{ id: string; label: string; query: string; genre: string; createdAt: string }>,
  ) {
    await this.prisma.user.update({ where: { id: userId }, data: { savedSearches: searches } });
    return searches;
  }

  async listUsers(query: { q?: string; page?: number; pageSize?: number } = {}) {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(50, Math.max(1, query.pageSize ?? 10));
    const search = query.q?.trim().slice(0, 120);
    const where: Prisma.UserWhereInput = search
      ? {
          OR: [
            { email: { contains: search, mode: 'insensitive' } },
            { username: { contains: search, mode: 'insensitive' } },
            { displayName: { contains: search, mode: 'insensitive' } },
            { storeName: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {};
    const [total, users, allUserCount, producerCount, activeCount] = await this.prisma.$transaction(
      [
        this.prisma.user.count({ where }),
        this.prisma.user.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: {
            id: true,
            email: true,
            username: true,
            displayName: true,
            storeName: true,
            socialLinks: true,
            role: true,
            isActive: true,
            createdAt: true,
          },
        }),
        this.prisma.user.count(),
        this.prisma.user.count({ where: { role: UserRole.PRODUCER } }),
        this.prisma.user.count({ where: { isActive: true } }),
      ],
    );
    return {
      items: users.map((user) => ({ ...user, createdAt: user.createdAt.toISOString() })),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      summary: {
        total: allUserCount,
        producers: producerCount,
        active: activeCount,
      },
    };
  }

  async updateRole(actorId: string, userId: string, role: UserRole) {
    if (actorId === userId && role !== UserRole.SUPERADMIN) {
      throw new BadRequestException('No podés quitarte tu propio acceso de superadmin.');
    }

    const existing = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, referralCode: true },
    });
    if (!existing) throw new NotFoundException('Usuario no encontrado.');
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        role,
        ...(role === UserRole.PRODUCER && !existing.referralCode
          ? { referralCode: createReferralCode() }
          : {}),
      },
      select: {
        id: true,
        email: true,
        username: true,
        displayName: true,
        storeName: true,
        socialLinks: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
    });
    await this.recordAudit(actorId, 'USER_ROLE_UPDATED', userId, {
      previousRole: existing.role,
      nextRole: role,
    });
    if (role === UserRole.PRODUCER) await this.subscriptions.ensureForProducer(userId);
    return { ...user, createdAt: user.createdAt.toISOString() };
  }

  async updateStatus(actorId: string, userId: string, isActive: boolean) {
    if (actorId === userId && !isActive) {
      throw new BadRequestException('No podés bloquear tu propia cuenta.');
    }

    const existing = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, isActive: true },
    });
    if (!existing) throw new NotFoundException('Usuario no encontrado.');

    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { isActive },
      select: {
        id: true,
        email: true,
        username: true,
        displayName: true,
        storeName: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
    });
    await this.recordAudit(actorId, 'USER_STATUS_UPDATED', userId, {
      previousIsActive: existing.isActive,
      nextIsActive: isActive,
    });
    return { ...user, createdAt: user.createdAt.toISOString() };
  }

  async listProducers(
    query: {
      q?: string;
      page?: number;
      pageSize?: number;
      paymentSource?: 'all' | 'paid' | 'code' | 'free' | 'unpaid';
      emailVerification?: 'all' | 'verified' | 'unverified';
    } = {},
  ) {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(50, Math.max(1, query.pageSize ?? 10));
    const search = query.q?.trim().slice(0, 120);
    const now = new Date();
    const activeSubscription: Prisma.ProducerSubscriptionWhereInput = {
      status: ProducerSubscriptionStatus.ACTIVE,
      currentPeriodEndsAt: { gt: now },
    };
    const paidSubscription: Prisma.ProducerSubscriptionWhereInput = {
      ...activeSubscription,
      lastPaymentStatus: { not: 'free_ticket' },
      OR: [{ freeAccessEndsAt: null }, { freeAccessEndsAt: { lte: now } }],
    };
    const codeSubscription: Prisma.ProducerSubscriptionWhereInput = {
      ...activeSubscription,
      lastPaymentStatus: 'free_ticket',
    };
    const freeAccessSubscription: Prisma.ProducerSubscriptionWhereInput = {
      ...activeSubscription,
      freeAccessEndsAt: { gt: now },
      OR: [{ lastPaymentStatus: null }, { lastPaymentStatus: { not: 'free_ticket' } }],
    };
    const where: Prisma.UserWhereInput = {
      isActive: true,
      role: UserRole.PRODUCER,
      ...(query.emailVerification === 'verified' ? { emailVerifiedAt: { not: null } } : {}),
      ...(query.emailVerification === 'unverified' ? { emailVerifiedAt: null } : {}),
      ...(query.paymentSource === 'paid' ? { producerSubscription: { is: paidSubscription } } : {}),
      ...(query.paymentSource === 'code' ? { producerSubscription: { is: codeSubscription } } : {}),
      ...(query.paymentSource === 'free'
        ? { producerSubscription: { is: freeAccessSubscription } }
        : {}),
      ...(query.paymentSource === 'unpaid'
        ? {
            NOT: [
              { producerSubscription: { is: paidSubscription } },
              { producerSubscription: { is: codeSubscription } },
              { producerSubscription: { is: freeAccessSubscription } },
            ],
          }
        : {}),
      ...(search
        ? {
            OR: [
              { email: { contains: search, mode: 'insensitive' } },
              { username: { contains: search, mode: 'insensitive' } },
              { displayName: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [total, producers] = await this.prisma.$transaction([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          username: true,
          displayName: true,
          email: true,
          emailVerifiedAt: true,
          createdAt: true,
          producerSubscription: {
            select: {
              status: true,
              plan: true,
              lastPaymentStatus: true,
              currentPeriodEndsAt: true,
              freeAccessEndsAt: true,
            },
          },
          _count: { select: { beats: { where: { status: 'PUBLISHED' } } } },
        },
      }),
    ]);
    return {
      items: producers.map((producer) => ({
        id: producer.id,
        username: producer.username ?? this.identity.slugify(producer.displayName),
        displayName: producer.displayName,
        email: producer.email,
        emailVerified: Boolean(producer.emailVerifiedAt),
        publishedBeatCount: producer._count.beats,
        isFree: Boolean(
          producer.producerSubscription?.freeAccessEndsAt &&
          producer.producerSubscription.freeAccessEndsAt > new Date(),
        ),
        freeAccessEndsAt: producer.producerSubscription?.freeAccessEndsAt?.toISOString() ?? null,
        subscriptionPlan: producer.producerSubscription?.plan ?? null,
        paymentSource:
          producer.producerSubscription?.freeAccessEndsAt &&
          producer.producerSubscription.freeAccessEndsAt > now
            ? producer.producerSubscription.lastPaymentStatus === 'free_ticket'
              ? 'code'
              : 'free'
            : producer.producerSubscription?.status === ProducerSubscriptionStatus.ACTIVE &&
                producer.producerSubscription.currentPeriodEndsAt &&
                producer.producerSubscription.currentPeriodEndsAt > now &&
                (!producer.producerSubscription.freeAccessEndsAt ||
                  producer.producerSubscription.freeAccessEndsAt <= now)
              ? 'paid'
              : 'unpaid',
        createdAt: producer.createdAt.toISOString(),
      })),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  async getProducerAnalytics() {
    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth() - 5, 1);
    const [producers, activePaid, activeCodes, activeFreeAccess, activeTrials, publishedProducers] =
      await this.prisma.$transaction([
        this.prisma.user.findMany({
          where: { role: UserRole.PRODUCER, isActive: true },
          select: {
            createdAt: true,
            emailVerifiedAt: true,
            producerSubscription: {
              select: {
                status: true,
                plan: true,
                lastPaymentStatus: true,
                currentPeriodEndsAt: true,
                freeAccessEndsAt: true,
              },
            },
          },
        }),
        this.prisma.user.count({
          where: {
            role: UserRole.PRODUCER,
            isActive: true,
            producerSubscription: {
              is: {
                status: ProducerSubscriptionStatus.ACTIVE,
                currentPeriodEndsAt: { gt: now },
                lastPaymentStatus: { not: 'free_ticket' },
                OR: [{ freeAccessEndsAt: null }, { freeAccessEndsAt: { lte: now } }],
              },
            },
          },
        }),
        this.prisma.user.count({
          where: {
            role: UserRole.PRODUCER,
            isActive: true,
            producerSubscription: {
              is: {
                status: ProducerSubscriptionStatus.ACTIVE,
                currentPeriodEndsAt: { gt: now },
                lastPaymentStatus: 'free_ticket',
              },
            },
          },
        }),
        this.prisma.user.count({
          where: {
            role: UserRole.PRODUCER,
            isActive: true,
            producerSubscription: {
              is: {
                status: ProducerSubscriptionStatus.ACTIVE,
                freeAccessEndsAt: { gt: now },
                OR: [{ lastPaymentStatus: null }, { lastPaymentStatus: { not: 'free_ticket' } }],
              },
            },
          },
        }),
        this.prisma.user.count({
          where: {
            role: UserRole.PRODUCER,
            isActive: true,
            producerSubscription: {
              is: { status: ProducerSubscriptionStatus.TRIAL, trialEndsAt: { gt: now } },
            },
          },
        }),
        this.prisma.user.count({
          where: {
            role: UserRole.PRODUCER,
            isActive: true,
            beats: { some: { status: 'PUBLISHED' } },
          },
        }),
      ]);
    const monthlyRegistrations = Array.from({ length: 6 }, (_, index) => {
      const month = new Date(now.getFullYear(), now.getMonth() - 5 + index, 1);
      return { month: month.toISOString(), count: 0 };
    });
    for (const producer of producers) {
      if (producer.createdAt >= periodStart) {
        const index =
          (producer.createdAt.getFullYear() - periodStart.getFullYear()) * 12 +
          producer.createdAt.getMonth() -
          periodStart.getMonth();
        if (monthlyRegistrations[index]) monthlyRegistrations[index].count += 1;
      }
    }
    return {
      total: producers.length,
      verified: producers.filter((producer) => producer.emailVerifiedAt).length,
      unverified: producers.filter((producer) => !producer.emailVerifiedAt).length,
      activePaid,
      activeCodes,
      activeFreeAccess,
      activeTrials,
      publishedProducers,
      plans: {
        monthly: producers.filter((producer) => producer.producerSubscription?.plan === 'MONTHLY')
          .length,
        pro: producers.filter((producer) => producer.producerSubscription?.plan === 'PRO').length,
      },
      monthlyRegistrations,
      updatedAt: now.toISOString(),
    };
  }

  async grantFreeAccess(actorId: string, userId: string, months: number) {
    const producer = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, email: true, displayName: true },
    });
    if (!producer) throw new NotFoundException('Usuario no encontrado.');
    if (producer.role !== UserRole.PRODUCER) {
      throw new BadRequestException('Solo podés asignar pases gratis a productores.');
    }

    const subscription = await this.subscriptions.ensureForProducer(userId);
    const freeAccessBeatLimit = await this.subscriptions.getFreeAccessBeatLimit();
    const now = new Date();
    const baseDate =
      subscription.freeAccessEndsAt && subscription.freeAccessEndsAt > now
        ? subscription.freeAccessEndsAt
        : now;
    const freeAccessEndsAt = new Date(baseDate);
    freeAccessEndsAt.setMonth(freeAccessEndsAt.getMonth() + months);

    await this.prisma.producerSubscription.update({
      where: { userId },
      data: {
        status: ProducerSubscriptionStatus.ACTIVE,
        trialEndsAt: now,
        freeAccessEndsAt,
        freeAccessBeatLimit,
      },
    });
    await this.recordAudit(actorId, 'PRODUCER_FREE_ACCESS_GRANTED', userId, {
      months,
      freeAccessEndsAt: freeAccessEndsAt.toISOString(),
    });
    await this.identity.sendFreeAccessGrantedEmail(
      producer.email,
      producer.displayName,
      months,
      freeAccessEndsAt,
    );
    return { userId, isFree: true, freeAccessEndsAt: freeAccessEndsAt.toISOString() };
  }

  async revokeFreeAccess(actorId: string, userId: string) {
    const producer = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });
    if (!producer) throw new NotFoundException('Usuario no encontrado.');
    if (producer.role !== UserRole.PRODUCER) {
      throw new BadRequestException('Solo podés quitar pases gratis a productores.');
    }

    const subscription = await this.subscriptions.ensureForProducer(userId);
    const now = new Date();
    const nextStatus =
      subscription.currentPeriodEndsAt && subscription.currentPeriodEndsAt > now
        ? ProducerSubscriptionStatus.ACTIVE
        : ProducerSubscriptionStatus.EXPIRED;
    await this.prisma.producerSubscription.update({
      where: { userId },
      data: { freeAccessEndsAt: null, freeAccessBeatLimit: null, status: nextStatus },
    });
    await this.recordAudit(actorId, 'PRODUCER_FREE_ACCESS_REVOKED', userId, {
      previousFreeAccessEndsAt: subscription.freeAccessEndsAt?.toISOString() ?? null,
    });
    return { userId, isFree: false, freeAccessEndsAt: null };
  }

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        username: true,
        displayName: true,
        storeName: true,
        bio: true,
        socialLinks: true,
        publicContactEmail: true,
        paypalEmail: true,
        emailVerifiedAt: true,
        avatarAsset: true,
        role: true,
        musicPreferences: true,
        surpriseMe: true,
        createdAt: true,
      },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado.');
    const { avatarAsset, emailVerifiedAt, ...profile } = user;
    const avatar =
      avatarAsset?.status === FileAssetStatus.READY ? await this.files.withUrl(avatarAsset) : null;
    return {
      ...profile,
      avatarUrl: avatar?.imageUrl ?? null,
      emailVerified: Boolean(emailVerifiedAt),
      createdAt: user.createdAt.toISOString(),
    };
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const username = dto.username?.trim().toLowerCase();
    if (username) {
      const existing = await this.prisma.user.findUnique({ where: { username } });
      if (existing && existing.id !== userId)
        throw new BadRequestException('Ese nombre de usuario ya está ocupado.');
    }
    if (dto.avatarAssetId !== undefined && dto.avatarAssetId !== null) {
      const avatar = await this.prisma.fileAsset.findFirst({
        where: {
          id: dto.avatarAssetId,
          ownerId: userId,
          kind: FileAssetKind.IMAGE,
          status: FileAssetStatus.READY,
        },
      });
      if (!avatar) throw new BadRequestException('La imagen de avatar no está disponible.');
    }
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(dto.displayName !== undefined ? { displayName: dto.displayName.trim() } : {}),
        ...(dto.username !== undefined ? { username: username || null } : {}),
        ...(dto.storeName !== undefined ? { storeName: dto.storeName.trim() || null } : {}),
        ...(dto.bio !== undefined ? { bio: dto.bio.trim() || null } : {}),
        ...(dto.socialLinks !== undefined
          ? { socialLinks: this.normalizeSocialLinks(dto.socialLinks) }
          : {}),
        ...(dto.publicContactEmail !== undefined
          ? { publicContactEmail: dto.publicContactEmail.trim().toLowerCase() || null }
          : {}),
        ...(dto.paypalEmail !== undefined &&
        this.config.get<string>('READY_PROD')?.trim().toLowerCase() === 'true'
          ? { paypalEmail: dto.paypalEmail.trim().toLowerCase() || null }
          : {}),
        ...(dto.avatarAssetId !== undefined ? { avatarAssetId: dto.avatarAssetId } : {}),
        ...(dto.musicPreferences !== undefined
          ? {
              musicPreferences: [
                ...new Set(
                  dto.musicPreferences.map((preference) => preference.trim()).filter(Boolean),
                ),
              ].slice(0, 12),
            }
          : {}),
        ...(dto.surpriseMe !== undefined ? { surpriseMe: dto.surpriseMe } : {}),
      },
      select: {
        id: true,
        email: true,
        username: true,
        displayName: true,
        storeName: true,
        bio: true,
        socialLinks: true,
        publicContactEmail: true,
        paypalEmail: true,
        emailVerifiedAt: true,
        avatarAsset: true,
        role: true,
        musicPreferences: true,
        surpriseMe: true,
        createdAt: true,
      },
    });
    const { avatarAsset, emailVerifiedAt, ...profile } = user;
    const avatar =
      avatarAsset?.status === FileAssetStatus.READY ? await this.files.withUrl(avatarAsset) : null;
    return {
      ...profile,
      avatarUrl: avatar?.imageUrl ?? null,
      emailVerified: Boolean(emailVerifiedAt),
      createdAt: user.createdAt.toISOString(),
    };
  }

  private recordAudit(actorId: string, action: string, entityId: string, metadata: object) {
    return this.prisma.auditLog.create({
      data: {
        userId: actorId,
        action,
        entityType: 'USER',
        entityId,
        metadata,
      },
    });
  }

  private normalizeSocialLinks(links: Record<string, string>) {
    const normalized: Record<string, string> = {};
    for (const [rawLabel, rawUrl] of Object.entries(links).slice(0, 20)) {
      const label = rawLabel.trim().slice(0, 40);
      const url = rawUrl.trim();
      if (!label || !url) continue;
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        throw new BadRequestException(`El link de ${label} no es válido.`);
      }
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new BadRequestException(`El link de ${label} debe comenzar con http:// o https://.`);
      }
      normalized[label] = parsed.toString();
    }
    return normalized;
  }
}
