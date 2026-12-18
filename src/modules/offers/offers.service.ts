import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DiscountType, FileAssetStatus, OfferStatus, Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { FilesService } from '../files/files.service';
import { IdentityService } from '../identity/identity.service';
import { CreateBundleDto } from './dto/create-bundle.dto';
import { UpdateBundleDto } from './dto/update-bundle.dto';
import { CreateCouponDto } from './dto/create-coupon.dto';
import { UpdateCouponDto } from './dto/update-coupon.dto';
import { CreateOfferDto } from './dto/create-offer.dto';
import { CreateOfferMessageDto } from './dto/create-offer-message.dto';
import { OfferResponseAction, RespondOfferDto } from './dto/respond-offer.dto';
import { NotificationsService } from '../notifications/notifications.service';

const offerInclude = {
  items: {
    orderBy: { sortOrder: 'asc' },
    include: { beat: { select: { id: true, title: true, status: true } } },
  },
} satisfies Prisma.ProducerBundleInclude;

const negotiationInclude = {
  buyer: { select: { id: true, displayName: true, email: true, username: true } },
  producer: { select: { id: true, displayName: true, username: true, email: true } },
  beat: { select: { id: true, title: true, ownerId: true } },
  license: {
    select: {
      id: true,
      type: true,
      name: true,
      priceCents: true,
      deliveryFormat: true,
      maxStreams: true,
      maxDownloads: true,
      maxVideos: true,
      commercialUse: true,
      exclusive: true,
      terms: true,
      requiresCredit: true,
    },
  },
  messages: {
    orderBy: { createdAt: 'asc' },
    include: {
      sender: { select: { id: true, displayName: true, role: true, avatarAsset: true } },
    },
  },
  order: { select: { id: true, status: true } },
} satisfies Prisma.OfferInclude;

@Injectable()
export class OffersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly identity?: IdentityService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  async createOffer(buyerId: string, dto: CreateOfferDto) {
    this.assertReadyProd();
    const now = new Date();
    const expiresAt = dto.expiresAt
      ? new Date(dto.expiresAt)
      : new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    if (expiresAt <= now || expiresAt > new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000))
      throw new BadRequestException('La oferta debe vencer entre hoy y los próximos 30 días.');
    const selection = await this.prisma.beatLicense.findFirst({
      where: {
        id: dto.licenseId,
        beatId: dto.beatId,
        enabled: true,
        beat: {
          status: 'PUBLISHED',
          OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }],
          owner: { isActive: true, role: UserRole.PRODUCER },
        },
      },
      include: {
        beat: {
          select: {
            id: true,
            title: true,
            ownerId: true,
            owner: { select: { displayName: true, email: true } },
          },
        },
      },
    });
    if (!selection) throw new NotFoundException('El beat o la licencia no están disponibles.');
    if (selection.beat.ownerId === buyerId)
      throw new BadRequestException('No podés ofertar sobre tu propio beat.');

    const offer = await this.prisma.offer.create({
      data: {
        buyerId,
        producerId: selection.beat.ownerId,
        beatId: selection.beat.id,
        licenseId: selection.id,
        amountCents: dto.amountCents,
        message: dto.message?.trim() || null,
        licenseSnapshot: this.makeLicenseSnapshot(selection),
        expiresAt,
        messages: {
          create: {
            senderId: buyerId,
            message: dto.message?.trim() || 'Oferta inicial',
            proposedAmountCents: dto.amountCents,
          },
        },
      },
      include: negotiationInclude,
    });
    await this.notify(
      selection.beat.ownerId,
      'OFFER_RECEIVED',
      'Recibiste una nueva oferta',
      `Alguien ofertó por "${selection.beat.title}".`,
      offer.id,
    );
    await this.sendOfferEmail(
      selection.beat.owner?.email,
      selection.beat.owner?.displayName,
      selection.beat.title,
      `Recibiste una nueva oferta para el beat "${selection.beat.title}".`,
      offer.id,
      'Recibiste una oferta nueva',
    );
    return this.serializeNegotiation(offer, buyerId);
  }

  async listNegotiations(userId: string, role: UserRole) {
    await this.expireOffers();
    const where = role === UserRole.PRODUCER ? { producerId: userId } : { buyerId: userId };
    const offers = await this.prisma.offer.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      include: negotiationInclude,
    });
    return Promise.all(offers.map((offer) => this.serializeNegotiation(offer, userId)));
  }

  async getNegotiation(userId: string, id: string) {
    await this.expireOffers();
    const offer = await this.prisma.offer.findFirst({
      where: { id, OR: [{ buyerId: userId }, { producerId: userId }] },
      include: negotiationInclude,
    });
    if (!offer) throw new NotFoundException('Oferta no encontrada.');
    return this.serializeNegotiation(offer, userId);
  }

  async respondToOffer(userId: string, id: string, dto: RespondOfferDto) {
    if (dto.action !== OfferResponseAction.REJECT) this.assertReadyProd();
    const offer = await this.prisma.offer.findFirst({
      where: { id, OR: [{ buyerId: userId }, { producerId: userId }] },
      include: negotiationInclude,
    });
    if (!offer) throw new NotFoundException('Oferta no encontrada.');
    if (offer.expiresAt && offer.expiresAt <= new Date()) {
      await this.prisma.offer.update({ where: { id }, data: { status: OfferStatus.EXPIRED } });
      throw new BadRequestException('La oferta ya venció.');
    }
    if (offer.status !== OfferStatus.PENDING && offer.status !== OfferStatus.COUNTERED)
      throw new BadRequestException('La oferta ya no admite respuestas.');
    const isProducer = offer.producerId === userId;
    if (
      dto.action === OfferResponseAction.ACCEPT &&
      !isProducer &&
      offer.status !== OfferStatus.COUNTERED
    )
      throw new BadRequestException('Solo podés aceptar una contraoferta del productor.');
    if (dto.action === OfferResponseAction.COUNTER && dto.amountCents === undefined)
      throw new BadRequestException('La contraoferta necesita un precio.');
    const lastProposal = [...offer.messages]
      .reverse()
      .find((item) => item.proposedAmountCents !== null);
    const proposerId = lastProposal?.senderId ?? offer.buyerId;
    if (dto.action !== OfferResponseAction.REJECT && proposerId === userId)
      throw new BadRequestException('Esperá la respuesta de la otra parte.');
    if (dto.action !== OfferResponseAction.COUNTER && dto.amountCents !== undefined)
      throw new BadRequestException('Solo una contraoferta puede modificar el precio.');
    const nextStatus =
      dto.action === OfferResponseAction.ACCEPT
        ? OfferStatus.ACCEPTED
        : dto.action === OfferResponseAction.REJECT
          ? OfferStatus.REJECTED
          : OfferStatus.COUNTERED;
    const amountCents =
      dto.action === OfferResponseAction.COUNTER ? dto.amountCents! : offer.amountCents;
    const message =
      dto.message?.trim() ||
      (dto.action === OfferResponseAction.ACCEPT
        ? 'Oferta aceptada.'
        : dto.action === OfferResponseAction.REJECT
          ? 'Oferta rechazada.'
          : 'Contraoferta enviada.');
    const updated = await this.prisma.$transaction(async (transaction) => {
      const changed = await transaction.offer.updateMany({
        where: { id, status: offer.status, revision: offer.revision },
        data: {
          status: nextStatus,
          revision: { increment: 1 },
          amountCents,
          acceptedAt: nextStatus === OfferStatus.ACCEPTED ? new Date() : undefined,
        },
      });
      if (changed.count !== 1)
        throw new BadRequestException(
          'La oferta cambió. Actualizá la conversación antes de responder.',
        );
      await transaction.offerMessage.create({
        data: { offerId: id, senderId: userId, message, proposedAmountCents: amountCents },
      });
      return transaction.offer.findUniqueOrThrow({ where: { id }, include: negotiationInclude });
    });
    const recipientId = isProducer ? offer.buyerId : offer.producerId;
    const notificationType =
      nextStatus === OfferStatus.ACCEPTED
        ? 'OFFER_ACCEPTED'
        : nextStatus === OfferStatus.REJECTED
          ? 'OFFER_REJECTED'
          : 'OFFER_COUNTERED';
    const notificationTitle =
      nextStatus === OfferStatus.ACCEPTED
        ? 'Oferta aceptada'
        : nextStatus === OfferStatus.REJECTED
          ? 'Oferta rechazada'
          : 'Recibiste una contraoferta';
    await this.notify(
      recipientId,
      notificationType,
      notificationTitle,
      `Hay una actualización en la oferta por "${offer.beat.title}".`,
      offer.id,
    );
    const recipient = isProducer ? offer.buyer : offer.producer;
    await this.sendOfferEmail(
      recipient.email,
      recipient.displayName,
      offer.beat.title,
      message,
      offer.id,
      `Respondieron a tu oferta por ${offer.beat.title}`,
    );
    return this.serializeNegotiation(updated, userId);
  }

  private assertReadyProd() {
    if (this.config?.get<string>('READY_PROD')?.trim().toLowerCase() !== 'true')
      throw new ServiceUnavailableException(
        'Las compras y conexiones de pago se habilitarán cuando la plataforma se lance oficialmente.',
      );
  }

  async addOfferMessage(userId: string, id: string, dto: CreateOfferMessageDto) {
    const offer = await this.prisma.offer.findFirst({
      where: { id, OR: [{ buyerId: userId }, { producerId: userId }] },
      include: {
        beat: { select: { title: true } },
        buyer: { select: { displayName: true, email: true } },
        producer: { select: { displayName: true, email: true } },
      },
    });
    if (!offer) throw new NotFoundException('Oferta no encontrada.');
    if (offer.status !== OfferStatus.PENDING && offer.status !== OfferStatus.COUNTERED)
      throw new BadRequestException('La conversación está cerrada.');
    if (offer.expiresAt && offer.expiresAt <= new Date())
      throw new BadRequestException('La oferta ya venció.');
    await this.prisma.offerMessage.create({
      data: { offerId: id, senderId: userId, message: dto.message.trim() },
    });
    const recipientId = offer.buyerId === userId ? offer.producerId : offer.buyerId;
    await this.notify(
      recipientId,
      'OFFER_MESSAGE',
      'Nuevo mensaje en una oferta',
      `Hay un nuevo mensaje sobre "${offer.beat.title}".`,
      id,
    );
    const recipient = offer.buyerId === userId ? offer.producer : offer.buyer;
    await this.sendOfferEmail(
      recipient.email,
      recipient.displayName,
      offer.beat.title,
      dto.message.trim(),
      id,
      `Nuevo mensaje sobre ${offer.beat.title}`,
    );
    return this.getNegotiation(userId, id);
  }

  private async sendOfferEmail(
    email: string | undefined,
    recipientName: string | undefined,
    beatTitle: string,
    message: string,
    offerId: string,
    subject: string,
  ) {
    if (!this.identity || !email || !recipientName) return;
    const backofficeUrl =
      this.config?.get<string>('app.backofficeUrl') ?? 'https://admin.mundosonoro.com';
    const offerUrl = `${backofficeUrl.replace(/\/$/, '')}/offers?offerId=${encodeURIComponent(offerId)}`;
    await this.identity.sendOfferNotificationEmail(
      email,
      recipientName,
      beatTitle,
      message,
      offerUrl,
      subject,
    );
  }

  private async expireOffers() {
    await this.prisma.offer.updateMany({
      where: {
        status: { in: [OfferStatus.PENDING, OfferStatus.COUNTERED] },
        expiresAt: { lt: new Date() },
      },
      data: { status: OfferStatus.EXPIRED },
    });
  }

  private async notify(
    userId: string,
    type:
      'OFFER_RECEIVED' | 'OFFER_COUNTERED' | 'OFFER_ACCEPTED' | 'OFFER_REJECTED' | 'OFFER_MESSAGE',
    title: string,
    message: string,
    entityId: string,
  ) {
    await this.notifications.create({ userId, type, title, message, entityId });
  }

  private async serializeNegotiation(
    offer: Prisma.OfferGetPayload<{ include: typeof negotiationInclude }>,
    viewerId: string,
  ) {
    const snapshot = this.readLicenseSnapshot(offer.licenseSnapshot, offer.license);
    const messages = await Promise.all(
      offer.messages.map(async (item) => {
        const avatar =
          item.sender.avatarAsset?.status === FileAssetStatus.READY
            ? await this.files.withUrl(item.sender.avatarAsset)
            : null;
        return {
          id: item.id,
          message: item.message,
          proposedAmountCents: item.proposedAmountCents,
          createdAt: item.createdAt.toISOString(),
          sender: {
            id: item.sender.id,
            displayName: item.sender.displayName,
            role: item.sender.role,
            avatarUrl: avatar?.imageUrl ?? null,
          },
        };
      }),
    );
    return {
      id: offer.id,
      status: offer.status,
      amountCents: offer.amountCents,
      awaitingUserId:
        ([...offer.messages].reverse().find((item) => item.proposedAmountCents !== null)
          ?.senderId ?? offer.buyerId) === offer.buyerId
          ? offer.producerId
          : offer.buyerId,
      originalPriceCents: snapshot.priceCents,
      message: offer.message,
      expiresAt: offer.expiresAt?.toISOString() ?? null,
      acceptedAt: offer.acceptedAt?.toISOString() ?? null,
      createdAt: offer.createdAt.toISOString(),
      updatedAt: offer.updatedAt.toISOString(),
      buyer: {
        id: offer.buyer.id,
        displayName: offer.buyer.displayName,
        username: offer.buyer.username,
        email: offer.buyer.id === viewerId ? offer.buyer.email : null,
      },
      producer: offer.producer,
      beat: offer.beat,
      license: snapshot,
      order: offer.order,
      messages,
    };
  }

  private makeLicenseSnapshot(license: {
    type: string;
    name: string;
    priceCents: number;
    deliveryFormat: string;
    maxStreams: number | null;
    maxDownloads: number | null;
    maxVideos: number | null;
    commercialUse: boolean;
    exclusive: boolean;
    terms: string | null;
    requiresCredit: boolean;
  }) {
    return {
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
    };
  }

  private readLicenseSnapshot(
    snapshotValue: Prisma.JsonValue,
    current: {
      id: string;
      type: string;
      name: string;
      priceCents: number;
      deliveryFormat: string;
      maxStreams: number | null;
      maxDownloads: number | null;
      maxVideos: number | null;
      commercialUse: boolean;
      exclusive: boolean;
      terms: string | null;
      requiresCredit: boolean;
    },
  ) {
    const snapshot =
      snapshotValue && typeof snapshotValue === 'object' && !Array.isArray(snapshotValue)
        ? (snapshotValue as Record<string, unknown>)
        : {};
    return {
      id: current.id,
      type: String(snapshot.type ?? current.type),
      name: String(snapshot.name ?? current.name),
      priceCents: Number(snapshot.priceCents ?? current.priceCents),
      deliveryFormat: String(snapshot.deliveryFormat ?? current.deliveryFormat),
      maxStreams:
        typeof snapshot.maxStreams === 'number' ? snapshot.maxStreams : current.maxStreams,
      maxDownloads:
        typeof snapshot.maxDownloads === 'number' ? snapshot.maxDownloads : current.maxDownloads,
      maxVideos: typeof snapshot.maxVideos === 'number' ? snapshot.maxVideos : current.maxVideos,
      commercialUse:
        typeof snapshot.commercialUse === 'boolean'
          ? snapshot.commercialUse
          : current.commercialUse,
      exclusive: typeof snapshot.exclusive === 'boolean' ? snapshot.exclusive : current.exclusive,
      terms: typeof snapshot.terms === 'string' ? snapshot.terms : current.terms,
      requiresCredit:
        typeof snapshot.requiresCredit === 'boolean'
          ? snapshot.requiresCredit
          : current.requiresCredit,
    };
  }

  async listBundles(ownerId: string) {
    return this.prisma.producerBundle.findMany({
      where: { ownerId },
      orderBy: { createdAt: 'desc' },
      include: offerInclude,
    });
  }

  async createBundle(ownerId: string, dto: CreateBundleDto) {
    const beatIds = [...new Set(dto.beatIds)];
    const beats = await this.prisma.beat.findMany({
      where: { id: { in: beatIds }, ownerId, status: 'PUBLISHED' },
      include: { licenses: { where: { type: dto.licenseType, enabled: true } } },
    });
    if (beats.length !== beatIds.length)
      throw new BadRequestException(
        'Todos los beats deben ser publicados y pertenecer al productor.',
      );
    if (beats.some((beat) => beat.licenses.length === 0))
      throw new BadRequestException(
        'Cada beat debe tener activa la licencia elegida para el paquete.',
      );
    if (dto.expiresAt && dto.startsAt && new Date(dto.expiresAt) <= new Date(dto.startsAt))
      throw new BadRequestException('La fecha de fin debe ser posterior a la fecha de inicio.');
    return this.prisma.producerBundle.create({
      data: {
        ownerId,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        licenseType: dto.licenseType,
        priceCents: dto.priceCents,
        startsAt: dto.startsAt ? new Date(dto.startsAt) : null,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
        items: { create: beatIds.map((beatId, sortOrder) => ({ beatId, sortOrder })) },
      },
      include: offerInclude,
    });
  }

  async updateBundle(ownerId: string, id: string, dto: UpdateBundleDto) {
    const existing = await this.prisma.producerBundle.findFirst({
      where: { id, ownerId },
      include: { items: true },
    });
    if (!existing) throw new NotFoundException('Paquete no encontrado.');
    const nextBeatIds = dto.beatIds
      ? [...new Set(dto.beatIds)]
      : existing.items.map((item) => item.beatId);
    const nextLicenseType = dto.licenseType ?? existing.licenseType;
    if (dto.beatIds || dto.licenseType) {
      const beats = await this.prisma.beat.findMany({
        where: { id: { in: nextBeatIds }, ownerId, status: 'PUBLISHED' },
        include: { licenses: { where: { type: nextLicenseType, enabled: true } } },
      });
      if (beats.length !== nextBeatIds.length || beats.some((beat) => beat.licenses.length === 0))
        throw new BadRequestException(
          'Los beats del paquete deben estar publicados y tener la licencia elegida activa.',
        );
    }
    const startsAt =
      dto.startsAt === undefined ? existing.startsAt : dto.startsAt ? new Date(dto.startsAt) : null;
    const expiresAt =
      dto.expiresAt === undefined
        ? existing.expiresAt
        : dto.expiresAt
          ? new Date(dto.expiresAt)
          : null;
    if (startsAt && expiresAt && expiresAt <= startsAt)
      throw new BadRequestException('La fecha de fin debe ser posterior a la fecha de inicio.');
    return this.prisma.$transaction(async (tx) => {
      if (dto.beatIds) await tx.producerBundleItem.deleteMany({ where: { bundleId: id } });
      return tx.producerBundle.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          description: dto.description?.trim(),
          licenseType: dto.licenseType,
          priceCents: dto.priceCents,
          active: dto.active,
          startsAt,
          expiresAt,
          ...(dto.beatIds
            ? { items: { create: nextBeatIds.map((beatId, sortOrder) => ({ beatId, sortOrder })) } }
            : {}),
        },
        include: offerInclude,
      });
    });
  }

  async deleteBundle(ownerId: string, id: string) {
    const result = await this.prisma.producerBundle.deleteMany({ where: { id, ownerId } });
    if (result.count === 0) throw new NotFoundException('Paquete no encontrado.');
    return { deleted: true };
  }

  async listCoupons(ownerId: string) {
    return this.prisma.coupon.findMany({
      where: { ownerId },
      orderBy: { createdAt: 'desc' },
      include: { beats: { include: { beat: { select: { id: true, title: true } } } } },
    });
  }

  async createCoupon(ownerId: string, dto: CreateCouponDto) {
    this.assertDiscount(dto.discountType, dto.discountValue);
    const beatIds = [...new Set(dto.beatIds ?? [])];
    if (beatIds.length) await this.assertOwnedBeats(ownerId, beatIds);
    return this.prisma.coupon.create({
      data: {
        ownerId,
        code: dto.code.trim().toUpperCase(),
        description: dto.description?.trim() || null,
        discountType: dto.discountType,
        discountValue: dto.discountValue,
        minimumAmountCents: dto.minimumAmountCents ?? 0,
        maxRedemptions: dto.maxRedemptions ?? null,
        startsAt: dto.startsAt ? new Date(dto.startsAt) : null,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
        beats: { create: beatIds.map((beatId) => ({ beatId })) },
      },
      include: { beats: { include: { beat: { select: { id: true, title: true } } } } },
    });
  }

  async updateCoupon(ownerId: string, id: string, dto: UpdateCouponDto) {
    const existing = await this.prisma.coupon.findFirst({
      where: { id, ownerId },
      include: { beats: true },
    });
    if (!existing) throw new NotFoundException('Cupón no encontrado.');
    const type = dto.discountType ?? existing.discountType;
    const value = dto.discountValue ?? existing.discountValue;
    this.assertDiscount(type, value);
    const beatIds = dto.beatIds
      ? [...new Set(dto.beatIds)]
      : existing.beats.map((item) => item.beatId);
    if (dto.beatIds?.length) await this.assertOwnedBeats(ownerId, beatIds);
    return this.prisma.$transaction(async (tx) => {
      if (dto.beatIds) await tx.couponBeat.deleteMany({ where: { couponId: id } });
      return tx.coupon.update({
        where: { id },
        data: {
          code: dto.code?.trim().toUpperCase(),
          description: dto.description?.trim(),
          discountType: dto.discountType,
          discountValue: dto.discountValue,
          minimumAmountCents: dto.minimumAmountCents,
          maxRedemptions: dto.maxRedemptions,
          active: dto.active,
          startsAt:
            dto.startsAt === undefined ? undefined : dto.startsAt ? new Date(dto.startsAt) : null,
          expiresAt:
            dto.expiresAt === undefined
              ? undefined
              : dto.expiresAt
                ? new Date(dto.expiresAt)
                : null,
          ...(dto.beatIds ? { beats: { create: beatIds.map((beatId) => ({ beatId })) } } : {}),
        },
        include: { beats: { include: { beat: { select: { id: true, title: true } } } } },
      });
    });
  }

  async deleteCoupon(ownerId: string, id: string) {
    const result = await this.prisma.coupon.deleteMany({ where: { id, ownerId } });
    if (result.count === 0) throw new NotFoundException('Cupón no encontrado.');
    return { deleted: true };
  }

  private assertDiscount(type: DiscountType, value: number) {
    if (type === DiscountType.PERCENTAGE && value > 100)
      throw new BadRequestException('El porcentaje del cupón debe estar entre 1 y 100.');
  }

  private async assertOwnedBeats(ownerId: string, beatIds: string[]) {
    const count = await this.prisma.beat.count({
      where: { ownerId, id: { in: beatIds }, status: 'PUBLISHED' },
    });
    if (count !== beatIds.length)
      throw new BadRequestException('Solo podés asociar beats publicados de tu catálogo.');
  }
}
