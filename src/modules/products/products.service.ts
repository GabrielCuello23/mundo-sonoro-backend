import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DigitalProductFileRole,
  DigitalProductStatus,
  DigitalProductType,
  FileAssetKind,
  FileAssetStatus,
  Prisma,
  ServiceOfferingStatus,
  ServiceOrderStatus,
} from '@prisma/client';
import { createHash, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import { FilesService } from '../files/files.service';
import { IdentityService } from '../identity/identity.service';
import {
  AttachDigitalProductFileDto,
  AttachServiceOrderFileDto,
  CreateDigitalProductDto,
  CreateServiceOfferingDto,
  CreateServiceOrderDto,
  DeliverServiceOrderDto,
  UpdateDigitalProductDto,
  UpdateServiceOfferingDto,
  UpdateServiceOrderStatusDto,
} from './products.dto';

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly identity: IdentityService,
  ) {}

  async createDigitalProduct(ownerId: string, dto: CreateDigitalProductDto) {
    await this.assertAsset(ownerId, dto.previewAudioAssetId, FileAssetKind.AUDIO);
    if (dto.coverAssetId) await this.assertAsset(ownerId, dto.coverAssetId, FileAssetKind.IMAGE);
    const status = dto.status ?? DigitalProductStatus.DRAFT;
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
        licenseName: dto.licenseName.trim(),
        licenseTerms: dto.licenseTerms?.trim() || null,
        clearanceNote: dto.clearanceNote?.trim() || null,
        previewAudioAssetId: dto.previewAudioAssetId,
        coverAssetId: dto.coverAssetId,
        status,
      },
      include: this.productInclude(),
    });
    if (status === DigitalProductStatus.PUBLISHED) await this.assertPublishableProduct(product.id, ownerId);
    return this.productView(product, true);
  }

  async listMineDigitalProducts(ownerId: string) {
    const products = await this.prisma.digitalProduct.findMany({
      where: { ownerId }, orderBy: { createdAt: 'desc' }, include: this.productInclude(),
    });
    return Promise.all(products.map((product) => this.productView(product, true)));
  }

  async updateDigitalProduct(ownerId: string, id: string, dto: UpdateDigitalProductDto) {
    const current = await this.findOwnedProduct(ownerId, id);
    if (dto.previewAudioAssetId) await this.assertAsset(ownerId, dto.previewAudioAssetId, FileAssetKind.AUDIO);
    if (dto.coverAssetId) await this.assertAsset(ownerId, dto.coverAssetId, FileAssetKind.IMAGE);
    const product = await this.prisma.digitalProduct.update({
      where: { id: current.id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim(), slug: await this.uniqueSlug(dto.title, 'kit', id) } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.type !== undefined ? { type: dto.type } : {}),
        ...(dto.tags !== undefined ? { tags: this.normalizeTags(dto.tags) } : {}),
        ...(dto.genre !== undefined ? { genre: dto.genre?.trim() || null } : {}),
        ...(dto.bpm !== undefined ? { bpm: dto.bpm } : {}),
        ...(dto.priceCents !== undefined ? { priceCents: dto.priceCents } : {}),
        ...(dto.licenseName !== undefined ? { licenseName: dto.licenseName.trim() } : {}),
        ...(dto.licenseTerms !== undefined ? { licenseTerms: dto.licenseTerms?.trim() || null } : {}),
        ...(dto.clearanceNote !== undefined ? { clearanceNote: dto.clearanceNote?.trim() || null } : {}),
        ...(dto.previewAudioAssetId !== undefined ? { previewAudioAssetId: dto.previewAudioAssetId } : {}),
        ...(dto.coverAssetId !== undefined ? { coverAssetId: dto.coverAssetId } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
      },
      include: this.productInclude(),
    });
    if (product.status === DigitalProductStatus.PUBLISHED) await this.assertPublishableProduct(product.id, ownerId);
    return this.productView(product, true);
  }

  async attachDigitalProductFile(ownerId: string, productId: string, dto: AttachDigitalProductFileDto) {
    await this.findOwnedProduct(ownerId, productId);
    const asset = await this.assertAsset(ownerId, dto.assetId, undefined, [FileAssetKind.DOCUMENT, FileAssetKind.STEMS, FileAssetKind.MIDI]);
    return this.prisma.digitalProductFile.create({
      data: { productId, assetId: asset.id, role: dto.role ?? DigitalProductFileRole.DOWNLOAD, label: dto.label?.trim() || null, sortOrder: dto.sortOrder ?? 0 },
      include: { asset: true },
    });
  }

  async listPublicDigitalProducts(q?: string, type?: DigitalProductType) {
    const products = await this.prisma.digitalProduct.findMany({
      where: {
        status: DigitalProductStatus.PUBLISHED,
        owner: { isActive: true, role: 'PRODUCER' },
        ...(type ? { type } : {}),
        ...(q?.trim() ? { OR: [
          { title: { contains: q.trim(), mode: 'insensitive' } },
          { description: { contains: q.trim(), mode: 'insensitive' } },
          { genre: { contains: q.trim(), mode: 'insensitive' } },
          { owner: { displayName: { contains: q.trim(), mode: 'insensitive' } } },
        ] } : {}),
      },
      orderBy: { createdAt: 'desc' },
      include: { ...this.productInclude(), owner: { select: { username: true, displayName: true } } },
    });
    return Promise.all(products.map(async (product) => ({
      ...(await this.productView(product, false)),
      producer: { username: product.owner.username ?? this.identity.slugify(product.owner.displayName), displayName: product.owner.displayName },
    })));
  }

  async getPublicDigitalProduct(idOrSlug: string) {
    const product = await this.prisma.digitalProduct.findFirst({
      where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }], status: DigitalProductStatus.PUBLISHED, owner: { isActive: true, role: 'PRODUCER' } },
      include: { ...this.productInclude(), owner: { select: { username: true, displayName: true } } },
    });
    if (!product) throw new NotFoundException('Sound kit no encontrado.');
    return { ...(await this.productView(product, false)), producer: { username: product.owner.username ?? this.identity.slugify(product.owner.displayName), displayName: product.owner.displayName } };
  }

  async createServiceOffering(ownerId: string, dto: CreateServiceOfferingDto) {
    const offering = await this.prisma.serviceOffering.create({
      data: {
        ownerId, title: dto.title.trim(), slug: await this.uniqueSlug(dto.title, 'servicio'), category: dto.category,
        description: dto.description.trim(), priceCents: dto.priceCents, minimumPriceCents: dto.minimumPriceCents,
        deliveryDays: dto.deliveryDays, revisionsIncluded: dto.revisionsIncluded, packages: dto.packages as Prisma.InputJsonValue | undefined,
        includes: dto.includes.map((value) => value.trim()).filter(Boolean), status: dto.status ?? ServiceOfferingStatus.DRAFT,
      },
    });
    return this.serviceOfferingView(offering);
  }

  async listMineServiceOfferings(ownerId: string) {
    const offerings = await this.prisma.serviceOffering.findMany({ where: { ownerId }, orderBy: { createdAt: 'desc' } });
    return offerings.map((offering) => this.serviceOfferingView(offering));
  }

  async updateServiceOffering(ownerId: string, id: string, dto: UpdateServiceOfferingDto) {
    await this.findOwnedService(ownerId, id);
    const offering = await this.prisma.serviceOffering.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim(), slug: await this.uniqueSlug(dto.title, 'servicio', id) } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
        ...(dto.priceCents !== undefined ? { priceCents: dto.priceCents } : {}),
        ...(dto.minimumPriceCents !== undefined ? { minimumPriceCents: dto.minimumPriceCents } : {}),
        ...(dto.deliveryDays !== undefined ? { deliveryDays: dto.deliveryDays } : {}),
        ...(dto.revisionsIncluded !== undefined ? { revisionsIncluded: dto.revisionsIncluded } : {}),
        ...(dto.includes !== undefined ? { includes: dto.includes.map((value) => value.trim()).filter(Boolean) } : {}),
        ...(dto.packages !== undefined ? { packages: dto.packages as Prisma.InputJsonValue } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
      },
    });
    return this.serviceOfferingView(offering);
  }

  async listPublicServices(q?: string) {
    const offerings = await this.prisma.serviceOffering.findMany({
      where: { status: ServiceOfferingStatus.PUBLISHED, owner: { isActive: true, role: 'PRODUCER' }, ...(q?.trim() ? { OR: [{ title: { contains: q.trim(), mode: 'insensitive' } }, { description: { contains: q.trim(), mode: 'insensitive' } }] } : {}) },
      orderBy: { createdAt: 'desc' }, include: { owner: { select: { username: true, displayName: true } } },
    });
    return offerings.map((offering) => ({ ...this.serviceOfferingView(offering), producer: { username: offering.owner.username ?? this.identity.slugify(offering.owner.displayName), displayName: offering.owner.displayName } }));
  }

  async createServiceOrder(buyerId: string, dto: CreateServiceOrderDto) {
    const offering = await this.prisma.serviceOffering.findFirst({ where: { id: dto.offeringId, status: ServiceOfferingStatus.PUBLISHED, owner: { isActive: true, role: 'PRODUCER' } } });
    if (!offering) throw new BadRequestException('El servicio no está disponible.');
    const buyer = await this.prisma.user.findUnique({ where: { id: buyerId }, select: { email: true, isActive: true } });
    if (!buyer?.isActive) throw new ForbiddenException('La cuenta compradora no está activa.');
    const assetIds = dto.referenceAssetIds ?? [];
    if (assetIds.length) {
      const count = await this.prisma.fileAsset.count({ where: { id: { in: assetIds }, ownerId: buyerId, status: FileAssetStatus.READY } });
      if (count !== assetIds.length) throw new BadRequestException('Uno de los archivos de referencia no está disponible.');
    }
    const agreedPriceCents = Math.max(offering.priceCents, offering.minimumPriceCents ?? 0, dto.priceCents ?? offering.priceCents);
    return this.prisma.serviceOrder.create({
      data: {
        offeringId: offering.id, buyerId, producerId: offering.ownerId, buyerEmail: dto.buyerEmail || buyer.email, brief: dto.brief.trim(),
        agreedPriceCents, deliveryDays: offering.deliveryDays, revisionsIncluded: offering.revisionsIncluded,
        files: assetIds.length ? { create: assetIds.map((assetId) => ({ assetId })) } : undefined,
      }, include: { offering: true, files: { include: { asset: true } } },
    });
  }

  async getDigitalPurchaseDownloads(id: string, buyerId?: string, accessToken?: string) {
    const purchase = await this.prisma.digitalProductPurchase.findUnique({
      where: { id },
      include: { product: { include: { files: { where: { role: DigitalProductFileRole.DOWNLOAD }, orderBy: { sortOrder: 'asc' }, include: { asset: true } } } } },
    });
    if (!purchase || purchase.status !== 'PAID') throw new NotFoundException('Compra de sound kit no encontrada o aún no aprobada.');
    const ownsPurchase = Boolean(buyerId && purchase.buyerId === buyerId);
    const tokenHash = accessToken ? createHash('sha256').update(accessToken).digest('hex') : '';
    const tokenMatches = Boolean(purchase.accessTokenHash && tokenHash && purchase.accessTokenHash.length === tokenHash.length && timingSafeEqual(Buffer.from(purchase.accessTokenHash), Buffer.from(tokenHash)));
    if (!ownsPurchase && !tokenMatches) throw new NotFoundException('Compra de sound kit no encontrada.');
    return {
      id: purchase.id,
      title: purchase.product.title,
      status: purchase.status,
      files: await Promise.all(purchase.product.files.map(async (file) => ({ id: file.id, label: file.label ?? file.asset.originalName, downloadUrl: (await this.files.withUrl(file.asset)).downloadUrl ?? null }))),
    };
  }

  async listDigitalPurchases(buyerId: string) {
    const purchases = await this.prisma.digitalProductPurchase.findMany({ where: { buyerId }, orderBy: { createdAt: 'desc' }, include: { product: { select: { id: true, title: true, type: true, licenseName: true } } } });
    return purchases.map((purchase) => ({ id: purchase.id, buyerEmail: purchase.buyerEmail, priceCents: purchase.priceCents, currency: purchase.currency, status: purchase.status, createdAt: purchase.createdAt.toISOString(), product: purchase.product }));
  }

  async listServiceOrders(userId: string, asProducer: boolean) {
    const orders = await this.prisma.serviceOrder.findMany({
      where: asProducer ? { producerId: userId } : { buyerId: userId }, orderBy: { updatedAt: 'desc' },
      include: { offering: true, files: { include: { asset: true } }, deliveries: { orderBy: { createdAt: 'desc' }, include: { asset: true } } },
    });
    return Promise.all(orders.map((order) => this.serviceOrderView(order)));
  }

  async attachServiceOrderFile(buyerId: string, id: string, dto: AttachServiceOrderFileDto) {
    const order = await this.prisma.serviceOrder.findFirst({ where: { id, buyerId } });
    if (!order) throw new NotFoundException('Pedido de servicio no encontrado.');
    await this.assertAsset(buyerId, dto.assetId);
    return this.prisma.serviceOrderFile.create({ data: { orderId: id, assetId: dto.assetId, label: dto.label?.trim() || null }, include: { asset: true } });
  }

  async updateServiceOrderStatus(producerId: string, id: string, dto: UpdateServiceOrderStatusDto) {
    const order = await this.prisma.serviceOrder.findFirst({ where: { id, producerId } });
    if (!order) throw new NotFoundException('Pedido de servicio no encontrado.');
    return this.prisma.serviceOrder.update({ where: { id }, data: { status: dto.status } });
  }

  async deliverServiceOrder(producerId: string, id: string, dto: DeliverServiceOrderDto) {
    const order = await this.prisma.serviceOrder.findFirst({ where: { id, producerId } });
    if (!order) throw new NotFoundException('Pedido de servicio no encontrado.');
    if (dto.assetId) await this.assertAsset(producerId, dto.assetId);
    return this.prisma.$transaction(async (tx) => {
      const delivery = await tx.serviceDelivery.create({ data: { orderId: id, assetId: dto.assetId, message: dto.message?.trim() || null } });
      await tx.serviceOrder.update({ where: { id }, data: { status: ServiceOrderStatus.DELIVERED } });
      return delivery;
    });
  }

  async requestServiceRevision(buyerId: string, id: string, note?: string) {
    const order = await this.prisma.serviceOrder.findFirst({ where: { id, buyerId } });
    if (!order) throw new NotFoundException('Pedido de servicio no encontrado.');
    if (order.status !== ServiceOrderStatus.DELIVERED) throw new BadRequestException('El pedido todavía no tiene una entrega para revisar.');
    if (order.revisionCount >= order.revisionsIncluded) throw new BadRequestException('Ya utilizaste todas las revisiones incluidas.');
    const updated = await this.prisma.serviceOrder.update({ where: { id }, data: { revisionCount: { increment: 1 }, status: ServiceOrderStatus.REVISION, brief: note?.trim() ? `${order.brief}\n\nSolicitud de revisión: ${note.trim()}` : order.brief }, include: { offering: true, files: { include: { asset: true } }, deliveries: { orderBy: { createdAt: 'desc' }, include: { asset: true } } } });
    return this.serviceOrderView(updated);
  }

  async completeServiceOrder(buyerId: string, id: string) {
    const order = await this.prisma.serviceOrder.findFirst({ where: { id, buyerId, status: ServiceOrderStatus.DELIVERED } });
    if (!order) throw new NotFoundException('La entrega no está lista para completar.');
    const updated = await this.prisma.serviceOrder.update({ where: { id }, data: { status: ServiceOrderStatus.COMPLETED }, include: { offering: true, files: { include: { asset: true } }, deliveries: { orderBy: { createdAt: 'desc' }, include: { asset: true } } } });
    return this.serviceOrderView(updated);
  }

  async getPublicProducerExtras(handle: string) {
    const normalized = this.identity.slugify(decodeURIComponent(handle));
    const producer = await this.prisma.user.findFirst({ where: { isActive: true, role: 'PRODUCER', OR: [{ username: normalized }, { displayName: { equals: handle, mode: 'insensitive' } }] }, select: { id: true } });
    if (!producer) throw new NotFoundException('Productor no encontrado.');
    const [products, services] = await Promise.all([
      this.prisma.digitalProduct.findMany({ where: { ownerId: producer.id, status: DigitalProductStatus.PUBLISHED }, include: this.productInclude(), orderBy: { createdAt: 'desc' } }),
      this.prisma.serviceOffering.findMany({ where: { ownerId: producer.id, status: ServiceOfferingStatus.PUBLISHED }, orderBy: { createdAt: 'desc' } }),
    ]);
    return { products: await Promise.all(products.map((product) => this.productView(product, false))), services: services.map((service) => this.serviceOfferingView(service)) };
  }

  private productInclude() {
    return { coverAsset: true, previewAudioAsset: true, files: { orderBy: { sortOrder: 'asc' as const }, include: { asset: true } } };
  }

  private async productView(product: any, includeFiles: boolean) {
    const cover = product.coverAsset?.status === FileAssetStatus.READY ? await this.files.withUrl(product.coverAsset) : null;
    const preview = product.previewAudioAsset?.status === FileAssetStatus.READY ? await this.files.withUrl(product.previewAudioAsset) : null;
    return {
      id: product.id, title: product.title, slug: product.slug, description: product.description, type: product.type, tags: product.tags,
      genre: product.genre, bpm: product.bpm, priceCents: product.priceCents, licenseName: product.licenseName, licenseTerms: product.licenseTerms,
      clearanceNote: product.clearanceNote, status: product.status, createdAt: product.createdAt.toISOString(), updatedAt: product.updatedAt.toISOString(),
      cover: cover ? { id: cover.id, imageUrl: cover.imageUrl ?? null } : null,
      preview: preview ? { id: preview.id, audioUrl: preview.audioUrl ?? null } : null,
      files: includeFiles ? await Promise.all((product.files ?? []).map(async (file: any) => ({ id: file.id, role: file.role, label: file.label, asset: await this.files.withUrl(file.asset) }))) : [],
    };
  }

  private serviceOfferingView(offering: any) {
    return { id: offering.id, title: offering.title, slug: offering.slug, category: offering.category, description: offering.description, priceCents: offering.priceCents, minimumPriceCents: offering.minimumPriceCents, currency: offering.currency, deliveryDays: offering.deliveryDays, revisionsIncluded: offering.revisionsIncluded, packages: offering.packages, includes: offering.includes, status: offering.status, createdAt: offering.createdAt.toISOString(), updatedAt: offering.updatedAt.toISOString() };
  }

  private async serviceOrderView(order: any) {
    const files = await Promise.all((order.files ?? []).map(async (file: any) => ({ ...file, asset: await this.files.withUrl(file.asset) })));
    const deliveries = await Promise.all((order.deliveries ?? []).map(async (delivery: any) => ({ ...delivery, asset: delivery.asset ? await this.files.withUrl(delivery.asset) : null })));
    return { id: order.id, offering: this.serviceOfferingView(order.offering), buyerEmail: order.buyerEmail, brief: order.brief, agreedPriceCents: order.agreedPriceCents, deliveryDays: order.deliveryDays, revisionsIncluded: order.revisionsIncluded, revisionCount: order.revisionCount, paymentStatus: order.paymentStatus, status: order.status, createdAt: order.createdAt.toISOString(), updatedAt: order.updatedAt.toISOString(), files, deliveries };
  }

  private normalizeTags(tags: string[]) { return [...new Set(tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean))]; }

  private async assertAsset(ownerId: string, id: string, kind?: FileAssetKind, allowedKinds?: FileAssetKind[]) {
    const asset = await this.prisma.fileAsset.findFirst({ where: { id, ownerId, status: FileAssetStatus.READY } });
    if (!asset || (kind && asset.kind !== kind) || (allowedKinds && !allowedKinds.includes(asset.kind))) throw new BadRequestException('El archivo no está disponible o no tiene el formato esperado.');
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
    const count = await this.prisma.digitalProductFile.count({ where: { productId: id, role: DigitalProductFileRole.DOWNLOAD, asset: { ownerId, status: FileAssetStatus.READY } } });
    if (!count) throw new BadRequestException('Un kit publicado necesita al menos un ZIP o archivo descargable.');
  }

  private async uniqueSlug(title: string, suffix: string, currentId?: string) {
    const base = `${this.identity.slugify(title)}-${suffix}`.slice(0, 170) || suffix;
    let slug = base; let counter = 2;
    while (await this.prisma.digitalProduct.findFirst({ where: { slug, ...(currentId ? { NOT: { id: currentId } } : {}) }, select: { id: true } }) || await this.prisma.serviceOffering.findFirst({ where: { slug, ...(currentId ? { NOT: { id: currentId } } : {}) }, select: { id: true } })) { slug = `${base}-${counter++}`; }
    return slug;
  }
}
