/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DigitalProductFileRole,
  DigitalProductVisibility,
  DigitalProductStatus,
  DigitalProductType,
  DigitalPurchaseStatus,
  FileAssetKind,
  FileAssetStatus,
  Prisma,
  ServiceOfferingStatus,
  ServiceOrderStatus,
  SoundKitLicenseKind,
} from '@prisma/client';
import { matchesPurchaseAccessToken } from '../../common/services/purchase-access-token';
import { PrismaService } from '../../database/prisma.service';
import { FilesService } from '../files/files.service';
import { IdentityService } from '../identity/identity.service';
import {
  AttachDigitalProductFileDto,
  AttachDigitalProductPreviewDto,
  AttachServiceOrderFileDto,
  CreateDigitalProductDto,
  CreateDigitalProductCollaboratorDto,
  CreateDigitalProductLicenseDto,
  CreateServiceOfferingDto,
  CreateServiceOrderDto,
  DeliverServiceOrderDto,
  UpdateDigitalProductDto,
  UpdateDigitalProductLicenseDto,
  UpdateServiceOfferingDto,
  UpdateServiceOrderStatusDto,
} from './products.dto';

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly identity: IdentityService,
    private readonly config: ConfigService,
  ) {}

  async createDigitalProduct(ownerId: string, dto: CreateDigitalProductDto) {
    const status = dto.status ?? DigitalProductStatus.DRAFT;
    if (status === DigitalProductStatus.PUBLISHED) {
      throw new BadRequestException(
        'Primero creá el kit como borrador, agregá un archivo descargable y después publicalo.',
      );
    }
    const previewAssetIds = [
      ...new Set([dto.previewAudioAssetId, ...(dto.previewAudioAssetIds ?? [])]),
    ];
    for (const assetId of previewAssetIds)
      await this.assertAsset(ownerId, assetId, FileAssetKind.AUDIO);
    if (dto.coverAssetId) await this.assertAsset(ownerId, dto.coverAssetId, FileAssetKind.IMAGE);
    const visibility = dto.visibility ?? DigitalProductVisibility.PRIVATE;
    this.validateCollaborators(dto.collaborators ?? []);
    const product = await this.prisma.digitalProduct.create({
      data: {
        ownerId,
        title: dto.title.trim(),
        slug: await this.uniqueSlug(dto.title, 'kit'),
        description: dto.description?.trim() || null,
        type: dto.type ?? DigitalProductType.SOUND_KIT,
        tags: this.normalizeTags(dto.tags),
        genre: dto.genre?.trim() || null,
        bpm: dto.bpm,
        priceCents: dto.priceCents,
        soundCount: dto.soundCount ?? 0,
        licenseName: dto.licenseName.trim(),
        licenseTerms: dto.licenseTerms?.trim() || null,
        clearanceNote: dto.clearanceNote?.trim() || null,
        previewAudioAssetId: previewAssetIds[0],
        coverAssetId: dto.coverAssetId,
        visibility,
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null,
        licenses: {
          create: this.licenseData(dto.licenses, dto.licenseName, dto.priceCents, dto.licenseTerms),
        },
        previews: {
          create: previewAssetIds.map((assetId, index) => ({
            assetId,
            label: index === 0 ? 'Preview principal' : `Preview ${index + 1}`,
            sortOrder: index,
          })),
        },
        collaborators: dto.collaborators?.length
          ? { create: dto.collaborators.map((item, index) => this.collaboratorData(item, index)) }
          : undefined,
        status,
      },
      include: this.productInclude(),
    });
    return this.productView(product, true);
  }

  async listMineDigitalProducts(ownerId: string) {
    const products = await this.prisma.digitalProduct.findMany({
      where: { ownerId },
      orderBy: { createdAt: 'desc' },
      include: this.productInclude(),
    });
    return Promise.all(products.map((product) => this.productView(product, true)));
  }

  async updateDigitalProduct(ownerId: string, id: string, dto: UpdateDigitalProductDto) {
    const current = await this.findOwnedProduct(ownerId, id);
    const resultingStatus = dto.status ?? current.status;
    if (resultingStatus === DigitalProductStatus.PUBLISHED)
      await this.assertPublishableProduct(current.id, ownerId);
    if (dto.previewAudioAssetId)
      await this.assertAsset(ownerId, dto.previewAudioAssetId, FileAssetKind.AUDIO);
    if (dto.coverAssetId) await this.assertAsset(ownerId, dto.coverAssetId, FileAssetKind.IMAGE);
    const product = await this.prisma.digitalProduct.update({
      where: { id: current.id },
      data: {
        ...(dto.title !== undefined
          ? { title: dto.title.trim(), slug: await this.uniqueSlug(dto.title, 'kit', id) }
          : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.type !== undefined ? { type: dto.type } : {}),
        ...(dto.tags !== undefined ? { tags: this.normalizeTags(dto.tags) } : {}),
        ...(dto.genre !== undefined ? { genre: dto.genre?.trim() || null } : {}),
        ...(dto.bpm !== undefined ? { bpm: dto.bpm } : {}),
        ...(dto.priceCents !== undefined ? { priceCents: dto.priceCents } : {}),
        ...(dto.soundCount !== undefined ? { soundCount: dto.soundCount } : {}),
        ...(dto.licenseName !== undefined ? { licenseName: dto.licenseName.trim() } : {}),
        ...(dto.licenseTerms !== undefined
          ? { licenseTerms: dto.licenseTerms?.trim() || null }
          : {}),
        ...(dto.clearanceNote !== undefined
          ? { clearanceNote: dto.clearanceNote?.trim() || null }
          : {}),
        ...(dto.previewAudioAssetId !== undefined
          ? { previewAudioAssetId: dto.previewAudioAssetId }
          : {}),
        ...(dto.coverAssetId !== undefined ? { coverAssetId: dto.coverAssetId } : {}),
        ...(dto.scheduledAt !== undefined
          ? { scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null }
          : {}),
        ...(dto.visibility !== undefined ? { visibility: dto.visibility } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
      },
      include: this.productInclude(),
    });
    return this.productView(product, true);
  }

  async attachDigitalProductFile(
    ownerId: string,
    productId: string,
    dto: AttachDigitalProductFileDto,
  ) {
    await this.findOwnedProduct(ownerId, productId);
    const asset = await this.assertAsset(ownerId, dto.assetId, undefined, [
      FileAssetKind.DOCUMENT,
      FileAssetKind.STEMS,
      FileAssetKind.MIDI,
    ]);
    return this.prisma.digitalProductFile.create({
      data: {
        productId,
        assetId: asset.id,
        role: dto.role ?? DigitalProductFileRole.DOWNLOAD,
        label: dto.label?.trim() || null,
        sortOrder: dto.sortOrder ?? 0,
      },
      include: { asset: true },
    });
  }

  async attachDigitalProductPreview(
    ownerId: string,
    productId: string,
    dto: AttachDigitalProductPreviewDto,
  ) {
    await this.findOwnedProduct(ownerId, productId);
    await this.assertAsset(ownerId, dto.assetId, FileAssetKind.AUDIO);
    return this.prisma.digitalProductPreview.create({
      data: {
        productId,
        assetId: dto.assetId,
        label: dto.label?.trim() || null,
        sortOrder: dto.sortOrder ?? 0,
      },
      include: { asset: true },
    });
  }

  async createDigitalProductLicense(
    ownerId: string,
    productId: string,
    dto: CreateDigitalProductLicenseDto,
  ) {
    await this.findOwnedProduct(ownerId, productId);
    this.validateLicense(dto);
    return this.prisma.digitalProductLicense.create({
      data: { productId, ...this.licenseData([dto])[0] },
    });
  }

  async updateDigitalProductLicense(
    ownerId: string,
    productId: string,
    licenseId: string,
    dto: UpdateDigitalProductLicenseDto,
  ) {
    await this.findOwnedProduct(ownerId, productId);
    const current = await this.prisma.digitalProductLicense.findFirst({
      where: { id: licenseId, productId },
    });
    if (!current) throw new NotFoundException('Licencia de sound kit no encontrada.');
    const merged = { ...current, ...dto } as CreateDigitalProductLicenseDto;
    this.validateLicense(merged);
    return this.prisma.digitalProductLicense.update({
      where: { id: licenseId },
      data: {
        ...(dto.kind !== undefined ? { kind: dto.kind } : {}),
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.priceCents !== undefined ? { priceCents: dto.priceCents } : {}),
        ...(dto.deliveryFormat !== undefined
          ? { deliveryFormat: dto.deliveryFormat?.trim() || 'ZIP / archivos digitales' }
          : {}),
        ...(dto.terms !== undefined ? { terms: dto.terms?.trim() || null } : {}),
        ...(dto.royaltyFree !== undefined ? { royaltyFree: dto.royaltyFree } : {}),
        ...(dto.futureParticipation !== undefined
          ? { futureParticipation: dto.futureParticipation }
          : {}),
        ...(dto.profitShareBps !== undefined ? { profitShareBps: dto.profitShareBps } : {}),
        ...(dto.publishingShareBps !== undefined
          ? { publishingShareBps: dto.publishingShareBps }
          : {}),
        ...(dto.commercialUse !== undefined ? { commercialUse: dto.commercialUse } : {}),
        ...(dto.requiresCredit !== undefined ? { requiresCredit: dto.requiresCredit } : {}),
        ...(dto.contractVersion !== undefined
          ? { contractVersion: dto.contractVersion.trim() || '1.0' }
          : {}),
        ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        version: { increment: 1 },
      },
    });
  }

  async listDigitalProductLicenseSales(ownerId: string, productId: string) {
    await this.findOwnedProduct(ownerId, productId);
    const purchases = await this.prisma.digitalProductPurchase.findMany({
      where: { productId },
      orderBy: { createdAt: 'desc' },
      include: {
        license: true,
        contract: true,
        buyer: { select: { id: true, displayName: true, email: true } },
      },
    });
    return purchases.map((purchase) => ({
      id: purchase.id,
      status: purchase.status,
      buyerEmail: purchase.buyerEmail,
      buyer: purchase.buyer,
      priceCents: purchase.priceCents,
      currency: purchase.currency,
      licenseId: purchase.licenseId,
      licenseName: purchase.licenseNameSnapshot ?? purchase.license?.name ?? 'Licencia histórica',
      licenseKind:
        purchase.licenseKindSnapshot ?? purchase.license?.kind ?? SoundKitLicenseKind.ROYALTY_FREE,
      profitShareBps: purchase.profitShareBps,
      publishingShareBps: purchase.publishingShareBps,
      contractId: purchase.contract?.id ?? null,
      contractStatus: purchase.contract?.status ?? null,
      createdAt: purchase.createdAt.toISOString(),
      updatedAt: purchase.updatedAt.toISOString(),
    }));
  }

  async listPublicDigitalProducts(q?: string, type?: DigitalProductType, page = 1, pageSize = 30) {
    const search = q?.trim().slice(0, 120);
    const products = await this.prisma.digitalProduct.findMany({
      where: {
        status: DigitalProductStatus.PUBLISHED,
        visibility: DigitalProductVisibility.PUBLIC,
        owner: { isActive: true, role: 'PRODUCER' },
        ...(type ? { type } : {}),
        AND: [
          { OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }] },
          ...(search
            ? [
                {
                  OR: [
                    { title: { contains: search, mode: 'insensitive' as const } },
                    { description: { contains: search, mode: 'insensitive' as const } },
                    { genre: { contains: search, mode: 'insensitive' as const } },
                    {
                      owner: { displayName: { contains: search, mode: 'insensitive' as const } },
                    },
                  ],
                },
              ]
            : []),
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        ...this.productInclude(false),
        owner: { select: { username: true, displayName: true } },
      },
    });
    return Promise.all(
      products.map(async (product: any) => ({
        ...(await this.productView(product, false)),
        producer: {
          username: product.owner.username ?? this.identity.slugify(product.owner.displayName),
          displayName: product.owner.displayName,
        },
      })),
    );
  }

  async getPublicDigitalProduct(idOrSlug: string) {
    const product = await this.prisma.digitalProduct.findFirst({
      where: {
        OR: [{ id: idOrSlug }, { slug: idOrSlug }],
        status: DigitalProductStatus.PUBLISHED,
        visibility: { in: [DigitalProductVisibility.PUBLIC, DigitalProductVisibility.UNLISTED] },
        AND: [{ OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }] }],
        owner: { isActive: true, role: 'PRODUCER' },
      },
      include: {
        ...this.productInclude(false),
        owner: { select: { username: true, displayName: true } },
      },
    });
    if (!product) throw new NotFoundException('Sound kit no encontrado.');
    return {
      ...(await this.productView(product, false)),
      producer: {
        username: product.owner.username ?? this.identity.slugify(product.owner.displayName),
        displayName: product.owner.displayName,
      },
    };
  }

  async createServiceOffering(ownerId: string, dto: CreateServiceOfferingDto) {
    const offering = await this.prisma.serviceOffering.create({
      data: {
        ownerId,
        title: dto.title.trim(),
        slug: await this.uniqueSlug(dto.title, 'servicio'),
        category: dto.category,
        description: dto.description.trim(),
        priceCents: dto.priceCents,
        minimumPriceCents: dto.minimumPriceCents,
        deliveryDays: dto.deliveryDays,
        revisionsIncluded: dto.revisionsIncluded,
        licenseName: dto.licenseName?.trim() || 'Licencia de servicio',
        licenseTerms: dto.licenseTerms?.trim() || null,
        contractVersion: dto.contractVersion?.trim() || '1.0',
        packages: dto.packages as Prisma.InputJsonValue | undefined,
        includes: dto.includes.map((value) => value.trim()).filter(Boolean),
        status: dto.status ?? ServiceOfferingStatus.DRAFT,
      },
    });
    return this.serviceOfferingView(offering);
  }

  async listMineServiceOfferings(ownerId: string) {
    const offerings = await this.prisma.serviceOffering.findMany({
      where: { ownerId },
      orderBy: { createdAt: 'desc' },
    });
    return offerings.map((offering) => this.serviceOfferingView(offering));
  }

  async updateServiceOffering(ownerId: string, id: string, dto: UpdateServiceOfferingDto) {
    await this.findOwnedService(ownerId, id);
    const licenseChanged =
      dto.licenseName !== undefined ||
      dto.licenseTerms !== undefined ||
      dto.contractVersion !== undefined;
    const offering = await this.prisma.serviceOffering.update({
      where: { id },
      data: {
        ...(dto.title !== undefined
          ? { title: dto.title.trim(), slug: await this.uniqueSlug(dto.title, 'servicio', id) }
          : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
        ...(dto.priceCents !== undefined ? { priceCents: dto.priceCents } : {}),
        ...(dto.minimumPriceCents !== undefined
          ? { minimumPriceCents: dto.minimumPriceCents }
          : {}),
        ...(dto.deliveryDays !== undefined ? { deliveryDays: dto.deliveryDays } : {}),
        ...(dto.revisionsIncluded !== undefined
          ? { revisionsIncluded: dto.revisionsIncluded }
          : {}),
        ...(dto.licenseName !== undefined ? { licenseName: dto.licenseName.trim() } : {}),
        ...(dto.licenseTerms !== undefined
          ? { licenseTerms: dto.licenseTerms?.trim() || null }
          : {}),
        ...(dto.contractVersion !== undefined
          ? { contractVersion: dto.contractVersion.trim() || '1.0' }
          : {}),
        ...(licenseChanged ? { licenseVersion: { increment: 1 } } : {}),
        ...(dto.includes !== undefined
          ? { includes: dto.includes.map((value) => value.trim()).filter(Boolean) }
          : {}),
        ...(dto.packages !== undefined ? { packages: dto.packages as Prisma.InputJsonValue } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
      },
    });
    return this.serviceOfferingView(offering);
  }

  async listPublicServices(q?: string, page = 1, pageSize = 30) {
    const search = q?.trim().slice(0, 120);
    const offerings = await this.prisma.serviceOffering.findMany({
      where: {
        status: ServiceOfferingStatus.PUBLISHED,
        owner: { isActive: true, role: 'PRODUCER' },
        ...(search
          ? {
              OR: [
                { title: { contains: search, mode: 'insensitive' } },
                { description: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: { owner: { select: { username: true, displayName: true } } },
    });
    return offerings.map((offering) => ({
      ...this.serviceOfferingView(offering),
      producer: {
        username: offering.owner.username ?? this.identity.slugify(offering.owner.displayName),
        displayName: offering.owner.displayName,
      },
    }));
  }

  async getPublicServiceOffering(idOrSlug: string) {
    const offering = await this.prisma.serviceOffering.findFirst({
      where: {
        OR: [{ id: idOrSlug }, { slug: idOrSlug }],
        status: ServiceOfferingStatus.PUBLISHED,
        owner: { isActive: true, role: 'PRODUCER' },
      },
      include: { owner: { select: { username: true, displayName: true } } },
    });
    if (!offering) throw new NotFoundException('Servicio no encontrado.');
    return {
      ...this.serviceOfferingView(offering),
      producer: {
        username: offering.owner.username ?? this.identity.slugify(offering.owner.displayName),
        displayName: offering.owner.displayName,
      },
    };
  }

  async createServiceOrder(buyerId: string, dto: CreateServiceOrderDto) {
    if (this.config.get<string>('READY_PROD')?.trim().toLowerCase() !== 'true')
      throw new ServiceUnavailableException(
        'Las compras y conexiones de pago se habilitarán cuando la plataforma se lance oficialmente.',
      );
    const offering = await this.prisma.serviceOffering.findFirst({
      where: {
        id: dto.offeringId,
        status: ServiceOfferingStatus.PUBLISHED,
        owner: { isActive: true, role: 'PRODUCER' },
      },
    });
    if (!offering) throw new BadRequestException('El servicio no está disponible.');
    const buyer = await this.prisma.user.findUnique({
      where: { id: buyerId },
      select: { email: true, isActive: true },
    });
    if (!buyer?.isActive) throw new ForbiddenException('La cuenta compradora no está activa.');
    const assetIds = dto.referenceAssetIds ?? [];
    if (assetIds.length) {
      const count = await this.prisma.fileAsset.count({
        where: { id: { in: assetIds }, ownerId: buyerId, status: FileAssetStatus.READY },
      });
      if (count !== assetIds.length)
        throw new BadRequestException('Uno de los archivos de referencia no está disponible.');
    }
    const agreedPriceCents = Math.max(
      offering.priceCents,
      offering.minimumPriceCents ?? 0,
      dto.priceCents ?? offering.priceCents,
    );
    return this.prisma.serviceOrder.create({
      data: {
        offeringId: offering.id,
        buyerId,
        producerId: offering.ownerId,
        buyerEmail: dto.buyerEmail || buyer.email,
        brief: dto.brief.trim(),
        agreedPriceCents,
        deliveryDays: offering.deliveryDays,
        revisionsIncluded: offering.revisionsIncluded,
        licenseNameSnapshot: offering.licenseName,
        licenseTermsSnapshot: offering.licenseTerms,
        licenseVersionSnapshot: offering.licenseVersion,
        contractVersionSnapshot: offering.contractVersion,
        files: assetIds.length ? { create: assetIds.map((assetId) => ({ assetId })) } : undefined,
      },
      include: { offering: true, files: { include: { asset: true } } },
    });
  }

  async getDigitalPurchaseDownloads(id: string, buyerId?: string, accessToken?: string) {
    const purchase = await this.prisma.digitalProductPurchase.findUnique({
      where: { id },
      include: {
        product: { select: { title: true } },
        deliveryFiles: { include: { asset: true }, orderBy: { id: 'asc' } },
      },
    });
    if (!purchase || purchase.status !== 'PAID')
      throw new NotFoundException('Compra de sound kit no encontrada o aún no aprobada.');
    const ownsPurchase = Boolean(buyerId && purchase.buyerId === buyerId);
    const tokenMatches =
      !purchase.buyerId &&
      matchesPurchaseAccessToken(
        purchase.accessTokenHash,
        purchase.accessTokenExpiresAt,
        accessToken,
      );
    if (!ownsPurchase && !tokenMatches)
      throw new NotFoundException('Compra de sound kit no encontrada.');
    return {
      id: purchase.id,
      title: purchase.product.title,
      status: purchase.status,
      files: await Promise.all(
        purchase.deliveryFiles.map(async (file) => ({
          id: file.id,
          label: file.label ?? file.asset.originalName,
          downloadUrl: (await this.files.withUrl(file.asset)).downloadUrl ?? null,
        })),
      ),
    };
  }

  async getDigitalPurchaseContract(id: string, buyerId?: string, accessToken?: string) {
    const purchase = await this.prisma.digitalProductPurchase.findUnique({
      where: { id },
      include: { product: true, contract: true },
    });
    if (!purchase || purchase.status !== DigitalPurchaseStatus.PAID || !purchase.contract)
      throw new NotFoundException('Contrato de sound kit no encontrado o aún no activo.');
    const ownsPurchase = Boolean(buyerId && purchase.buyerId === buyerId);
    const tokenMatches =
      !purchase.buyerId &&
      matchesPurchaseAccessToken(
        purchase.accessTokenHash,
        purchase.accessTokenExpiresAt,
        accessToken,
      );
    if (!ownsPurchase && !tokenMatches)
      throw new NotFoundException('Contrato de sound kit no encontrado.');
    return {
      id: purchase.contract.id,
      purchaseId: purchase.id,
      productId: purchase.productId,
      productTitle: purchase.product.title,
      status: purchase.contract.status,
      version: purchase.contract.version,
      content: purchase.contract.content,
      contentHash: purchase.contract.contentHash,
      acceptedAt: purchase.contract.acceptedAt?.toISOString() ?? null,
      createdAt: purchase.contract.createdAt.toISOString(),
    };
  }

  async listDigitalPurchases(buyerId: string) {
    const purchases = await this.prisma.digitalProductPurchase.findMany({
      where: { buyerId },
      orderBy: { createdAt: 'desc' },
      include: {
        product: { select: { id: true, title: true, type: true, licenseName: true } },
        contract: { select: { id: true, status: true, version: true } },
      },
    });
    return purchases.map((purchase) => ({
      id: purchase.id,
      buyerEmail: purchase.buyerEmail,
      priceCents: purchase.priceCents,
      currency: purchase.currency,
      status: purchase.status,
      licenseName: purchase.licenseNameSnapshot ?? purchase.product.licenseName,
      licenseKind: purchase.licenseKindSnapshot,
      contract: purchase.contract,
      createdAt: purchase.createdAt.toISOString(),
      product: purchase.product,
    }));
  }

  async listServiceOrders(userId: string, asProducer: boolean) {
    const orders = await this.prisma.serviceOrder.findMany({
      where: asProducer ? { producerId: userId } : { buyerId: userId },
      orderBy: { updatedAt: 'desc' },
      include: {
        offering: true,
        files: { include: { asset: true } },
        deliveries: { orderBy: { createdAt: 'desc' }, include: { asset: true } },
      },
    });
    return Promise.all(orders.map((order) => this.serviceOrderView(order)));
  }

  async attachServiceOrderFile(buyerId: string, id: string, dto: AttachServiceOrderFileDto) {
    const order = await this.prisma.serviceOrder.findFirst({ where: { id, buyerId } });
    if (!order) throw new NotFoundException('Pedido de servicio no encontrado.');
    await this.assertAsset(buyerId, dto.assetId);
    return this.prisma.serviceOrderFile.create({
      data: { orderId: id, assetId: dto.assetId, label: dto.label?.trim() || null },
      include: { asset: true },
    });
  }

  async updateServiceOrderStatus(producerId: string, id: string, dto: UpdateServiceOrderStatusDto) {
    const order = await this.prisma.serviceOrder.findFirst({ where: { id, producerId } });
    if (!order) throw new NotFoundException('Pedido de servicio no encontrado.');
    const allowed: Partial<Record<ServiceOrderStatus, ServiceOrderStatus[]>> = {
      REQUESTED: [ServiceOrderStatus.ACCEPTED, ServiceOrderStatus.REJECTED],
      ACCEPTED: [ServiceOrderStatus.IN_PROGRESS, ServiceOrderStatus.REJECTED],
      REVISION: [ServiceOrderStatus.IN_PROGRESS],
    };
    if (!allowed[order.status]?.includes(dto.status))
      throw new BadRequestException('Transición de pedido no permitida.');
    if (dto.status === ServiceOrderStatus.IN_PROGRESS && order.paymentStatus !== 'APPROVED')
      throw new BadRequestException('El pago debe estar aprobado antes de iniciar el trabajo.');
    return this.prisma.serviceOrder.update({
      where: { id, status: order.status },
      data: { status: dto.status },
    });
  }

  async deliverServiceOrder(producerId: string, id: string, dto: DeliverServiceOrderDto) {
    const order = await this.prisma.serviceOrder.findFirst({ where: { id, producerId } });
    if (!order) throw new NotFoundException('Pedido de servicio no encontrado.');
    if (
      order.paymentStatus !== 'APPROVED' ||
      !['ACCEPTED', 'IN_PROGRESS', 'REVISION'].includes(order.status)
    )
      throw new BadRequestException('El pedido debe estar pagado y en curso antes de entregar.');
    if (dto.assetId) await this.assertAsset(producerId, dto.assetId);
    return this.prisma.$transaction(async (tx) => {
      const delivery = await tx.serviceDelivery.create({
        data: { orderId: id, assetId: dto.assetId, message: dto.message?.trim() || null },
      });
      await tx.serviceOrder.update({
        where: { id },
        data: { status: ServiceOrderStatus.DELIVERED },
      });
      return delivery;
    });
  }

  async requestServiceRevision(buyerId: string, id: string, note?: string) {
    const order = await this.prisma.serviceOrder.findFirst({ where: { id, buyerId } });
    if (!order) throw new NotFoundException('Pedido de servicio no encontrado.');
    if (order.status !== ServiceOrderStatus.DELIVERED)
      throw new BadRequestException('El pedido todavía no tiene una entrega para revisar.');
    if (order.revisionCount >= order.revisionsIncluded)
      throw new BadRequestException('Ya utilizaste todas las revisiones incluidas.');
    const updated = await this.prisma.serviceOrder.update({
      where: { id },
      data: {
        revisionCount: { increment: 1 },
        status: ServiceOrderStatus.REVISION,
        brief: note?.trim()
          ? `${order.brief}\n\nSolicitud de revisión: ${note.trim()}`
          : order.brief,
      },
      include: {
        offering: true,
        files: { include: { asset: true } },
        deliveries: { orderBy: { createdAt: 'desc' }, include: { asset: true } },
      },
    });
    return this.serviceOrderView(updated);
  }

  async completeServiceOrder(buyerId: string, id: string) {
    const order = await this.prisma.serviceOrder.findFirst({
      where: { id, buyerId, status: ServiceOrderStatus.DELIVERED },
    });
    if (!order) throw new NotFoundException('La entrega no está lista para completar.');
    const updated = await this.prisma.serviceOrder.update({
      where: { id },
      data: { status: ServiceOrderStatus.COMPLETED },
      include: {
        offering: true,
        files: { include: { asset: true } },
        deliveries: { orderBy: { createdAt: 'desc' }, include: { asset: true } },
      },
    });
    return this.serviceOrderView(updated);
  }

  async getPublicProducerExtras(handle: string, page = 1, pageSize = 30) {
    const normalized = this.identity.slugify(decodeURIComponent(handle));
    const producer = await this.prisma.user.findFirst({
      where: {
        isActive: true,
        role: 'PRODUCER',
        OR: [{ username: normalized }, { displayName: { equals: handle, mode: 'insensitive' } }],
      },
      select: { id: true },
    });
    if (!producer) throw new NotFoundException('Productor no encontrado.');
    const [products, services] = await Promise.all([
      this.prisma.digitalProduct.findMany({
        where: {
          ownerId: producer.id,
          status: DigitalProductStatus.PUBLISHED,
          visibility: DigitalProductVisibility.PUBLIC,
          OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }],
        },
        include: this.productInclude(false),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize + 1,
      }),
      this.prisma.serviceOffering.findMany({
        where: { ownerId: producer.id, status: ServiceOfferingStatus.PUBLISHED },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize + 1,
      }),
    ]);
    return {
      pagination: {
        page,
        pageSize,
        productsHasMore: products.length > pageSize,
        servicesHasMore: services.length > pageSize,
      },
      products: await Promise.all(
        products.slice(0, pageSize).map((product) => this.productView(product, false)),
      ),
      services: services.slice(0, pageSize).map((service) => this.serviceOfferingView(service)),
    };
  }

  private productInclude(includeFiles = true) {
    return {
      coverAsset: true,
      previewAudioAsset: true,
      previews: { orderBy: { sortOrder: 'asc' as const }, include: { asset: true } },
      licenses: {
        where: includeFiles ? {} : { enabled: true },
        orderBy: { sortOrder: 'asc' as const },
      },
      collaborators: {
        orderBy: { sortOrder: 'asc' as const },
        include: { user: { select: { id: true, displayName: true, username: true } } },
      },
      ...(includeFiles
        ? { files: { orderBy: { sortOrder: 'asc' as const }, include: { asset: true } } }
        : {}),
    };
  }

  private async productView(product: any, includeFiles: boolean) {
    const cover =
      product.coverAsset?.status === FileAssetStatus.READY
        ? await this.files.withUrl(product.coverAsset)
        : null;
    const preview =
      product.previewAudioAsset?.status === FileAssetStatus.READY
        ? await this.files.publicAudioPreview(product.previewAudioAsset)
        : null;
    return {
      id: product.id,
      title: product.title,
      slug: product.slug,
      description: product.description,
      type: product.type,
      tags: product.tags,
      genre: product.genre,
      bpm: product.bpm,
      priceCents: product.priceCents,
      licenseName: product.licenseName,
      licenseTerms: product.licenseTerms,
      clearanceNote: product.clearanceNote,
      soundCount: product.soundCount,
      visibility: product.visibility,
      scheduledAt: product.scheduledAt?.toISOString() ?? null,
      status: product.status,
      createdAt: product.createdAt.toISOString(),
      updatedAt: product.updatedAt.toISOString(),
      cover: cover ? { id: cover.id, imageUrl: cover.imageUrl ?? null } : null,
      preview: preview ? { id: preview.id, audioUrl: preview.audioUrl ?? null } : null,
      previews: await Promise.all(
        (product.previews ?? []).map(async (item: any) => {
          const asset = await this.files.publicAudioPreview(item.asset);
          return {
            id: item.id,
            label: item.label,
            sortOrder: item.sortOrder,
            audioUrl: asset.audioUrl ?? null,
          };
        }),
      ),
      licenses: (product.licenses ?? [])
        .filter((license: any) => includeFiles || license.enabled)
        .map((license: any) => ({
          id: license.id,
          kind: license.kind,
          name: license.name,
          priceCents: license.priceCents,
          deliveryFormat: license.deliveryFormat,
          terms: license.terms,
          royaltyFree: license.royaltyFree,
          futureParticipation: license.futureParticipation,
          profitShareBps: license.profitShareBps,
          publishingShareBps: license.publishingShareBps,
          commercialUse: license.commercialUse,
          requiresCredit: license.requiresCredit,
          enabled: license.enabled,
          sortOrder: license.sortOrder,
        })),
      collaborators: (product.collaborators ?? []).map((collaborator: any) => ({
        id: collaborator.id,
        name: collaborator.name,
        email: collaborator.email,
        role: collaborator.role,
        profitShareBps: collaborator.profitShareBps,
        publishingShareBps: collaborator.publishingShareBps,
        user: collaborator.user ?? null,
      })),
      files: includeFiles
        ? await Promise.all(
            (product.files ?? []).map(async (file: any) => ({
              id: file.id,
              role: file.role,
              label: file.label,
              asset: await this.files.withUrl(file.asset),
            })),
          )
        : [],
    };
  }

  private serviceOfferingView(offering: any) {
    return {
      id: offering.id,
      title: offering.title,
      slug: offering.slug,
      category: offering.category,
      description: offering.description,
      priceCents: offering.priceCents,
      minimumPriceCents: offering.minimumPriceCents,
      currency: offering.currency,
      deliveryDays: offering.deliveryDays,
      revisionsIncluded: offering.revisionsIncluded,
      licenseName: offering.licenseName,
      licenseTerms: offering.licenseTerms,
      licenseVersion: offering.licenseVersion,
      contractVersion: offering.contractVersion,
      packages: offering.packages,
      includes: offering.includes,
      status: offering.status,
      createdAt: offering.createdAt.toISOString(),
      updatedAt: offering.updatedAt.toISOString(),
    };
  }

  private async serviceOrderView(order: any) {
    const files = await Promise.all(
      (order.files ?? []).map(async (file: any) => ({
        ...file,
        asset: await this.files.withUrl(file.asset),
      })),
    );
    const deliveries = await Promise.all(
      (order.deliveries ?? []).map(async (delivery: any) => ({
        ...delivery,
        asset:
          delivery.asset && order.paymentStatus === 'APPROVED'
            ? await this.files.withUrl(delivery.asset)
            : null,
      })),
    );
    return {
      id: order.id,
      offering: this.serviceOfferingView(order.offering),
      buyerEmail: order.buyerEmail,
      brief: order.brief,
      agreedPriceCents: order.agreedPriceCents,
      deliveryDays: order.deliveryDays,
      revisionsIncluded: order.revisionsIncluded,
      revisionCount: order.revisionCount,
      paymentStatus: order.paymentStatus,
      status: order.status,
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
      files,
      deliveries,
    };
  }

  private normalizeTags(tags: string[]) {
    return [...new Set(tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean))];
  }

  private licenseData(
    licenses?: CreateDigitalProductLicenseDto[],
    fallbackName = 'Licencia comercial estándar',
    fallbackPriceCents = 0,
    fallbackTerms?: string | null,
  ) {
    const source = licenses?.length
      ? licenses
      : [
          {
            kind: SoundKitLicenseKind.ROYALTY_FREE,
            name: fallbackName,
            priceCents: fallbackPriceCents,
            terms: fallbackTerms,
          },
        ];
    source.forEach((license) => this.validateLicense(license));
    return source.map((license, index) => ({
      kind: license.kind,
      name: license.name.trim(),
      priceCents: license.priceCents,
      deliveryFormat: license.deliveryFormat?.trim() || 'ZIP / archivos digitales',
      terms: license.terms?.trim() || null,
      royaltyFree: license.royaltyFree ?? license.kind === SoundKitLicenseKind.ROYALTY_FREE,
      futureParticipation:
        license.futureParticipation ?? license.kind === SoundKitLicenseKind.FUTURE_PARTICIPATION,
      profitShareBps: license.profitShareBps ?? 0,
      publishingShareBps: license.publishingShareBps ?? 0,
      commercialUse: license.commercialUse ?? true,
      requiresCredit: license.requiresCredit ?? false,
      contractVersion: license.contractVersion?.trim() || '1.0',
      enabled: license.enabled ?? true,
      sortOrder: license.sortOrder ?? index,
    }));
  }

  private collaboratorData(item: CreateDigitalProductCollaboratorDto, index: number) {
    return {
      name: item.name.trim(),
      userId: item.userId,
      email: item.email?.trim().toLowerCase(),
      role: item.role?.trim() || null,
      profitShareBps: item.profitShareBps ?? 0,
      publishingShareBps: item.publishingShareBps ?? 0,
      sortOrder: item.sortOrder ?? index,
    };
  }

  private validateLicense(license: CreateDigitalProductLicenseDto) {
    const future = license.kind === SoundKitLicenseKind.FUTURE_PARTICIPATION;
    if (future && !license.futureParticipation && license.futureParticipation !== undefined)
      throw new BadRequestException(
        'Una licencia de participación futura debe marcar futureParticipation.',
      );
    if (future && license.royaltyFree === true)
      throw new BadRequestException(
        'Una licencia con participación futura no puede ser royalty-free.',
      );
    if (
      !future &&
      ((license.profitShareBps ?? 0) > 0 ||
        (license.publishingShareBps ?? 0) > 0 ||
        license.futureParticipation === true)
    )
      throw new BadRequestException(
        'La participación futura solo puede existir en ese tipo de licencia.',
      );
  }

  private validateCollaborators(collaborators: CreateDigitalProductCollaboratorDto[]) {
    const profit = collaborators.reduce((sum, item) => sum + (item.profitShareBps ?? 0), 0);
    const publishing = collaborators.reduce((sum, item) => sum + (item.publishingShareBps ?? 0), 0);
    if (profit > 10000 || publishing > 10000)
      throw new BadRequestException(
        'La suma de participaciones de colaboradores no puede superar el 100%.',
      );
  }

  private async assertAsset(
    ownerId: string,
    id: string,
    kind?: FileAssetKind,
    allowedKinds?: FileAssetKind[],
  ) {
    const asset = await this.prisma.fileAsset.findFirst({
      where: { id, ownerId, status: FileAssetStatus.READY },
    });
    if (
      !asset ||
      (kind && asset.kind !== kind) ||
      (allowedKinds && !allowedKinds.includes(asset.kind))
    )
      throw new BadRequestException(
        'El archivo no está disponible o no tiene el formato esperado.',
      );
    return asset;
  }

  private async findOwnedProduct(ownerId: string, id: string) {
    const product = await this.prisma.digitalProduct.findFirst({ where: { id, ownerId } });
    if (!product) throw new NotFoundException('Producto digital no encontrado.');
    return product;
  }

  private async findOwnedService(ownerId: string, id: string) {
    const service = await this.prisma.serviceOffering.findFirst({ where: { id, ownerId } });
    if (!service) throw new NotFoundException('Servicio no encontrado.');
    return service;
  }

  private async assertPublishableProduct(id: string, ownerId: string) {
    const count = await this.prisma.digitalProductFile.count({
      where: {
        productId: id,
        role: DigitalProductFileRole.DOWNLOAD,
        asset: { ownerId, status: FileAssetStatus.READY },
      },
    });
    if (!count)
      throw new BadRequestException(
        'Un kit publicado necesita al menos un ZIP o archivo descargable.',
      );
  }

  private async uniqueSlug(title: string, suffix: string, currentId?: string) {
    const base = `${this.identity.slugify(title)}-${suffix}`.slice(0, 170) || suffix;
    let slug = base;
    let counter = 2;
    while (
      (await this.prisma.digitalProduct.findFirst({
        where: { slug, ...(currentId ? { NOT: { id: currentId } } : {}) },
        select: { id: true },
      })) ||
      (await this.prisma.serviceOffering.findFirst({
        where: { slug, ...(currentId ? { NOT: { id: currentId } } : {}) },
        select: { id: true },
      }))
    ) {
      slug = `${base}-${counter++}`;
    }
    return slug;
  }
}
