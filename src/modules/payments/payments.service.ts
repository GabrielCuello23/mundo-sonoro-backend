import {
  lockCheckoutBeats,
  reserveExclusiveBeats,
  canApplyPaymentStatus,
  isDefinitiveProviderFailure,
} from './checkout-integrity';
import { Optional } from '@nestjs/common';
import { ReceiptQueueService } from './receipt-queue.service';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BeatStatus,
  BeatLicenseType,
  DigitalProductStatus,
  DigitalPurchaseStatus,
  DigitalProductVisibility,
  SoundKitLicenseKind,
  DiscountType,
  OrderStatus,
  OfferStatus,
  PaymentProvider,
  PaymentStatus,
  ProducerPlan,
  PurchaseContractStatus,
  Prisma,
  ServiceOrderStatus,
  UserRole,
} from '@prisma/client';
import {
  MercadoPagoConfig,
  Order as MercadoPagoOrder,
  Payment as MercadoPagoPayment,
} from 'mercadopago';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import {
  matchesPurchaseAccessToken,
  purchaseTokenExpiry,
} from '../../common/services/purchase-access-token';
import { CreateMercadoPagoPaymentDto } from './dto/create-mercadopago-payment.dto';
import { CreateSubscriptionPaymentDto } from './dto/create-subscription-payment.dto';
import { CreateSubscriptionOrderDto } from './dto/create-subscription-order.dto';
import { QuotePaymentDto } from './dto/quote-payment.dto';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { RewardsService } from '../rewards/rewards.service';

type MercadoPagoWebhook = { type?: string; data?: { id?: string | number } };
type MercadoPagoPaymentResponse = Omit<
  Awaited<ReturnType<MercadoPagoPayment['get']>>,
  'api_response'
>;
type MercadoPagoOAuthResponse = {
  access_token?: string;
  refresh_token?: string;
  user_id?: number;
  expires_in?: number;
  public_key?: string;
};

type PurchaseLine = {
  beatId: string;
  licenseId: string;
  title: string;
  licenseName: string;
  priceCents: number;
  deliveryFormat: string;
  maxStreams: number | null;
  maxDownloads: number | null;
  maxVideos: number | null;
  commercialUse: boolean;
  exclusive: boolean;
  includesStems: boolean;
  requiresCredit: boolean;
  terms: string | null;
  licenseVersion: number;
  contractVersion: string;
  fileNames: string[];
};

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly subscriptions: SubscriptionsService,
    private readonly rewards: RewardsService,
    @Optional() private readonly receipts?: ReceiptQueueService,
  ) {}

  private assertReadyProd() {
    if (this.config.get<string>('READY_PROD')?.trim().toLowerCase() !== 'true')
      throw new ServiceUnavailableException(
        'Las compras y conexiones de pago se habilitarán cuando la plataforma se lance oficialmente.',
      );
  }

  async startMercadoPagoConnection(userId: string): Promise<string> {
    this.assertReadyProd();
    const producer = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, isActive: true },
    });
    if (!producer || !producer.isActive) throw new ForbiddenException('La cuenta no está activa.');
    if (producer.role !== UserRole.PRODUCER)
      throw new ForbiddenException('Solo los productores pueden conectar Mercado Pago.');

    const appId = this.config.get<string>('mercadopago.appId');
    const redirectUri = this.config.get<string>('mercadopago.oauthRedirectUri');
    if (!appId || !redirectUri)
      throw new ServiceUnavailableException('Mercado Pago OAuth todavía no está configurado.');

    await this.prisma.mercadoPagoOAuthState.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    });
    const state = randomBytes(32).toString('hex');
    await this.prisma.mercadoPagoOAuthState.create({
      data: { state, userId, expiresAt: new Date(Date.now() + 10 * 60 * 1000) },
    });

    const url = new URL('https://auth.mercadopago.com.ar/authorization');
    url.search = new URLSearchParams({
      client_id: appId,
      response_type: 'code',
      platform_id: 'mp',
      scope: 'read write offline_access',
      state,
      redirect_uri: redirectUri,
    }).toString();
    return url.toString();
  }

  async completeMercadoPagoConnection(code: string, state: string): Promise<void> {
    this.assertReadyProd();
    const oauthState = await this.prisma.mercadoPagoOAuthState.findUnique({ where: { state } });
    if (!oauthState || oauthState.consumedAt || oauthState.expiresAt <= new Date()) {
      throw new BadRequestException('La autorización de Mercado Pago expiró o no es válida.');
    }
    await this.prisma.mercadoPagoOAuthState.update({
      where: { id: oauthState.id },
      data: { consumedAt: new Date() },
    });

    const credentials = await this.exchangeMercadoPagoAuthorizationCode(code);
    if (!credentials.access_token || !credentials.user_id) {
      throw new BadRequestException('Mercado Pago no devolvió las credenciales del vendedor.');
    }

    await this.prisma.mercadoPagoConnection.upsert({
      where: { userId: oauthState.userId },
      create: {
        userId: oauthState.userId,
        mpUserId: String(credentials.user_id),
        accessTokenEncrypted: this.encrypt(credentials.access_token),
        refreshTokenEncrypted: credentials.refresh_token
          ? this.encrypt(credentials.refresh_token)
          : null,
        tokenExpiresAt: credentials.expires_in
          ? new Date(Date.now() + credentials.expires_in * 1000)
          : null,
      },
      update: {
        mpUserId: String(credentials.user_id),
        accessTokenEncrypted: this.encrypt(credentials.access_token),
        refreshTokenEncrypted: credentials.refresh_token
          ? this.encrypt(credentials.refresh_token)
          : undefined,
        tokenExpiresAt: credentials.expires_in
          ? new Date(Date.now() + credentials.expires_in * 1000)
          : null,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: oauthState.userId,
        action: 'MERCADOPAGO_CONNECTED',
        entityType: 'MERCADOPAGO_CONNECTION',
        entityId: String(credentials.user_id),
      },
    });
  }

  async getMercadoPagoConnection(userId: string) {
    const connection = await this.prisma.mercadoPagoConnection.findUnique({
      where: { userId },
      select: { mpUserId: true, mpNickname: true, connectedAt: true, tokenExpiresAt: true },
    });
    return connection
      ? {
          connected: true,
          ...connection,
          connectedAt: connection.connectedAt.toISOString(),
          tokenExpiresAt: connection.tokenExpiresAt?.toISOString() ?? null,
        }
      : { connected: false };
  }

  async disconnectMercadoPago(userId: string): Promise<void> {
    await this.prisma.mercadoPagoConnection.deleteMany({ where: { userId } });
    await this.prisma.auditLog.create({
      data: { userId, action: 'MERCADOPAGO_DISCONNECTED', entityType: 'MERCADOPAGO_CONNECTION' },
    });
  }

  frontendProfileRedirect(): string {
    return (
      this.config.get<string>('mercadopago.frontendProfileRedirect') ??
      'http://localhost:5173/settings/profile'
    );
  }

  async createMercadoPagoPayment(
    dto: CreateMercadoPagoPaymentDto,
    buyerId?: string,
    idempotencyKey?: string,
  ) {
    this.assertReadyProd();
    const normalizedIdempotencyKey = this.normalizeIdempotencyKey(idempotencyKey);
    if (!dto.acceptLicenseTerms)
      throw new BadRequestException(
        'Debés aceptar el resumen de derechos y las condiciones de la licencia.',
      );
    if (!dto.acceptPlatformTerms)
      throw new BadRequestException(
        'Debés aceptar los Términos de uso y la Política de privacidad.',
      );
    if (buyerId) {
      const buyer = await this.prisma.user.findUnique({
        where: { id: buyerId },
        select: { id: true, isActive: true },
      });
      if (!buyer?.isActive) throw new BadRequestException('La cuenta compradora no está activa.');
    }
    if (normalizedIdempotencyKey) {
      const existing = await this.prisma.order.findUnique({
        where: { idempotencyKey: normalizedIdempotencyKey },
        include: { payments: { orderBy: { createdAt: 'desc' }, take: 1 } },
      });
      if (existing) {
        if (existing.buyerId && existing.buyerId !== buyerId)
          throw new ForbiddenException('La clave de idempotencia pertenece a otra cuenta.');
        return {
          orderId: existing.id,
          paymentId: existing.payments[0]?.providerPaymentId ?? null,
          status: existing.payments[0]?.status.toLowerCase() ?? existing.status.toLowerCase(),
          statusDetail: existing.payments[0]?.statusDetail ?? null,
          subtotalCents: existing.subtotalCents,
          discountCents: existing.discountCents,
          totalCents: existing.totalCents,
        };
      }
    }
    if (dto.serviceOrderId)
      return this.createServiceOrderPayment(dto, buyerId, normalizedIdempotencyKey);
    if (dto.digitalProductId)
      return this.createDigitalProductPayment(dto, buyerId, normalizedIdempotencyKey);
    let acceptedOffer: Prisma.OfferGetPayload<{
      include: {
        beat: {
          include: {
            owner: { select: { id: true; displayName: true } };
            audioAsset: { select: { originalName: true } };
            files: {
              orderBy: [{ role: 'asc' }, { sortOrder: 'asc' }];
              include: { asset: { select: { originalName: true } } };
            };
          };
        };
        license: true;
      };
    }> | null = null;
    if (dto.offerId) {
      if (!buyerId) throw new BadRequestException('Iniciá sesión para pagar una oferta.');
      acceptedOffer = await this.prisma.offer.findFirst({
        where: {
          id: dto.offerId,
          buyerId,
          status: OfferStatus.ACCEPTED,
          order: null,
          beat: {
            status: BeatStatus.PUBLISHED,
            exclusiveSoldAt: null,
            exclusiveReservedOrderId: null,
            owner: { isActive: true, role: UserRole.PRODUCER },
          },
          license: { enabled: true },
        },
        include: {
          beat: {
            include: {
              owner: { select: { id: true, displayName: true } },
              audioAsset: { select: { originalName: true } },
              files: {
                orderBy: [{ role: 'asc' }, { sortOrder: 'asc' }],
                include: { asset: { select: { originalName: true } } },
              },
            },
          },
          license: true,
        },
      });
      if (!acceptedOffer) throw new BadRequestException('La oferta no está disponible para pagar.');
      if (acceptedOffer.expiresAt && acceptedOffer.expiresAt <= new Date())
        throw new BadRequestException('La oferta aceptada ya venció.');
    }
    const hasCart = Boolean(dto.items?.length);
    const selectionCount = [Boolean(dto.beatId), Boolean(dto.bundleId), hasCart].filter(
      Boolean,
    ).length;
    if (!acceptedOffer && selectionCount === 0)
      throw new BadRequestException('Seleccioná un beat, un paquete o artículos del carrito.');
    if (acceptedOffer && selectionCount > 0)
      throw new BadRequestException('No se puede combinar una oferta aceptada con otra selección.');
    if (selectionCount > 1)
      throw new BadRequestException(
        'No se puede combinar beat, paquete y carrito en la misma orden.',
      );
    const now = new Date();
    let ownerId: string;
    let description: string;
    let bundleId: string | undefined;
    const offerId = acceptedOffer?.id;
    let baseAmountCents: number;
    let lines: PurchaseLine[];

    if (acceptedOffer) {
      const negotiatedLicense = this.offerLicenseSnapshot(
        acceptedOffer.licenseSnapshot,
        acceptedOffer.license,
      );
      ownerId = acceptedOffer.producerId;
      description = `Oferta aceptada: ${acceptedOffer.beat.title} - ${negotiatedLicense.name}`;
      baseAmountCents = acceptedOffer.amountCents;
      lines = [
        this.purchaseLine(
          acceptedOffer.beat,
          negotiatedLicense,
          this.deliveryFileNames(acceptedOffer.beat),
        ),
      ];
    } else if (dto.bundleId) {
      const bundle = await this.prisma.producerBundle.findFirst({
        where: {
          id: dto.bundleId,
          active: true,
          OR: [{ startsAt: null }, { startsAt: { lte: now } }],
          AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gte: now } }] }],
        },
        include: {
          owner: { select: { id: true, displayName: true } },
          items: { orderBy: { sortOrder: 'asc' }, select: { beatId: true } },
        },
      });
      if (!bundle) throw new BadRequestException('El paquete no está disponible.');
      const bundleBeats = await this.prisma.beat.findMany({
        where: {
          id: { in: bundle.items.map((item) => item.beatId) },
          status: BeatStatus.PUBLISHED,
          exclusiveSoldAt: null,
          exclusiveReservedOrderId: null,
          owner: { isActive: true, role: UserRole.PRODUCER },
          OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }],
        },
        include: {
          licenses: { where: { type: bundle.licenseType, enabled: true } },
          audioAsset: { select: { originalName: true } },
          files: {
            orderBy: [{ role: 'asc' }, { sortOrder: 'asc' }],
            include: { asset: { select: { originalName: true } } },
          },
        },
      });
      if (
        bundleBeats.length !== bundle.items.length ||
        bundleBeats.some((beat) => !beat.licenses[0])
      )
        throw new BadRequestException('Uno de los beats del paquete ya no está disponible.');
      ownerId = bundle.owner.id;
      bundleId = bundle.id;
      description = bundle.name;
      baseAmountCents = bundle.priceCents;
      lines = bundle.items.map((item) => {
        const beat = bundleBeats.find((candidate) => candidate.id === item.beatId)!;
        const license = beat.licenses[0];
        return this.purchaseLine(beat, license, this.deliveryFileNames(beat));
      });
    } else if (hasCart) {
      const cartItems = dto.items!;
      const uniqueKeys = new Set(cartItems.map((item) => `${item.beatId}:${item.licenseId}`));
      if (uniqueKeys.size !== cartItems.length)
        throw new BadRequestException('El carrito contiene artículos repetidos.');
      const beats = await this.prisma.beat.findMany({
        where: {
          id: { in: cartItems.map((item) => item.beatId) },
          status: BeatStatus.PUBLISHED,
          exclusiveSoldAt: null,
          exclusiveReservedOrderId: null,
          owner: { isActive: true, role: UserRole.PRODUCER },
          OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }],
        },
        include: {
          owner: { select: { id: true, displayName: true } },
          licenses: { where: { enabled: true } },
          audioAsset: { select: { originalName: true } },
          files: {
            orderBy: [{ role: 'asc' }, { sortOrder: 'asc' }],
            include: { asset: { select: { originalName: true } } },
          },
        },
      });
      if (beats.length !== cartItems.length)
        throw new BadRequestException('Uno de los beats del carrito ya no está disponible.');
      const owners = new Set(beats.map((beat) => beat.owner.id));
      if (owners.size !== 1)
        throw new BadRequestException(
          'Por ahora el carrito debe contener beats del mismo productor.',
        );
      ownerId = beats[0].owner.id;
      lines = cartItems.map((item) => {
        const beat = beats.find((candidate) => candidate.id === item.beatId);
        const license = beat?.licenses.find((candidate) => candidate.id === item.licenseId);
        if (!beat || !license)
          throw new BadRequestException('Una licencia del carrito ya no está disponible.');
        return this.purchaseLine(beat, license, this.deliveryFileNames(beat));
      });
      description = `Carrito de ${lines.length} beats`;
      baseAmountCents = lines.reduce((sum, line) => sum + line.priceCents, 0);
    } else {
      if (!dto.licenseId) throw new BadRequestException('Seleccioná una licencia.');
      const beat = await this.prisma.beat.findFirst({
        where: {
          id: dto.beatId,
          status: BeatStatus.PUBLISHED,
          exclusiveSoldAt: null,
          exclusiveReservedOrderId: null,
          owner: { isActive: true, role: UserRole.PRODUCER },
          OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }],
          licenses: { some: { id: dto.licenseId, enabled: true } },
        },
        include: {
          owner: { select: { id: true, displayName: true } },
          licenses: { where: { id: dto.licenseId, enabled: true }, take: 1 },
          audioAsset: { select: { originalName: true } },
          files: {
            orderBy: [{ role: 'asc' }, { sortOrder: 'asc' }],
            include: { asset: { select: { originalName: true } } },
          },
        },
      });
      const license = beat?.licenses[0];
      if (!beat || !license)
        throw new BadRequestException('El beat o la licencia no están disponibles.');
      ownerId = beat.owner.id;
      description = `${beat.title} - ${license.name}`;
      baseAmountCents = license.priceCents;
      lines = [this.purchaseLine(beat, license, this.deliveryFileNames(beat))];
    }

    const promotion = await this.resolveCoupon(
      ownerId,
      dto.couponCode,
      baseAmountCents,
      lines.map((line) => line.beatId),
    );
    const referral = await this.resolveReferralCode(dto.referralCode, buyerId, dto.buyerEmail);
    const totalCents = baseAmountCents - promotion.discountCents;
    const allocatedPrices = this.allocatePrices(lines, totalCents);
    const sellerAccessToken = await this.mercadoPagoAccessToken(ownerId);
    const paymentClient = this.mercadoPagoPayment(sellerAccessToken);
    const feePercent = Math.max(
      0,
      Math.min(100, this.config.get<number>('mercadopago.marketplaceFeePercent') ?? 1),
    );
    const marketplaceFeeCents = Math.round((totalCents * feePercent) / 100);

    const externalReference = `order_${randomUUID()}`;
    const orderId = randomUUID();
    const purchaseAccessToken = buyerId ? null : randomBytes(32).toString('base64url');
    const deliveryBeats = await this.prisma.beat.findMany({
      where: { id: { in: [...new Set(lines.map((line) => line.beatId))] } },
      include: {
        audioAsset: true,
        files: {
          orderBy: [{ role: 'asc' }, { sortOrder: 'asc' }],
          include: { asset: true },
        },
      },
    });
    const deliveryFilesByBeat = new Map(
      deliveryBeats.map((beat) => {
        const master = beat.files.find((file) => file.role === 'MASTER');
        return [
          beat.id,
          [
            master
              ? { asset: master.asset, role: master.role, label: master.label }
              : { asset: beat.audioAsset, role: 'MASTER' as const, label: 'Master' },
            ...beat.files
              .filter((file) => file.role !== 'MASTER')
              .map((file) => ({ asset: file.asset, role: file.role, label: file.label })),
          ],
        ];
      }),
    );
    const order = await this.prisma.$transaction(async (transaction) => {
      await lockCheckoutBeats(transaction, lines);
      if (promotion.couponId && promotion.maxRedemptions !== null) {
        const reservation = await transaction.coupon.updateMany({
          where: {
            id: promotion.couponId,
            active: true,
            maxRedemptions: promotion.maxRedemptions,
            usedCount: { lt: promotion.maxRedemptions },
            AND: [
              { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
              { OR: [{ expiresAt: null }, { expiresAt: { gte: now } }] },
            ],
          },
          data: { usedCount: { increment: 1 } },
        });
        if (reservation.count !== 1)
          throw new BadRequestException('El cupón alcanzó su límite de usos.');
      }

      const created = await transaction.order.create({
        data: {
          id: orderId,
          buyerId: buyerId ?? undefined,
          buyerEmail: dto.buyerEmail.trim().toLowerCase(),
          currency: this.config.get<string>('mercadopago.currencyId') ?? 'ARS',
          subtotalCents: baseAmountCents,
          discountCents: promotion.discountCents,
          totalCents,
          couponId: promotion.couponId,
          couponRedemptionReserved: Boolean(
            promotion.couponId && promotion.maxRedemptions !== null,
          ),
          couponRedemptionCounted: Boolean(promotion.couponId && promotion.maxRedemptions !== null),
          bundleId,
          referralCode: referral?.code,
          referralProducerId: referral?.producerId,
          offerId,
          externalReference,
          idempotencyKey: normalizedIdempotencyKey,
          guestAccessTokenHash: purchaseAccessToken
            ? this.hashPurchaseAccessToken(purchaseAccessToken)
            : undefined,
          guestAccessTokenExpiresAt: purchaseAccessToken ? purchaseTokenExpiry() : undefined,
          receiptLanguage: dto.language ?? 'es',
          items: {
            create: lines.map((line, index) => {
              const acceptedAt = new Date();
              const content = this.contractContent(
                { ...line, priceCents: allocatedPrices[index] },
                dto.buyerEmail,
                this.config.get<string>('mercadopago.currencyId') ?? 'ARS',
                dto.installments,
                acceptedAt,
              );
              return {
                beatId: line.beatId,
                licenseId: line.licenseId,
                producerId: ownerId,
                title: line.title,
                licenseName: line.licenseName,
                priceCents: allocatedPrices[index],
                deliveryFormat: line.deliveryFormat,
                maxStreams: line.maxStreams,
                maxDownloads: line.maxDownloads,
                maxVideos: line.maxVideos,
                commercialUse: line.commercialUse,
                exclusive: line.exclusive,
                includesStems: line.includesStems,
                requiresCredit: line.requiresCredit,
                licenseTermsSnapshot: line.terms,
                licenseVersion: line.licenseVersion,
                contractVersionSnapshot: line.contractVersion,
                contract: {
                  create: {
                    status: PurchaseContractStatus.PENDING,
                    version: line.licenseVersion,
                    licenseVersion: line.licenseVersion,
                    contractVersion: line.contractVersion,
                    installments: dto.installments,
                    acceptedAt,
                    content,
                    contentHash: this.contractHash(content),
                  },
                },
                deliveryFiles: {
                  create: (deliveryFilesByBeat.get(line.beatId) ?? [])
                    .filter((file) => file.role !== 'STEMS' || line.includesStems)
                    .map((file) => ({
                      assetId: file.asset.id,
                      role: file.role,
                      label: file.label,
                      originalName: file.asset.originalName,
                    })),
                },
              };
            }),
          },
          payments: {
            create: {
              provider: PaymentProvider.MERCADO_PAGO,
              amountCents: totalCents,
              marketplaceFeeCents,
            },
          },
        },
        include: { payments: true },
      });
      await reserveExclusiveBeats(
        transaction,
        created.id,
        lines.filter((line) => line.exclusive).map((line) => line.beatId),
      );
      return created;
    });
    const localPayment = order.payments[0];
    let providerResponded = false;

    try {
      const response = await paymentClient.create({
        body: {
          transaction_amount: totalCents / 100,
          description,
          token: dto.token,
          installments: dto.installments,
          payment_method_id: dto.paymentMethodId,
          ...(dto.issuerId ? { issuer_id: dto.issuerId } : {}),
          payer: { email: dto.buyerEmail.trim().toLowerCase() },
          application_fee: marketplaceFeeCents / 100,
          external_reference: externalReference,
          ...(this.config.get<string>('mercadopago.webhookUrl')
            ? { notification_url: this.config.get<string>('mercadopago.webhookUrl') }
            : {}),
          metadata: {
            orderId: order.id,
            ...(dto.beatId ? { beatId: dto.beatId, licenseId: dto.licenseId } : {}),
            ...(dto.items ? { cartItems: dto.items.length } : {}),
            ...(bundleId ? { bundleId } : {}),
            ...(offerId ? { offerId } : {}),
            ...(promotion.couponId ? { couponId: promotion.couponId } : {}),
          },
        },
        requestOptions: { idempotencyKey: normalizedIdempotencyKey ?? externalReference },
      });

      providerResponded = true;
      await this.applyOrderPayment(order.id, localPayment.id, response);
      return {
        orderId: order.id,
        paymentId: response.id?.toString() ?? null,
        status: response.status ?? 'pending',
        statusDetail: response.status_detail ?? null,
        subtotalCents: baseAmountCents,
        discountCents: promotion.discountCents,
        totalCents,
        ...(purchaseAccessToken ? { purchaseAccessToken } : {}),
      };
    } catch (error) {
      const failure = error as {
        status?: unknown;
        statusCode?: unknown;
        error?: unknown;
        response?: { status?: unknown };
        causes?: unknown;
      };
      const providerCauses = Array.isArray(failure.causes)
        ? failure.causes.slice(0, 5).map((cause) => {
            if (!cause || typeof cause !== 'object') return cause;
            const safeCause = cause as Record<string, unknown>;
            return {
              code: safeCause.code ?? null,
              description: safeCause.description ?? null,
              message: safeCause.message ?? null,
              type: safeCause.type ?? null,
            };
          })
        : null;
      this.logger.error(
        JSON.stringify({
          event: 'mercadopago_provider_error',
          status: failure.status ?? failure.statusCode ?? failure.response?.status ?? null,
          error: typeof failure.error === 'string' ? failure.error.slice(0, 240) : null,
          causes: providerCauses,
        }),
      );
      // A transport timeout or a post-payment failure is not a declined charge.
      if (!providerResponded && isDefinitiveProviderFailure(error)) {
        await this.prisma.$transaction(async (transaction) => {
          await transaction.payment.update({
            where: { id: localPayment.id },
            data: { status: PaymentStatus.REJECTED, statusDetail: 'provider_rejected_request' },
          });
          await transaction.order.update({
            where: { id: order.id },
            data: { status: OrderStatus.REJECTED },
          });
          await transaction.beat.updateMany({
            where: { exclusiveReservedOrderId: order.id, exclusiveSoldAt: null },
            data: { exclusiveReservedOrderId: null },
          });
          await this.settleCouponRedemption(transaction, order.id, PaymentStatus.REJECTED);
        });
        throw new BadRequestException('Mercado Pago no pudo procesar el pago.');
      }
      this.logger.error(
        `Payment ${localPayment.id} requires reconciliation`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new ServiceUnavailableException({
        code: 'PAYMENT_VERIFICATION_PENDING',
        message:
          'Estamos verificando el pago. No vuelvas a pagar; consultá el estado de tu compra.',
      });
    }
  }

  private async createDigitalProductPayment(
    dto: CreateMercadoPagoPaymentDto,
    buyerId?: string,
    idempotencyKey?: string,
  ) {
    if (idempotencyKey) {
      const existing = await this.prisma.digitalProductPurchase.findUnique({
        where: { idempotencyKey },
      });
      if (existing) {
        if (existing.buyerId && existing.buyerId !== buyerId)
          throw new ForbiddenException('La clave de idempotencia pertenece a otra cuenta.');
        return {
          digitalProductPurchaseId: existing.id,
          digitalProductLicenseId: existing.licenseId,
          paymentId: existing.providerPaymentId,
          status:
            existing.status === DigitalPurchaseStatus.PAID
              ? 'approved'
              : existing.status === DigitalPurchaseStatus.CANCELLED
                ? 'rejected'
                : existing.status.toLowerCase(),
          totalCents: existing.priceCents,
        };
      }
    }
    const product = await this.prisma.digitalProduct.findFirst({
      where: {
        id: dto.digitalProductId,
        status: DigitalProductStatus.PUBLISHED,
        visibility: { in: [DigitalProductVisibility.PUBLIC, DigitalProductVisibility.UNLISTED] },
        OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }],
        owner: { isActive: true, role: UserRole.PRODUCER },
      },
      include: {
        owner: { select: { id: true } },
        files: {
          where: { role: 'DOWNLOAD', asset: { status: 'READY' } },
          include: { asset: true },
        },
      },
    });
    if (!product || !product.files.length)
      throw new BadRequestException('El sound kit no está disponible.');
    const license =
      (await this.prisma.digitalProductLicense.findFirst({
        where: { productId: product.id, id: dto.digitalProductLicenseId, enabled: true },
      })) ??
      (!dto.digitalProductLicenseId
        ? await this.prisma.digitalProductLicense.findFirst({
            where: { productId: product.id, enabled: true },
            orderBy: { sortOrder: 'asc' },
          })
        : null);
    if (!license) throw new BadRequestException('El sound kit no tiene una licencia disponible.');
    const collaborators = await this.prisma.digitalProductCollaborator.findMany({
      where: { productId: product.id },
      orderBy: { sortOrder: 'asc' },
    });
    const sellerAccessToken = await this.mercadoPagoAccessToken(product.owner.id);
    const externalReference = `digital_${randomUUID()}`;
    const purchaseAccessToken = buyerId ? null : randomBytes(32).toString('base64url');
    const purchaseId = randomUUID();
    const contractContent = this.digitalProductContract(
      product,
      license,
      collaborators,
      dto.buyerEmail.trim().toLowerCase(),
      purchaseId,
    );
    const purchase = await this.prisma.digitalProductPurchase.create({
      data: {
        id: purchaseId,
        externalReference,
        deliveryFiles: {
          create: product.files.map((file) => ({
            assetId: file.assetId,
            label: file.label,
            originalName: file.asset.originalName,
          })),
        },
        productId: product.id,
        buyerId: buyerId ?? undefined,
        buyerEmail: dto.buyerEmail.trim().toLowerCase(),
        idempotencyKey,
        receiptLanguage: dto.language ?? 'es',
        currency: this.config.get<string>('mercadopago.currencyId') ?? 'ARS',
        priceCents: license.priceCents,
        licenseId: license.id,
        licenseNameSnapshot: license.name,
        licenseKindSnapshot: license.kind,
        licenseTermsSnapshot: license.terms,
        licenseVersionSnapshot: license.version,
        contractVersionSnapshot: license.contractVersion,
        profitShareBps: license.profitShareBps,
        publishingShareBps: license.publishingShareBps,
        accessTokenHash: purchaseAccessToken
          ? this.hashPurchaseAccessToken(purchaseAccessToken)
          : undefined,
        accessTokenExpiresAt: purchaseAccessToken ? purchaseTokenExpiry() : undefined,
        contract: {
          create: {
            status: PurchaseContractStatus.PENDING,
            version: license.version,
            licenseVersion: license.version,
            contractVersion: license.contractVersion,
            content: contractContent,
            contentHash: createHash('sha256').update(contractContent).digest('hex'),
            acceptedAt: new Date(),
          },
        },
      },
    });
    const feePercent = Math.max(
      0,
      Math.min(100, this.config.get<number>('mercadopago.marketplaceFeePercent') ?? 1),
    );
    const marketplaceFeeCents = Math.round((license.priceCents * feePercent) / 100);
    let providerResponded = false;
    try {
      const response = await this.mercadoPagoPayment(sellerAccessToken).create({
        body: {
          transaction_amount: license.priceCents / 100,
          description: `Mundo Sonoro · ${product.title} · ${license.name}`,
          token: dto.token,
          installments: dto.installments,
          payment_method_id: dto.paymentMethodId,
          ...(dto.issuerId ? { issuer_id: dto.issuerId } : {}),
          payer: { email: dto.buyerEmail.trim().toLowerCase() },
          application_fee: marketplaceFeeCents / 100,
          external_reference: externalReference,
          ...(this.config.get<string>('mercadopago.webhookUrl')
            ? { notification_url: this.config.get<string>('mercadopago.webhookUrl') }
            : {}),
          metadata: {
            digitalProductPurchaseId: purchase.id,
            digitalProductId: product.id,
            digitalProductLicenseId: license.id,
          },
        },
        requestOptions: { idempotencyKey: idempotencyKey ?? externalReference },
      });
      providerResponded = true;
      await this.applyDigitalPayment(purchase.id, response);
      return {
        digitalProductPurchaseId: purchase.id,
        digitalProductLicenseId: license.id,
        paymentId: response.id?.toString() ?? null,
        status: response.status ?? 'pending',
        statusDetail: response.status_detail ?? null,
        totalCents: license.priceCents,
        ...(purchaseAccessToken ? { purchaseAccessToken } : {}),
      };
    } catch (error) {
      if (!providerResponded && isDefinitiveProviderFailure(error)) {
        await this.prisma.$transaction([
          this.prisma.digitalProductPurchase.update({
            where: { id: purchase.id },
            data: { status: DigitalPurchaseStatus.CANCELLED },
          }),
          this.prisma.digitalPurchaseContract.updateMany({
            where: { purchaseId: purchase.id },
            data: { status: PurchaseContractStatus.VOID },
          }),
        ]);
        throw new BadRequestException('Mercado Pago no pudo procesar la compra del sound kit.');
      }
      this.logger.error(
        `Digital payment ${purchase.id} requires reconciliation`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new ServiceUnavailableException({
        code: 'PAYMENT_VERIFICATION_PENDING',
        message:
          'Estamos verificando el pago. No vuelvas a pagar; consultá el estado de tu compra.',
      });
    }
  }

  private async createServiceOrderPayment(
    dto: CreateMercadoPagoPaymentDto,
    buyerId?: string,
    idempotencyKey?: string,
  ) {
    if (!buyerId) throw new BadRequestException('Iniciá sesión para pagar un servicio.');
    const order = await this.prisma.serviceOrder.findFirst({
      where: {
        id: dto.serviceOrderId,
        buyerId,
        status: { in: [ServiceOrderStatus.REQUESTED, ServiceOrderStatus.ACCEPTED] },
      },
      include: { offering: true },
    });
    if (!order || !order.agreedPriceCents)
      throw new BadRequestException('El pedido de servicio no está disponible para pagar.');
    if (idempotencyKey) {
      const existing = await this.prisma.serviceOrder.findUnique({
        where: { idempotencyKey },
      });
      if (existing) {
        if (existing.buyerId && existing.buyerId !== buyerId)
          throw new ForbiddenException('La clave de idempotencia pertenece a otra cuenta.');
        if (existing.id !== order.id)
          throw new BadRequestException('La clave de idempotencia pertenece a otro pedido.');
        return {
          serviceOrderId: existing.id,
          paymentId: existing.providerPaymentId,
          status: existing.paymentStatus.toLowerCase(),
          totalCents: existing.agreedPriceCents,
        };
      }
    }
    if (order.paymentStatus === PaymentStatus.APPROVED) {
      return {
        serviceOrderId: order.id,
        paymentId: order.providerPaymentId,
        status: 'approved',
        totalCents: order.agreedPriceCents,
      };
    }
    if (
      (order.paymentStatus === PaymentStatus.PENDING ||
        order.paymentStatus === PaymentStatus.IN_PROCESS) &&
      order.providerPaymentId
    ) {
      return {
        serviceOrderId: order.id,
        paymentId: order.providerPaymentId,
        status: order.paymentStatus.toLowerCase(),
        totalCents: order.agreedPriceCents,
      };
    }
    const sellerAccessToken = await this.mercadoPagoAccessToken(order.producerId);
    if (
      order.externalReference &&
      ![PaymentStatus.CANCELLED, PaymentStatus.REJECTED].includes(order.paymentStatus as never)
    )
      return {
        serviceOrderId: order.id,
        paymentId: order.providerPaymentId,
        status: order.paymentStatus.toLowerCase(),
        totalCents: order.agreedPriceCents,
      };
    const externalReference = `service_${randomUUID()}`;
    const claimed = await this.prisma.serviceOrder.updateMany({
      where: {
        id: order.id,
        externalReference: order.externalReference,
        providerPaymentId: order.providerPaymentId,
        paymentStatus: order.paymentStatus,
      },
      data: {
        externalReference,
        idempotencyKey,
        providerPaymentId: null,
        paymentStatus: PaymentStatus.PENDING,
      },
    });
    if (claimed.count !== 1)
      throw new ServiceUnavailableException('Ya hay un pago en curso para este pedido.');
    const feePercent = Math.max(
      0,
      Math.min(100, this.config.get<number>('mercadopago.marketplaceFeePercent') ?? 1),
    );
    const marketplaceFeeCents = Math.round((order.agreedPriceCents * feePercent) / 100);
    let providerResponded = false;
    try {
      const response = await this.mercadoPagoPayment(sellerAccessToken).create({
        body: {
          transaction_amount: order.agreedPriceCents / 100,
          description: `Mundo Sonoro · ${order.offering.title}`,
          token: dto.token,
          installments: dto.installments,
          payment_method_id: dto.paymentMethodId,
          ...(dto.issuerId ? { issuer_id: dto.issuerId } : {}),
          payer: { email: dto.buyerEmail.trim().toLowerCase() },
          application_fee: marketplaceFeeCents / 100,
          external_reference: externalReference,
          ...(this.config.get<string>('mercadopago.webhookUrl')
            ? { notification_url: this.config.get<string>('mercadopago.webhookUrl') }
            : {}),
          metadata: { serviceOrderId: order.id, offeringId: order.offeringId },
        },
        requestOptions: { idempotencyKey: idempotencyKey ?? externalReference },
      });
      providerResponded = true;
      await this.applyServicePayment(order.id, response);
      return {
        serviceOrderId: order.id,
        paymentId: response.id?.toString() ?? null,
        status: response.status ?? 'pending',
        statusDetail: response.status_detail ?? null,
        totalCents: order.agreedPriceCents,
      };
    } catch (error) {
      if (!providerResponded && isDefinitiveProviderFailure(error)) {
        await this.prisma.serviceOrder.update({
          where: { id: order.id },
          data: { paymentStatus: PaymentStatus.REJECTED },
        });
        throw new BadRequestException('Mercado Pago no pudo procesar el pago del servicio.');
      }
      this.logger.error(
        `Service payment ${order.id} requires reconciliation`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new ServiceUnavailableException({
        code: 'PAYMENT_VERIFICATION_PENDING',
        message:
          'Estamos verificando el pago. No vuelvas a pagar; consultá el estado de tu compra.',
      });
    }
  }

  async quoteMercadoPagoPayment(dto: QuotePaymentDto) {
    if (dto.digitalProductId) {
      const product = await this.prisma.digitalProduct.findFirst({
        where: {
          id: dto.digitalProductId,
          status: DigitalProductStatus.PUBLISHED,
          visibility: { in: [DigitalProductVisibility.PUBLIC, DigitalProductVisibility.UNLISTED] },
          OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }],
          owner: { isActive: true, role: UserRole.PRODUCER },
        },
      });
      if (!product) throw new BadRequestException('El sound kit no está disponible.');
      const license =
        (await this.prisma.digitalProductLicense.findFirst({
          where: { id: dto.digitalProductLicenseId, productId: product.id, enabled: true },
        })) ??
        (await this.prisma.digitalProductLicense.findFirst({
          where: { productId: product.id, enabled: true },
          orderBy: { sortOrder: 'asc' },
        }));
      if (!license) throw new BadRequestException('El sound kit no tiene una licencia disponible.');
      return {
        subtotalCents: license.priceCents,
        discountCents: 0,
        totalCents: license.priceCents,
        referralApplied: false,
        itemCount: 1,
        digitalProductLicenseId: license.id,
      };
    }
    const hasCart = Boolean(dto.items?.length);
    const selectionCount = [Boolean(dto.beatId), Boolean(dto.bundleId), hasCart].filter(
      Boolean,
    ).length;
    if (selectionCount === 0)
      throw new BadRequestException('Seleccioná un beat, un paquete o artículos del carrito.');
    if (selectionCount > 1)
      throw new BadRequestException('No se puede combinar beat, paquete y carrito.');
    let ownerId: string;
    let subtotalCents: number;
    let beatIds: string[];
    if (dto.bundleId) {
      const bundle = await this.prisma.producerBundle.findFirst({
        where: {
          id: dto.bundleId,
          active: true,
          OR: [{ startsAt: null }, { startsAt: { lte: new Date() } }],
          AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gte: new Date() } }] }],
        },
        include: { items: { select: { beatId: true } } },
      });
      if (!bundle) throw new BadRequestException('El paquete no está disponible.');
      ownerId = bundle.ownerId;
      subtotalCents = bundle.priceCents;
      beatIds = bundle.items.map((item) => item.beatId);
    } else if (hasCart) {
      const cartItems = dto.items!;
      const uniqueKeys = new Set(cartItems.map((item) => `${item.beatId}:${item.licenseId}`));
      if (uniqueKeys.size !== cartItems.length)
        throw new BadRequestException('El carrito contiene artículos repetidos.');
      const beats = await this.prisma.beat.findMany({
        where: {
          id: { in: cartItems.map((item) => item.beatId) },
          status: BeatStatus.PUBLISHED,
          exclusiveSoldAt: null,
          exclusiveReservedOrderId: null,
          owner: { isActive: true, role: UserRole.PRODUCER },
          OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }],
        },
        include: { owner: { select: { id: true } }, licenses: { where: { enabled: true } } },
      });
      if (beats.length !== cartItems.length)
        throw new BadRequestException('Uno de los beats del carrito ya no está disponible.');
      const owners = new Set(beats.map((beat) => beat.owner.id));
      if (owners.size !== 1)
        throw new BadRequestException(
          'Por ahora el carrito debe contener beats del mismo productor.',
        );
      ownerId = beats[0].owner.id;
      const selectedLines = cartItems.map((item) => {
        const beat = beats.find((candidate) => candidate.id === item.beatId);
        const license = beat?.licenses.find((candidate) => candidate.id === item.licenseId);
        if (!beat || !license)
          throw new BadRequestException('Una licencia del carrito ya no está disponible.');
        return { beatId: beat.id, priceCents: license.priceCents };
      });
      beatIds = selectedLines.map((line) => line.beatId);
      subtotalCents = selectedLines.reduce((sum, line) => sum + line.priceCents, 0);
    } else {
      if (!dto.licenseId) throw new BadRequestException('Seleccioná una licencia.');
      const license = await this.prisma.beatLicense.findFirst({
        where: { id: dto.licenseId, beatId: dto.beatId, enabled: true },
        include: { beat: { select: { ownerId: true, status: true } } },
      });
      if (!license || license.beat.status !== BeatStatus.PUBLISHED)
        throw new BadRequestException('El beat o la licencia no están disponibles.');
      ownerId = license.beat.ownerId;
      subtotalCents = license.priceCents;
      beatIds = [dto.beatId!];
    }
    const promotion = await this.resolveCoupon(ownerId, dto.couponCode, subtotalCents, beatIds);
    const referral = await this.resolveReferralCode(dto.referralCode, undefined, undefined);
    return {
      subtotalCents,
      discountCents: promotion.discountCents,
      totalCents: subtotalCents - promotion.discountCents,
      referralApplied: Boolean(referral),
      itemCount: beatIds.length,
    };
  }

  async createSubscriptionPayment(
    userId: string,
    dto: CreateSubscriptionPaymentDto,
    idempotencyKey?: string,
  ) {
    this.assertReadyProd();
    idempotencyKey = this.normalizeIdempotencyKey(idempotencyKey);
    const producer = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, role: true, isActive: true },
    });
    if (!producer || producer.role !== UserRole.PRODUCER || !producer.isActive)
      throw new ForbiddenException('Solo los productores activos pueden contratar el plan.');
    const subscription = await this.subscriptions.ensureForProducer(userId);
    const requestedPlan = dto.plan ?? subscription.plan;
    const status = await this.subscriptions.getStatus(userId);
    if (status.isActive && !status.isFree && subscription.plan === requestedPlan)
      throw new BadRequestException('Tu plan ya está activo.');
    const platformAccessToken = this.config.get<string>('mercadopago.accessToken');
    if (!platformAccessToken)
      throw new ServiceUnavailableException(
        'Mercado Pago todavía no está configurado para cobrar suscripciones.',
      );
    const selectedSubscription = await this.subscriptions.preparePlan(userId, requestedPlan);
    if (idempotencyKey) {
      const existing = await this.prisma.authIdempotency.findUnique({
        where: { key: idempotencyKey },
      });
      if (existing)
        return { paymentId: null, status: 'pending', statusDetail: 'idempotent-replay' };
    }
    const externalReference = `subscription_${subscription.id}_${randomUUID()
      .replace(/-/g, '')
      .slice(0, 12)}`;
    const paymentClient = this.mercadoPagoPayment(platformAccessToken);

    try {
      const response = await paymentClient.create({
        body: {
          transaction_amount: selectedSubscription.monthlyPriceCents / 100,
          currency_id: selectedSubscription.currency,
          description:
            requestedPlan === ProducerPlan.PRO
              ? 'Mundo Sonoro · Plan Pro de productor'
              : 'Mundo Sonoro · Plan mensual de productor',
          token: dto.token,
          installments: dto.installments,
          payment_method_id: dto.paymentMethodId,
          ...(dto.issuerId ? { issuer_id: dto.issuerId } : {}),
          payer: { email: producer.email },
          external_reference: externalReference,
          ...(this.config.get<string>('mercadopago.webhookUrl')
            ? { notification_url: this.config.get<string>('mercadopago.webhookUrl') }
            : {}),
          metadata: { subscriptionId: subscription.id, userId, plan: requestedPlan },
        } as never,
        requestOptions: { idempotencyKey: idempotencyKey ?? externalReference },
      });
      const providerPaymentId = response.id?.toString() ?? externalReference;
      const paymentStatus = this.mapPaymentStatus(response.status);
      if (paymentStatus === PaymentStatus.APPROVED)
        await this.subscriptions.activateMonthly(
          userId,
          providerPaymentId,
          response.status ?? 'approved',
          this.jsonValue(response),
        );
      else
        await this.subscriptions.recordPaymentStatus(
          userId,
          providerPaymentId,
          response.status ?? 'pending',
          this.jsonValue(response),
        );
      if (idempotencyKey)
        await this.prisma.authIdempotency.create({
          data: {
            key: idempotencyKey,
            userId,
            resourceType: 'subscription_payment',
            resourceId: subscription.id,
          },
        });
      return {
        paymentId: response.id?.toString() ?? null,
        status: response.status ?? 'pending',
        statusDetail: response.status_detail ?? null,
      };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException('Mercado Pago no pudo procesar la suscripción.');
    }
  }

  async createSubscriptionOrder(
    userId: string,
    dto: CreateSubscriptionOrderDto = {},
    idempotencyKey?: string,
  ) {
    this.assertReadyProd();
    idempotencyKey = this.normalizeIdempotencyKey(idempotencyKey);
    const producer = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, role: true, isActive: true },
    });
    if (!producer || producer.role !== UserRole.PRODUCER || !producer.isActive)
      throw new ForbiddenException('Solo los productores activos pueden contratar el plan.');

    const subscription = await this.subscriptions.ensureForProducer(userId);
    const requestedPlan = dto.plan ?? subscription.plan;
    const status = await this.subscriptions.getStatus(userId);
    if (status.isActive && !status.isFree && subscription.plan === requestedPlan)
      throw new BadRequestException('Tu plan ya está activo.');
    const accessToken = this.config.get<string>('mercadopago.accessToken');
    if (!accessToken)
      throw new ServiceUnavailableException(
        'Mercado Pago todavía no está configurado para cobrar suscripciones.',
      );
    const selectedSubscription = await this.subscriptions.preparePlan(userId, requestedPlan);
    if (idempotencyKey) {
      const existing = await this.prisma.authIdempotency.findUnique({
        where: { key: idempotencyKey },
      });
      if (existing)
        return { orderId: null, checkoutUrl: null, status: 'pending', idempotentReplay: true };
    }

    const externalReference = `subscription_${subscription.id}_${randomUUID()
      .replace(/-/g, '')
      .slice(0, 12)}`;
    const frontendCheckoutUrl =
      this.config.get<string>('mercadopago.frontendCheckoutUrl') ??
      'http://localhost:3000/subscribe';
    const webhookUrl = this.config.get<string>('mercadopago.webhookUrl');
    const orderClient = new MercadoPagoOrder(
      new MercadoPagoConfig({ accessToken, options: { timeout: 8000 } }),
    );

    try {
      const response = await orderClient.create({
        body: {
          type: 'online',
          processing_mode: 'manual',
          capture_mode: 'automatic',
          total_amount: (selectedSubscription.monthlyPriceCents / 100).toFixed(2),
          currency: selectedSubscription.currency,
          description:
            requestedPlan === ProducerPlan.PRO
              ? 'Mundo Sonoro · Plan Pro de productor'
              : 'Mundo Sonoro · Plan mensual de productor',
          items: [
            {
              title:
                requestedPlan === ProducerPlan.PRO
                  ? 'Mundo Sonoro · Plan Pro de productor'
                  : 'Mundo Sonoro · Plan mensual de productor',
              description:
                requestedPlan === ProducerPlan.PRO
                  ? 'Subidas ilimitadas y landing propia durante un mes.'
                  : 'Subidas ilimitadas de beats durante un mes.',
              category_id: 'digital_goods',
              quantity: 1,
              unit_price: (selectedSubscription.monthlyPriceCents / 100).toFixed(2),
              external_code:
                requestedPlan === ProducerPlan.PRO ? 'producer-pro' : 'producer-monthly',
              type: 'digital',
            },
          ],
          payer: { email: producer.email },
          external_reference: externalReference,
          config: {
            online: {
              ...(webhookUrl ? { callback_url: webhookUrl } : {}),
              success_url: frontendCheckoutUrl,
              pending_url: frontendCheckoutUrl,
              failure_url: frontendCheckoutUrl,
              auto_return: 'all',
            },
            payment_method: { max_installments: 1 },
          },
        },
        requestOptions: { idempotencyKey: idempotencyKey ?? externalReference },
      });

      const orderId = response.id?.toString() ?? null;
      const checkoutUrl = response.checkout_url;
      if (!orderId || !checkoutUrl)
        throw new BadRequestException('Mercado Pago no devolvió una URL de checkout válida.');

      await this.subscriptions.recordOrder(
        userId,
        orderId,
        externalReference,
        this.jsonValue(response),
      );
      if (idempotencyKey)
        await this.prisma.authIdempotency.create({
          data: {
            key: idempotencyKey,
            userId,
            resourceType: 'subscription_order',
            resourceId: subscription.id,
          },
        });
      return { orderId, checkoutUrl };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException('Mercado Pago no pudo crear la orden de checkout.');
    }
  }

  async syncSubscriptionOrder(userId: string, orderId: string) {
    const accessToken = this.config.get<string>('mercadopago.accessToken');
    if (!accessToken)
      throw new ServiceUnavailableException(
        'Mercado Pago todavía no está configurado para cobrar suscripciones.',
      );
    const response = await this.mercadoPagoOrder(accessToken).get({ id: orderId });
    const subscription = response.external_reference
      ? await this.subscriptions.findByProviderExternalReference(response.external_reference)
      : null;
    if (!subscription || subscription.userId !== userId)
      throw new ForbiddenException('La orden no pertenece a esta cuenta.');

    const payment = response.transactions?.payments?.[0];
    const providerPaymentId = payment?.id ?? orderId;
    const paymentStatus = this.mapPaymentStatus(payment?.status ?? response.status);
    if (paymentStatus === PaymentStatus.APPROVED)
      await this.subscriptions.activateMonthly(
        userId,
        providerPaymentId,
        payment?.status ?? response.status ?? 'processed',
        this.jsonValue(response),
      );
    else
      await this.subscriptions.recordPaymentStatus(
        userId,
        providerPaymentId,
        payment?.status ?? response.status ?? 'created',
        this.jsonValue(response),
      );

    return {
      orderId,
      paymentId: payment?.id ?? null,
      status: payment?.status ?? response.status ?? 'created',
      statusDetail: payment?.status_detail ?? response.status_detail ?? null,
    };
  }

  async syncSubscriptionPayment(userId: string, paymentId: string) {
    const producer = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, isActive: true },
    });
    if (!producer || producer.role !== UserRole.PRODUCER || !producer.isActive)
      throw new ForbiddenException('Solo los productores activos pueden contratar el plan.');

    const accessToken = this.config.get<string>('mercadopago.accessToken');
    if (!accessToken)
      throw new ServiceUnavailableException(
        'Mercado Pago todavía no está configurado para cobrar suscripciones.',
      );

    const response = await this.mercadoPagoPayment(accessToken).get({ id: paymentId });
    let subscription = await this.subscriptions.findByProviderPaymentId(paymentId);
    if (!subscription) {
      const externalReference = (response as { external_reference?: string }).external_reference;
      if (externalReference)
        subscription = await this.subscriptions.findByProviderExternalReference(externalReference);
    }
    if (!subscription || subscription.userId !== userId)
      throw new ForbiddenException('El pago no pertenece a esta cuenta.');

    const paymentStatus = this.mapPaymentStatus(response.status);
    if (paymentStatus === PaymentStatus.APPROVED)
      await this.subscriptions.activateMonthly(
        userId,
        paymentId,
        response.status ?? 'approved',
        this.jsonValue(response),
      );
    else
      await this.subscriptions.recordPaymentStatus(
        userId,
        paymentId,
        response.status ?? 'pending',
        this.jsonValue(response),
      );

    return {
      paymentId,
      status: response.status ?? 'pending',
      statusDetail: response.status_detail ?? null,
    };
  }

  async processMercadoPagoWebhook(
    payload: MercadoPagoWebhook,
    query: MercadoPagoWebhook,
    signature?: string,
    requestId?: string,
  ) {
    this.verifyMercadoPagoWebhookSignature(payload, query, signature, requestId);
    const rawId = payload.data?.id ?? query.data?.id;
    const eventType = payload.type ?? query.type;
    if (!rawId || (eventType && eventType !== 'payment' && eventType !== 'order'))
      return { received: true };
    if (eventType === 'order') return this.processMercadoPagoOrderWebhook(String(rawId));

    const digitalPurchase = await this.prisma.digitalProductPurchase.findFirst({
      where: { providerPaymentId: String(rawId) },
      include: { product: { select: { ownerId: true } } },
    });
    if (digitalPurchase) {
      const sellerAccessToken = await this.mercadoPagoAccessToken(digitalPurchase.product.ownerId);
      const response = await this.mercadoPagoPayment(sellerAccessToken).get({ id: String(rawId) });
      await this.applyDigitalPayment(digitalPurchase.id, response);
      return { received: true };
    }

    const serviceOrder = await this.prisma.serviceOrder.findFirst({
      where: { providerPaymentId: String(rawId) },
    });
    if (serviceOrder) {
      const sellerAccessToken = await this.mercadoPagoAccessToken(serviceOrder.producerId);
      const response = await this.mercadoPagoPayment(sellerAccessToken).get({ id: String(rawId) });
      await this.applyServicePayment(serviceOrder.id, response);
      return { received: true };
    }

    const localPayment = await this.prisma.payment.findFirst({
      where: { provider: PaymentProvider.MERCADO_PAGO, providerPaymentId: String(rawId) },
      include: { order: { include: { items: { take: 1, select: { producerId: true } } } } },
    });
    let subscription = await this.subscriptions.findByProviderPaymentId(String(rawId));
    let subscriptionPaymentResponse: MercadoPagoPaymentResponse | null = null;
    if (!subscription && !localPayment) {
      const platformAccessToken = this.config.get<string>('mercadopago.accessToken');
      if (platformAccessToken) {
        subscriptionPaymentResponse = await this.mercadoPagoPayment(platformAccessToken).get({
          id: String(rawId),
        });
        const externalReference = (subscriptionPaymentResponse as { external_reference?: string })
          .external_reference;
        if (externalReference)
          subscription =
            await this.subscriptions.findByProviderExternalReference(externalReference);
      }
    }
    if (subscription) {
      const platformAccessToken = this.config.get<string>('mercadopago.accessToken');
      if (!platformAccessToken) return { received: true };
      const response =
        subscriptionPaymentResponse ??
        (await this.mercadoPagoPayment(platformAccessToken).get({ id: String(rawId) }));
      const paymentStatus = this.mapPaymentStatus(response.status);
      if (paymentStatus === PaymentStatus.APPROVED)
        await this.subscriptions.activateMonthly(
          subscription.userId,
          String(rawId),
          response.status ?? 'approved',
          this.jsonValue(response),
        );
      else
        await this.subscriptions.recordPaymentStatus(
          subscription.userId,
          String(rawId),
          response.status ?? 'pending',
          this.jsonValue(response),
        );
      return { received: true };
    }
    if (!localPayment) return { received: true };
    const sellerAccessToken = await this.mercadoPagoAccessToken(
      localPayment.order.items[0]?.producerId,
    );
    const response = await this.mercadoPagoPayment(sellerAccessToken).get({ id: String(rawId) });
    await this.applyOrderPayment(localPayment.orderId, localPayment.id, response);
    return { received: true };
  }

  private async applyOrderPayment(
    orderId: string,
    paymentId: string,
    response: MercadoPagoPaymentResponse,
  ) {
    const next = this.mapPaymentStatus(response.status);
    const applied = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
      const order = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
      const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
      if (
        Math.round(Number(response.transaction_amount) * 100) !== order.totalCents ||
        response.currency_id !== order.currency ||
        response.external_reference !== order.externalReference
      )
        throw new BadRequestException('El pago del proveedor no coincide con la orden.');
      if (!canApplyPaymentStatus(payment.status, next)) return false;
      await tx.payment.update({
        where: { id: paymentId },
        data: {
          providerPaymentId: response.id?.toString(),
          status: next,
          statusDetail: response.status_detail ?? null,
          raw: this.jsonValue(response),
        },
      });
      if (next === PaymentStatus.APPROVED) {
        await this.lockExclusivePurchases(orderId, tx);
        await tx.purchaseContract.updateMany({
          where: { orderItem: { orderId } },
          data: { status: PurchaseContractStatus.ACTIVE },
        });
      }
      if ([PaymentStatus.REFUNDED, PaymentStatus.CHARGED_BACK].includes(next as never))
        await tx.purchaseContract.updateMany({
          where: { orderItem: { orderId } },
          data: { status: PurchaseContractStatus.VOID },
        });
      if ([PaymentStatus.REJECTED, PaymentStatus.CANCELLED].includes(next as never))
        await tx.beat.updateMany({
          where: { exclusiveReservedOrderId: orderId, exclusiveSoldAt: null },
          data: { exclusiveReservedOrderId: null },
        });
      await tx.order.update({
        where: { id: orderId },
        data: { status: this.mapOrderStatus(next) },
      });
      await this.settleCouponRedemption(tx, orderId, next);
      return true;
    });
    if (!applied) return;
    // These operations are retryable and must never change the financial result.
    try {
      if (next === PaymentStatus.APPROVED) {
        await this.rewards.awardReferralForPaidOrder(orderId);
        await this.receipts?.enqueue('order', orderId);
      } else if ([PaymentStatus.REFUNDED, PaymentStatus.CHARGED_BACK].includes(next as never)) {
        await this.rewards.reverseReferralForRefundedOrder(orderId);
      }
    } catch (error) {
      this.logger.error(
        `Post-payment work pending for ${orderId}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  private async applyDigitalPayment(id: string, response: MercadoPagoPaymentResponse) {
    const next = this.mapPaymentStatus(response.status);
    const applied = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM digital_product_purchases WHERE id = ${id}::uuid FOR UPDATE`;
      const purchase = await tx.digitalProductPurchase.findUniqueOrThrow({ where: { id } });
      if (
        Math.round(Number(response.transaction_amount) * 100) !== purchase.priceCents ||
        response.currency_id !== purchase.currency ||
        (purchase.externalReference && response.external_reference !== purchase.externalReference)
      )
        throw new BadRequestException('El pago del proveedor no coincide con la compra.');
      const current =
        purchase.status === 'PAID'
          ? PaymentStatus.APPROVED
          : purchase.status === 'REFUNDED'
            ? PaymentStatus.REFUNDED
            : purchase.status === 'CANCELLED'
              ? PaymentStatus.CANCELLED
              : PaymentStatus.PENDING;
      if (!canApplyPaymentStatus(current, next)) return false;
      const status =
        next === PaymentStatus.APPROVED
          ? DigitalPurchaseStatus.PAID
          : [PaymentStatus.REFUNDED, PaymentStatus.CHARGED_BACK].includes(next as never)
            ? DigitalPurchaseStatus.REFUNDED
            : [PaymentStatus.CANCELLED, PaymentStatus.REJECTED].includes(next as never)
              ? DigitalPurchaseStatus.CANCELLED
              : DigitalPurchaseStatus.PENDING;
      await tx.digitalProductPurchase.update({
        where: { id },
        data: { status, providerPaymentId: response.id?.toString() },
      });
      if (status !== DigitalPurchaseStatus.PENDING)
        await tx.digitalPurchaseContract.updateMany({
          where: { purchaseId: id },
          data: {
            status:
              status === DigitalPurchaseStatus.PAID
                ? PurchaseContractStatus.ACTIVE
                : PurchaseContractStatus.VOID,
          },
        });
      return status === DigitalPurchaseStatus.PAID;
    });
    if (applied) await this.receipts?.enqueue('digital', id);
  }

  private async applyServicePayment(id: string, response: MercadoPagoPaymentResponse) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM service_orders WHERE id = ${id}::uuid FOR UPDATE`;
      const order = await tx.serviceOrder.findUniqueOrThrow({ where: { id } });
      if (
        Math.round(Number(response.transaction_amount) * 100) !== order.agreedPriceCents ||
        response.currency_id !== (this.config.get<string>('mercadopago.currencyId') ?? 'ARS') ||
        (order.externalReference && response.external_reference !== order.externalReference)
      )
        throw new BadRequestException('El pago del proveedor no coincide con el pedido.');
      const next = this.mapPaymentStatus(response.status);
      if (!canApplyPaymentStatus(order.paymentStatus, next)) return;
      await tx.serviceOrder.update({
        where: { id },
        data: {
          providerPaymentId: response.id?.toString(),
          paymentStatus: next,
          ...(next === PaymentStatus.APPROVED && order.status === ServiceOrderStatus.REQUESTED
            ? { status: ServiceOrderStatus.ACCEPTED }
            : {}),
          ...([
            PaymentStatus.REFUNDED,
            PaymentStatus.CHARGED_BACK,
            PaymentStatus.CANCELLED,
          ].includes(next as never)
            ? { status: ServiceOrderStatus.CANCELLED }
            : {}),
        },
      });
    });
  }

  async reconcileDigitalPayment(id: string) {
    const purchase = await this.prisma.digitalProductPurchase.findUnique({
      where: { id },
      include: { product: { select: { ownerId: true } } },
    });
    if (!purchase) return;
    const client = this.mercadoPagoPayment(
      await this.mercadoPagoAccessToken(purchase.product.ownerId),
    );
    const response = purchase.providerPaymentId
      ? await client.get({ id: purchase.providerPaymentId })
      : purchase.externalReference
        ? (
            await client.search({ options: { external_reference: purchase.externalReference } })
          ).results?.find((item) => item.external_reference === purchase.externalReference)
        : null;
    if (response?.id)
      await this.applyDigitalPayment(
        id,
        purchase.providerPaymentId
          ? (response as MercadoPagoPaymentResponse)
          : await client.get({ id: String(response.id) }),
      );
  }

  async reconcileServicePayment(id: string) {
    const order = await this.prisma.serviceOrder.findUnique({ where: { id } });
    if (!order || (!order.providerPaymentId && !order.externalReference)) return;
    const client = this.mercadoPagoPayment(await this.mercadoPagoAccessToken(order.producerId));
    const response = order.providerPaymentId
      ? await client.get({ id: order.providerPaymentId })
      : (
          await client.search({ options: { external_reference: order.externalReference! } })
        ).results?.find((item) => item.external_reference === order.externalReference);
    if (response?.id)
      await this.applyServicePayment(
        id,
        order.providerPaymentId
          ? (response as MercadoPagoPaymentResponse)
          : await client.get({ id: String(response.id) }),
      );
  }

  async reconcileOrderPayment(orderId: string): Promise<void> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        payments: { orderBy: { createdAt: 'desc' }, take: 1 },
        items: { take: 1, select: { producerId: true } },
      },
    });
    const payment = order?.payments[0];
    if (!order || !payment) return;
    const client = this.mercadoPagoPayment(
      await this.mercadoPagoAccessToken(order.items[0]?.producerId),
    );
    const response = payment.providerPaymentId
      ? await client.get({ id: payment.providerPaymentId })
      : (
          await client.search({ options: { external_reference: order.externalReference } })
        ).results?.find((item) => item.external_reference === order.externalReference);
    if (response?.id)
      await this.applyOrderPayment(
        order.id,
        payment.id,
        payment.providerPaymentId
          ? (response as MercadoPagoPaymentResponse)
          : await client.get({ id: String(response.id) }),
      );
  }

  async getOrderStatus(id: string, buyerId?: string, accessToken?: string) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      select: {
        id: true,
        buyerId: true,
        guestAccessTokenHash: true,
        guestAccessTokenExpiresAt: true,
        status: true,
        currency: true,
        totalCents: true,
        createdAt: true,
        payments: { select: { status: true, statusDetail: true } },
      },
    });
    if (!order) throw new BadRequestException('Orden no encontrada.');
    const ownsOrder = buyerId && order.buyerId === buyerId;
    const hasGuestAccess =
      !order.buyerId &&
      matchesPurchaseAccessToken(
        order.guestAccessTokenHash,
        order.guestAccessTokenExpiresAt,
        accessToken,
      );
    if (!ownsOrder && !hasGuestAccess) throw new NotFoundException('Compra no encontrada.');
    return {
      id: order.id,
      status: order.status,
      currency: order.currency,
      totalCents: order.totalCents,
      createdAt: order.createdAt,
      payments: order.payments,
    };
  }

  private async resolveCoupon(
    ownerId: string,
    code: string | undefined,
    amountCents: number,
    beatIds: string[],
  ) {
    if (!code?.trim()) return { couponId: undefined, discountCents: 0, maxRedemptions: null };
    const coupon = await this.prisma.coupon.findUnique({
      where: { ownerId_code: { ownerId, code: code.trim().toUpperCase() } },
      include: { beats: { select: { beatId: true } } },
    });
    const now = new Date();
    if (
      !coupon ||
      !coupon.active ||
      (coupon.startsAt && coupon.startsAt > now) ||
      (coupon.expiresAt && coupon.expiresAt < now)
    )
      throw new BadRequestException('El cupón no es válido o está vencido.');
    if (coupon.maxRedemptions !== null && coupon.usedCount >= coupon.maxRedemptions)
      throw new BadRequestException('El cupón alcanzó su límite de usos.');
    if (amountCents < coupon.minimumAmountCents)
      throw new BadRequestException(
        `El cupón requiere un mínimo de ${(coupon.minimumAmountCents / 100).toFixed(2)}.`,
      );
    const eligible =
      coupon.beats.length === 0 ||
      beatIds.every((beatId) => coupon.beats.some((item) => item.beatId === beatId));
    if (!eligible)
      throw new BadRequestException('El cupón no aplica a todos los beats seleccionados.');
    const discountCents =
      coupon.discountType === DiscountType.PERCENTAGE
        ? Math.min(amountCents, Math.round((amountCents * coupon.discountValue) / 100))
        : Math.min(amountCents, coupon.discountValue);
    return { couponId: coupon.id, discountCents, maxRedemptions: coupon.maxRedemptions };
  }

  private async settleCouponRedemption(
    transaction: Prisma.TransactionClient,
    orderId: string,
    paymentStatus: PaymentStatus,
  ): Promise<void> {
    if (paymentStatus === PaymentStatus.PENDING || paymentStatus === PaymentStatus.IN_PROCESS)
      return;

    const order = await transaction.order.findUnique({
      where: { id: orderId },
      select: {
        couponId: true,
        couponRedemptionReserved: true,
        couponRedemptionCounted: true,
      },
    });
    if (!order?.couponId) return;

    if (paymentStatus === PaymentStatus.REJECTED || paymentStatus === PaymentStatus.CANCELLED) {
      if (!order.couponRedemptionReserved) return;
      const released = await transaction.order.updateMany({
        where: { id: orderId, couponRedemptionReserved: true },
        data: { couponRedemptionReserved: false, couponRedemptionCounted: false },
      });
      if (released.count === 1) {
        await transaction.coupon.updateMany({
          where: { id: order.couponId, usedCount: { gt: 0 } },
          data: { usedCount: { decrement: 1 } },
        });
      }
      return;
    }

    if (order.couponRedemptionReserved) {
      await transaction.order.updateMany({
        where: { id: orderId, couponRedemptionReserved: true },
        data: { couponRedemptionReserved: false },
      });
    }
    if (!order.couponRedemptionCounted) {
      const counted = await transaction.order.updateMany({
        where: { id: orderId, couponRedemptionCounted: false },
        data: { couponRedemptionCounted: true },
      });
      if (counted.count === 1) {
        await transaction.coupon.update({
          where: { id: order.couponId },
          data: { usedCount: { increment: 1 } },
        });
      }
    }
  }

  private async resolveReferralCode(
    code: string | undefined,
    buyerId?: string,
    buyerEmail?: string,
  ) {
    if (!code?.trim()) return undefined;
    const normalized = code.trim().toUpperCase();
    const producer = await this.prisma.user.findFirst({
      where: { referralCode: normalized, role: UserRole.PRODUCER, isActive: true },
      select: { id: true, email: true },
    });
    if (!producer) throw new BadRequestException('El código de invitación no es válido.');
    if (
      buyerId === producer.id ||
      (buyerEmail && buyerEmail.trim().toLowerCase() === producer.email.toLowerCase())
    )
      throw new BadRequestException('No podés usar tu propio código de invitación.');
    return { code: normalized, producerId: producer.id };
  }

  private purchaseLine(
    beat: {
      id: string;
      title: string;
    },
    license: {
      id: string;
      name: string;
      priceCents: number;
      deliveryFormat: string;
      maxStreams: number | null;
      maxDownloads: number | null;
      maxVideos: number | null;
      commercialUse: boolean;
      exclusive: boolean;
      includesStems: boolean;
      requiresCredit: boolean;
      terms: string | null;
      version: number;
      contractVersion: string;
    },
    fileNames: string[],
  ): PurchaseLine {
    return {
      beatId: beat.id,
      licenseId: license.id,
      title: beat.title,
      licenseName: license.name,
      priceCents: license.priceCents,
      deliveryFormat: license.deliveryFormat,
      maxStreams: license.maxStreams,
      maxDownloads: license.maxDownloads,
      maxVideos: license.maxVideos,
      commercialUse: license.commercialUse,
      exclusive: license.exclusive,
      includesStems: license.includesStems,
      requiresCredit: license.requiresCredit,
      terms: license.terms,
      licenseVersion: license.version,
      contractVersion: license.contractVersion,
      fileNames,
    };
  }

  private deliveryFileNames(beat: {
    files?: Array<{ asset: { originalName: string } }>;
    audioAsset?: { originalName: string } | null;
  }): string[] {
    const names = beat.files?.map((file) => file.asset.originalName).filter(Boolean) ?? [];
    return names.length > 0
      ? names
      : beat.audioAsset?.originalName
        ? [beat.audioAsset.originalName]
        : [];
  }

  private offerLicenseSnapshot(
    snapshotValue: Prisma.JsonValue,
    current: {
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
      version: number;
      contractVersion: string;
    },
  ) {
    const snapshot =
      snapshotValue && typeof snapshotValue === 'object' && !Array.isArray(snapshotValue)
        ? (snapshotValue as Record<string, unknown>)
        : {};
    return {
      id: current.id,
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
      includesStems:
        typeof snapshot.includesStems === 'boolean'
          ? snapshot.includesStems
          : current.includesStems,
      terms: typeof snapshot.terms === 'string' ? snapshot.terms : current.terms,
      requiresCredit:
        typeof snapshot.requiresCredit === 'boolean'
          ? snapshot.requiresCredit
          : current.requiresCredit,
      version: current.version,
      contractVersion: String(snapshot.contractVersion ?? current.contractVersion),
    };
  }

  private contractContent(
    line: PurchaseLine,
    buyerEmail: string,
    currency: string,
    installments: number,
    generatedAt: Date,
  ): string {
    const limit = (value: number | null) =>
      value === null ? 'Sin límite configurado' : value.toLocaleString('es-AR');
    return [
      'CONTRATO DE LICENCIA DE BEAT — MUNDO SONORO',
      `Beat: ${line.title}`,
      `Licencia: ${line.licenseName}`,
      `Versión de licencia: ${line.licenseVersion}`,
      `Versión legal del contrato: ${line.contractVersion}`,
      `Comprador: ${buyerEmail.trim().toLowerCase()}`,
      `Fecha de generación: ${generatedAt.toISOString()}`,
      `Precio: ${(line.priceCents / 100).toFixed(2)} ${currency}`,
      `Forma de pago: ${installments > 1 ? `${installments} cuotas` : '1 pago'}`,
      `Formato entregado: ${line.deliveryFormat}`,
      `Streams máximos: ${limit(line.maxStreams)}`,
      `Descargas máximas: ${limit(line.maxDownloads)}`,
      `Videos máximos: ${limit(line.maxVideos)}`,
      `Uso comercial: ${line.commercialUse ? 'Sí' : 'No'}`,
      `Exclusiva: ${line.exclusive ? 'Sí' : 'No'}`,
      `Incluye stems: ${line.includesStems ? 'Sí' : 'No'}`,
      `Requiere crédito: ${line.requiresCredit ? 'Sí' : 'No'}`,
      '',
      'ARCHIVOS ENTREGADOS:',
      ...(line.fileNames.length > 0
        ? line.fileNames.map((fileName) => `- ${fileName}`)
        : ['- No hay archivos publicados al momento de generar el contrato.']),
      '',
      'DERECHOS SOBRE EL MASTER:',
      `- El alcance sobre el master/instrumental se rige por esta licencia: ${line.exclusive ? 'licencia exclusiva' : 'licencia no exclusiva'}.`,
      '- No se transfiere ninguna titularidad o facultad que no esté indicada expresamente en esta licencia.',
      '',
      'DERECHOS SOBRE LA COMPOSICIÓN:',
      '- La compra de esta licencia no modifica automáticamente la titularidad ni los porcentajes de autoría de la composición.',
      '- Cualquier participación autoral o split de composición debe documentarse en un acuerdo separado.',
      '',
      'PUBLISHING:',
      '- Los derechos de publishing se mantienen según los términos pactados por las partes.',
      '- Si no están especificados en esta licencia, requieren un acuerdo separado.',
      '',
      'Condiciones configuradas por el productor:',
      line.terms?.trim() || 'Sin condiciones adicionales.',
      '',
      'Este contrato refleja la licencia, los archivos y los datos disponibles al momento de la compra. La aceptación de estas condiciones se registra al confirmar la compra y la licencia queda activa únicamente cuando la orden figura como PAID.',
    ].join('\n');
  }

  private contractHash(content: string): string {
    return createHash('sha256').update(content).digest('hex');
  }

  private async activateContracts(orderId: string): Promise<void> {
    await this.prisma.purchaseContract.updateMany({
      where: { orderItem: { orderId } },
      data: { status: PurchaseContractStatus.ACTIVE },
    });
  }

  private async lockExclusivePurchases(
    orderId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: {
        items: {
          where: { exclusive: true },
          select: { beatId: true, licenseId: true, producerId: true },
        },
      },
    });
    for (const item of order.items) {
      const locked = await tx.beat.updateMany({
        where: { id: item.beatId, exclusiveSoldAt: null, exclusiveReservedOrderId: orderId },
        data: { exclusiveSoldAt: new Date() },
      });
      if (locked.count === 0) {
        const beat = await tx.beat.findUnique({
          where: { id: item.beatId },
          select: { exclusiveSoldAt: true, exclusiveReservedOrderId: true },
        });
        if (!beat?.exclusiveSoldAt || beat.exclusiveReservedOrderId !== orderId)
          throw new BadRequestException('La reserva de exclusividad requiere revisión.');
        continue;
      }
      await tx.beatLicense.updateMany({ where: { beatId: item.beatId }, data: { enabled: false } });
      await tx.auditLog.create({
        data: {
          userId: item.producerId,
          action: 'BEAT_EXCLUSIVE_SALE_LOCKED',
          entityType: 'BEAT_LICENSE',
          entityId: item.licenseId,
          metadata: { beatId: item.beatId, orderId },
        },
      });
    }
  }

  private allocatePrices(lines: Array<{ priceCents: number }>, totalCents: number) {
    if (lines.length === 1) return [totalCents];
    const base = lines.reduce((sum, line) => sum + line.priceCents, 0);
    const prices = lines.map((line) => Math.floor((totalCents * line.priceCents) / base));
    prices[prices.length - 1] += totalCents - prices.reduce((sum, value) => sum + value, 0);
    return prices;
  }

  private hashPurchaseAccessToken(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  async sendDigitalReceipt(id: string, retry = false): Promise<void> {
    const apiKey = this.config.get<string>('email.resendApiKey');
    if (!apiKey) return;
    const purchase = await this.prisma.digitalProductPurchase.findUnique({
      where: { id },
      include: { product: { select: { title: true } }, contract: { select: { status: true } } },
    });
    if (
      !purchase ||
      purchase.status !== DigitalPurchaseStatus.PAID ||
      purchase.receiptEmailSentAt ||
      purchase.contract?.status !== PurchaseContractStatus.ACTIVE
    )
      return;
    const copy: Record<string, { subject: string; text: string }> = {
      es: {
        subject: 'Tu sound kit está listo',
        text: 'Para acceder a tu compra, iniciá sesión con un código enviado al email que usaste al comprar.',
      },
      en: {
        subject: 'Your sound kit is ready',
        text: 'To access your purchase, sign in using a code sent to the email used at checkout.',
      },
      pt: {
        subject: 'Seu sound kit está pronto',
        text: 'Para acessar sua compra, entre com um código enviado ao email usado na compra.',
      },
      it: {
        subject: 'Il tuo sound kit è pronto',
        text: 'Per accedere al tuo acquisto, usa un codice inviato all’email utilizzata per acquistare.',
      },
      de: {
        subject: 'Dein Sound-Kit ist bereit',
        text: 'Melde dich mit einem Code an, der an die beim Kauf verwendete E-Mail-Adresse gesendet wird.',
      },
      fr: {
        subject: 'Votre sound kit est prêt',
        text: 'Pour accéder à votre achat, connectez-vous avec un code envoyé à l’adresse utilisée lors de l’achat.',
      },
    };
    const localized = copy[purchase.receiptLanguage] ?? copy.es;
    const siteUrl = this.config.get<string>('app.publicSiteUrl') ?? 'http://localhost:3000/';
    const url = new URL('/purchases', siteUrl).toString();
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `digital-receipt/${id}`,
        },
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          from: this.config.getOrThrow<string>('email.from'),
          to: [purchase.buyerEmail],
          subject: localized.subject,
          text: `${purchase.product.title}\n\n${localized.text}\n${url}`,
        }),
      });
      if (!response.ok) throw new Error(`Resend respondió ${response.status}`);
      await this.prisma.digitalProductPurchase.update({
        where: { id },
        data: { receiptEmailSentAt: new Date() },
      });
    } catch (error) {
      if (retry) throw error;
      this.logger.warn(
        `No se pudo enviar el recibo del kit ${id}: ${error instanceof Error ? error.message : 'error desconocido'}`,
      );
    }
  }

  async sendOrderReceipt(orderId: string, retry = false): Promise<void> {
    const apiKey = this.config.get<string>('email.resendApiKey');
    if (!apiKey) {
      this.logger.warn(`Recibo pendiente para la orden ${orderId}: email no configurado`);
      return;
    }
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        buyerEmail: true,
        buyerId: true,
        currency: true,
        totalCents: true,
        status: true,
        receiptEmailSentAt: true,
        receiptLanguage: true,
        items: {
          select: { title: true, licenseName: true, contract: { select: { status: true } } },
        },
      },
    });
    if (!order || order.status !== OrderStatus.PAID || order.receiptEmailSentAt) return;
    if (
      !order.items.length ||
      order.items.some((item) => item.contract?.status !== PurchaseContractStatus.ACTIVE)
    ) {
      this.logger.warn(`Recibo pendiente para la orden ${orderId}: contrato no activado`);
      return;
    }

    try {
      const siteUrl = this.config.get<string>('app.publicSiteUrl') ?? 'http://localhost:3000/';
      const purchaseUrl = new URL(`/purchase/${order.id}`, siteUrl);
      const copy: Record<
        string,
        {
          subject: string;
          heading: string;
          intro: string;
          portal: string;
          help: string;
          recovery: string;
          locale: string;
        }
      > = {
        es: {
          subject: 'Tu compra en Mundo Sonoro está lista',
          heading: 'Tu compra está lista',
          intro: 'Recibimos tu pago de',
          portal: 'Ver mi compra',
          help: 'Si falta algún archivo, respondé este correo para que podamos ayudarte.',
          recovery: 'Para acceder, iniciá sesión con un código enviado al email de esta compra.',
          locale: 'es-AR',
        },
        en: {
          subject: 'Your Mundo Sonoro purchase is ready',
          heading: 'Your purchase is ready',
          intro: 'We received your payment of',
          portal: 'View my purchase',
          help: 'If any file is missing, reply to this email and we will help.',
          recovery: 'To access it, sign in with a code sent to the email used for this purchase.',
          locale: 'en-US',
        },
        pt: {
          subject: 'Sua compra no Mundo Sonoro está pronta',
          heading: 'Sua compra está pronta',
          intro: 'Recebemos seu pagamento de',
          portal: 'Ver minha compra',
          help: 'Se algum arquivo estiver faltando, responda a este e-mail para receber ajuda.',
          recovery: 'Para acessar, entre com um código enviado ao email usado nesta compra.',
          locale: 'pt-BR',
        },
        it: {
          subject: 'Il tuo acquisto su Mundo Sonoro è pronto',
          heading: 'Il tuo acquisto è pronto',
          intro: 'Abbiamo ricevuto il pagamento di',
          portal: 'Vedi il mio acquisto',
          help: 'Se manca qualche file, rispondi a questa e-mail e ti aiuteremo.',
          recovery: 'Per accedere, usa un codice inviato all’email utilizzata per questo acquisto.',
          locale: 'it-IT',
        },
        de: {
          subject: 'Dein Einkauf bei Mundo Sonoro ist bereit',
          heading: 'Dein Einkauf ist bereit',
          intro: 'Wir haben deine Zahlung über',
          portal: 'Meinen Einkauf ansehen',
          help: 'Falls eine Datei fehlt, antworte auf diese E-Mail und wir helfen dir.',
          recovery:
            'Melde dich mit einem Code an, der an die beim Kauf verwendete E-Mail-Adresse gesendet wird.',
          locale: 'de-DE',
        },
        fr: {
          subject: 'Votre achat Mundo Sonoro est prêt',
          heading: 'Votre achat est prêt',
          intro: 'Nous avons reçu votre paiement de',
          portal: 'Voir mon achat',
          help: 'S’il manque un fichier, répondez à cet e-mail et nous vous aiderons.',
          recovery:
            'Pour y accéder, connectez-vous avec un code envoyé à l’adresse email utilisée pour cet achat.',
          locale: 'fr-FR',
        },
      };
      const localized = copy[order.receiptLanguage] ?? copy.es;
      const escapeHtml = (value: string) =>
        value.replace(
          /[&<>"']/g,
          (character) =>
            ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!,
        );
      const itemList = order.items
        .map((item) => `<li>${escapeHtml(item.title)} · ${escapeHtml(item.licenseName)}</li>`)
        .join('');
      const amount = new Intl.NumberFormat(localized.locale, {
        style: 'currency',
        currency: order.currency,
      }).format(order.totalCents / 100);
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `receipt/${order.id}`,
        },
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          from: this.config.getOrThrow<string>('email.from'),
          to: [order.buyerEmail],
          subject: localized.subject,
          text: `${localized.intro} ${amount}. ${localized.portal}: ${purchaseUrl.toString()}${order.buyerId ? '' : `\n${localized.recovery}`}`,
          html: `<div style="font-family:Arial,sans-serif;color:#171b11;max-width:600px;margin:0 auto;padding:32px"><h1>${localized.heading}</h1><p>${localized.intro} <strong>${amount}</strong>.</p><ul>${itemList}</ul><p><a href="${escapeHtml(purchaseUrl.toString())}" style="display:inline-block;background:#d8fa6d;color:#0b0d0b;padding:14px 22px;border-radius:999px;text-decoration:none;font-weight:bold">${localized.portal}</a></p>${order.buyerId ? '' : `<p>${localized.recovery}</p>`}<p style="font-size:12px;color:#626a57">Orden ${order.id}. ${localized.help}</p></div>`,
        }),
      });
      if (!response.ok) throw new Error(`Resend respondió ${response.status}`);
      await this.prisma.order.update({
        where: { id: order.id },
        data: { receiptEmailSentAt: new Date() },
      });
    } catch (error) {
      if (retry) throw error;
      this.logger.warn(
        `No se pudo enviar el recibo de la orden ${order.id}: ${error instanceof Error ? error.message : 'error desconocido'}`,
      );
    }
  }

  private normalizeIdempotencyKey(value?: string): string | undefined {
    const normalized = value?.trim();
    if (!normalized) return undefined;
    if (normalized.length < 8 || normalized.length > 128)
      throw new BadRequestException(
        'La clave de idempotencia debe tener entre 8 y 128 caracteres.',
      );
    return normalized;
  }

  private verifyMercadoPagoWebhookSignature(
    payload: MercadoPagoWebhook,
    query: MercadoPagoWebhook,
    signature?: string,
    requestId?: string,
  ): void {
    const secret = this.config.get<string>('mercadopago.webhookSecret');
    if (!secret)
      throw new ServiceUnavailableException('El webhook de Mercado Pago no está configurado.');
    if (!signature || !requestId) throw new UnauthorizedException('Firma de webhook ausente.');
    const signatureValues = Object.fromEntries(
      signature.split(',').map((part) => {
        const [key, ...value] = part.trim().split('=');
        return [key, value.join('=')];
      }),
    );
    const timestamp = signatureValues.ts;
    const receivedHash = signatureValues.v1;
    const rawId = payload.data?.id ?? query.data?.id;
    if (!timestamp || !receivedHash || !rawId)
      throw new UnauthorizedException('Firma de webhook inválida.');
    const manifest = `id:${rawId};request-id:${requestId};ts:${timestamp};`;
    const expectedHash = createHmac('sha256', secret).update(manifest).digest('hex');
    const expected = Buffer.from(expectedHash, 'hex');
    const received = Buffer.from(receivedHash, 'hex');
    if (expected.length !== received.length || !timingSafeEqual(expected, received))
      throw new UnauthorizedException('Firma de webhook inválida.');
    const timestampMs = Number(timestamp) * 1000;
    if (!Number.isFinite(timestampMs) || Math.abs(Date.now() - timestampMs) > 5 * 60 * 1000)
      throw new UnauthorizedException('La firma de webhook expiró.');
  }

  private mercadoPagoPayment(accessToken: string) {
    if (!accessToken)
      throw new ServiceUnavailableException('Mercado Pago todavía no está configurado.');
    return new MercadoPagoPayment(
      new MercadoPagoConfig({ accessToken, options: { timeout: 8000 } }),
    );
  }

  private mercadoPagoOrder(accessToken: string) {
    if (!accessToken)
      throw new ServiceUnavailableException('Mercado Pago todavía no está configurado.');
    return new MercadoPagoOrder(new MercadoPagoConfig({ accessToken, options: { timeout: 8000 } }));
  }

  private async processMercadoPagoOrderWebhook(orderId: string) {
    const accessToken = this.config.get<string>('mercadopago.accessToken');
    if (!accessToken) return { received: true };
    const response = await this.mercadoPagoOrder(accessToken).get({ id: orderId });
    if (!response.external_reference) return { received: true };
    const subscription = await this.subscriptions.findByProviderExternalReference(
      response.external_reference,
    );
    if (!subscription) return { received: true };
    const payment = response.transactions?.payments?.[0];
    const paymentStatus = this.mapPaymentStatus(payment?.status ?? response.status);
    const providerPaymentId = payment?.id ?? orderId;
    if (paymentStatus === PaymentStatus.APPROVED)
      await this.subscriptions.activateMonthly(
        subscription.userId,
        providerPaymentId,
        payment?.status ?? response.status ?? 'processed',
        this.jsonValue(response),
      );
    else
      await this.subscriptions.recordPaymentStatus(
        subscription.userId,
        providerPaymentId,
        payment?.status ?? response.status ?? 'created',
        this.jsonValue(response),
      );
    return { received: true };
  }

  private async exchangeMercadoPagoAuthorizationCode(
    code: string,
  ): Promise<MercadoPagoOAuthResponse> {
    const clientId = this.config.get<string>('mercadopago.appId');
    const clientSecret = this.config.get<string>('mercadopago.clientSecret');
    const redirectUri = this.config.get<string>('mercadopago.oauthRedirectUri');
    if (!clientId || !clientSecret || !redirectUri)
      throw new ServiceUnavailableException('Faltan credenciales de Mercado Pago OAuth.');
    const response = await fetch('https://api.mercadopago.com/oauth/token', {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
      }),
    });
    const data = (await response.json().catch(() => ({}))) as MercadoPagoOAuthResponse & {
      message?: string;
    };
    if (!response.ok)
      throw new BadRequestException(data.message ?? 'Mercado Pago rechazó la autorización.');
    return data;
  }

  private async mercadoPagoAccessToken(userId: string | undefined): Promise<string> {
    if (!userId) throw new BadRequestException('El beat no tiene un productor válido.');
    const connection = await this.prisma.mercadoPagoConnection.findUnique({ where: { userId } });
    if (!connection)
      throw new BadRequestException('El productor todavía no conectó su cuenta de Mercado Pago.');
    const refreshThreshold = new Date(Date.now() + 5 * 60 * 1000);
    if (!connection.tokenExpiresAt || connection.tokenExpiresAt > refreshThreshold)
      return this.decrypt(connection.accessTokenEncrypted);
    if (!connection.refreshTokenEncrypted)
      throw new BadRequestException(
        'La conexión de Mercado Pago expiró. El productor debe reconectarla.',
      );

    const clientId = this.config.get<string>('mercadopago.appId');
    const clientSecret = this.config.get<string>('mercadopago.clientSecret');
    if (!clientId || !clientSecret)
      throw new ServiceUnavailableException('Faltan credenciales de Mercado Pago OAuth.');
    const response = await fetch('https://api.mercadopago.com/oauth/token', {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'refresh_token',
        refresh_token: this.decrypt(connection.refreshTokenEncrypted),
      }),
    });
    const data = (await response.json().catch(() => ({}))) as MercadoPagoOAuthResponse & {
      message?: string;
    };
    if (!response.ok || !data.access_token)
      throw new BadRequestException(data.message ?? 'La conexión de Mercado Pago expiró.');
    await this.prisma.mercadoPagoConnection.update({
      where: { userId },
      data: {
        accessTokenEncrypted: this.encrypt(data.access_token),
        refreshTokenEncrypted: data.refresh_token ? this.encrypt(data.refresh_token) : undefined,
        tokenExpiresAt: data.expires_in ? new Date(Date.now() + data.expires_in * 1000) : null,
      },
    });
    return data.access_token;
  }

  private encryptionKey(): Buffer {
    return createHash('sha256')
      .update(
        this.config.get<string>('mercadopago.encryptionKey') ||
          this.config.getOrThrow<string>('auth.jwtSecret'),
      )
      .digest();
  }

  private encrypt(value: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), iv);
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return [
      iv.toString('base64url'),
      cipher.getAuthTag().toString('base64url'),
      encrypted.toString('base64url'),
    ].join('.');
  }

  private decrypt(value: string): string {
    const [iv, authTag, encrypted] = value.split('.');
    if (!iv || !authTag || !encrypted)
      throw new ServiceUnavailableException('No se pudo descifrar la conexión de Mercado Pago.');
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.encryptionKey(),
      Buffer.from(iv, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(authTag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(encrypted, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }

  private mapPaymentStatus(status?: string): PaymentStatus {
    switch (status) {
      case 'approved':
      case 'processed':
        return PaymentStatus.APPROVED;
      case 'in_process':
      case 'pending':
        return PaymentStatus.IN_PROCESS;
      case 'rejected':
        return PaymentStatus.REJECTED;
      case 'cancelled':
        return PaymentStatus.CANCELLED;
      case 'refunded':
        return PaymentStatus.REFUNDED;
      case 'charged_back':
        return PaymentStatus.CHARGED_BACK;
      default:
        return PaymentStatus.PENDING;
    }
  }

  private digitalProductContract(
    product: { title: string; soundCount: number },
    license: {
      name: string;
      kind: SoundKitLicenseKind;
      priceCents: number;
      commercialUse: boolean;
      deliveryFormat: string;
      requiresCredit: boolean;
      futureParticipation: boolean;
      profitShareBps: number;
      publishingShareBps: number;
      terms: string | null;
      version: number;
      contractVersion: string;
    },
    collaborators: Array<{
      name: string;
      role: string | null;
      profitShareBps: number;
      publishingShareBps: number;
    }>,
    buyerEmail: string,
    purchaseId?: string,
  ) {
    const collaboratorLines = collaborators.length
      ? collaborators
          .map(
            (item) =>
              `- ${item.name}${item.role ? ` (${item.role})` : ''}: profit share ${item.profitShareBps / 100}% · publishing share ${item.publishingShareBps / 100}%.`,
          )
          .join('\n')
      : '- El productor titular declara no haber informado colaboradores adicionales.';
    return [
      'CONTRATO DE LICENCIA DE SOUND KIT — MUNDO SONORO',
      '',
      `Compra: ${purchaseId ?? 'pendiente de generar'}`,
      `Comprador: ${buyerEmail}`,
      `Producto: ${product.title}`,
      `Cantidad de sonidos declarada: ${product.soundCount ?? 0}`,
      `Licencia: ${license.name}`,
      `Versión de licencia: ${license.version}`,
      `Versión legal del contrato: ${license.contractVersion}`,
      `Modalidad: ${license.kind === SoundKitLicenseKind.FUTURE_PARTICIPATION ? 'participación futura' : 'royalty-free'}`,
      `Precio: ${license.priceCents} centavos de la moneda de la orden`,
      '',
      'ALCANCE:',
      `- El comprador recibe acceso a los archivos digitales entregables del sound kit y puede utilizarlos según esta licencia.${license.commercialUse ? ' Se permite el uso comercial.' : ' No se permite el uso comercial.'}`,
      `- Formato de entrega: ${license.deliveryFormat}.`,
      `- Crédito requerido: ${license.requiresCredit ? 'sí' : 'no'}.`,
      '',
      'PARTICIPACIÓN:',
      license.futureParticipation
        ? `- La licencia contempla una participación futura de ${license.profitShareBps / 100}% sobre profit share y ${license.publishingShareBps / 100}% sobre publishing share, según los usos y liquidaciones que correspondan.`
        : '- Esta licencia es royalty-free y no genera participación futura para el vendedor por los usos posteriores del comprador.',
      '',
      'COLABORADORES DECLARADOS:',
      collaboratorLines,
      '',
      `Términos específicos: ${license.terms?.trim() || 'No se agregaron términos adicionales.'}`,
      '',
      'La licencia y estos términos quedan congelados en este contrato cuando la orden figura como PAID. Los cambios posteriores del sound kit o de sus licencias no modifican esta compra histórica.',
    ].join('\n');
  }

  private mapOrderStatus(status: PaymentStatus): OrderStatus {
    if (status === PaymentStatus.APPROVED) return OrderStatus.PAID;
    if (status === PaymentStatus.REJECTED) return OrderStatus.REJECTED;
    if (status === PaymentStatus.CANCELLED) return OrderStatus.CANCELLED;
    if (status === PaymentStatus.REFUNDED) return OrderStatus.REFUNDED;
    return OrderStatus.PENDING;
  }

  private jsonValue(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
