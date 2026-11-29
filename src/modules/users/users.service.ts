import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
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
  ) {}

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

  async listProducers(query: { q?: string; page?: number; pageSize?: number } = {}) {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(50, Math.max(1, query.pageSize ?? 10));
    const search = query.q?.trim().slice(0, 120);
    const where: Prisma.UserWhereInput = {
      isActive: true,
      role: UserRole.PRODUCER,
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
          createdAt: true,
          producerSubscription: {
            select: { freeAccessEndsAt: true },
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
        publishedBeatCount: producer._count.beats,
        isFree: Boolean(
          producer.producerSubscription?.freeAccessEndsAt &&
          producer.producerSubscription.freeAccessEndsAt > new Date(),
        ),
        freeAccessEndsAt: producer.producerSubscription?.freeAccessEndsAt?.toISOString() ?? null,
        createdAt: producer.createdAt.toISOString(),
      })),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  async grantFreeAccess(actorId: string, userId: string, months: number) {
    const producer = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });
    if (!producer) throw new NotFoundException('Usuario no encontrado.');
    if (producer.role !== UserRole.PRODUCER) {
      throw new BadRequestException('Solo podés asignar pases gratis a productores.');
    }

    const subscription = await this.subscriptions.ensureForProducer(userId);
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
      },
    });
    await this.recordAudit(actorId, 'PRODUCER_FREE_ACCESS_GRANTED', userId, {
      months,
      freeAccessEndsAt: freeAccessEndsAt.toISOString(),
    });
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
      data: { freeAccessEndsAt: null, status: nextStatus },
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
        ...(dto.paypalEmail !== undefined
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
