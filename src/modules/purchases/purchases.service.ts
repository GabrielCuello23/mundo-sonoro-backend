import { mapConcurrent } from '../../common/services/map-concurrent';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { BeatFileRole, FileAssetStatus, OrderStatus, Prisma } from '@prisma/client';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { PrismaService } from '../../database/prisma.service';
import { matchesPurchaseAccessToken } from '../../common/services/purchase-access-token';
import { FilesService } from '../files/files.service';
import { claimVerifiedPurchases } from './claim-verified-purchases';

const purchaseInclude = {
  items: {
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      beatId: true,
      licenseId: true,
      title: true,
      licenseName: true,
      priceCents: true,
      createdAt: true,
      deliveryFiles: { select: { assetId: true, originalName: true, label: true } },
      contract: {
        select: {
          id: true,
          status: true,
          version: true,
          licenseVersion: true,
          contractVersion: true,
          installments: true,
          content: true,
          contentHash: true,
          acceptedAt: true,
          createdAt: true,
        },
      },
      producer: { select: { id: true, displayName: true, username: true } },
    },
  },
  payments: {
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      provider: true,
      status: true,
      statusDetail: true,
      amountCents: true,
      createdAt: true,
      updatedAt: true,
    },
  },
} satisfies Prisma.OrderInclude;

type PurchaseRecord = Prisma.OrderGetPayload<{ include: typeof purchaseInclude }>;

@Injectable()
export class PurchasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
  ) {}

  async listForUser(userId: string, page: number, pageSize: number) {
    const skip = (page - 1) * pageSize;
    const [total, purchases] = await this.prisma.$transaction([
      this.prisma.order.count({ where: { buyerId: userId } }),
      this.prisma.order.findMany({
        where: { buyerId: userId },
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
        include: purchaseInclude,
      }),
    ]);

    return {
      items: purchases.map((purchase) => this.serialize(purchase)),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  async getPurchase(id: string, userId?: string, accessToken?: string) {
    let purchase = await this.prisma.order.findUnique({
      where: { id },
      include: purchaseInclude,
    });
    if (purchase && !purchase.buyerId && purchase.status === OrderStatus.PAID && userId) {
      await claimVerifiedPurchases(this.prisma, userId);
      purchase = await this.prisma.order.findUnique({ where: { id }, include: purchaseInclude });
    }
    this.assertAccess(purchase, userId, accessToken);
    return this.serialize(purchase);
  }

  async claimPurchase(id: string, userId: string, accessToken: string) {
    const purchase = await this.prisma.order.findUnique({
      where: { id },
      select: {
        id: true,
        buyerId: true,
        guestAccessTokenHash: true,
        guestAccessTokenExpiresAt: true,
      },
    });
    if (
      !purchase ||
      purchase.buyerId ||
      !matchesPurchaseAccessToken(
        purchase.guestAccessTokenHash,
        purchase.guestAccessTokenExpiresAt,
        accessToken,
      )
    ) {
      throw new NotFoundException('Compra no encontrada.');
    }
    const claimed = await this.prisma.order.updateMany({
      where: {
        id: purchase.id,
        buyerId: null,
        guestAccessTokenHash: purchase.guestAccessTokenHash,
        guestAccessTokenExpiresAt: { gt: new Date() },
      },
      data: { buyerId: userId, guestAccessTokenHash: null, guestAccessTokenExpiresAt: null },
    });
    if (claimed.count !== 1) throw new NotFoundException('Compra no encontrada.');
    return this.getPurchase(id, userId);
  }

  async listDownloads(id: string, userId?: string, accessToken?: string, ipAddress?: string) {
    const purchaseAccess = await this.getPurchase(id, userId, accessToken);
    if (purchaseAccess.status !== OrderStatus.PAID) {
      throw new BadRequestException('La descarga solo está disponible para compras pagadas.');
    }

    const purchase = await this.prisma.order.findFirst({
      where: { id, status: OrderStatus.PAID },
      include: {
        items: {
          orderBy: { createdAt: 'asc' },
          include: {
            deliveryFiles: {
              orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
              include: { asset: true },
            },
            beat: {
              include: {
                audioAsset: true,
                files: {
                  orderBy: [{ role: 'asc' }, { sortOrder: 'asc' }],
                  include: { asset: true },
                },
              },
            },
          },
        },
      },
    });
    if (!purchase) throw new NotFoundException('Compra no encontrada.');
    const pendingDownloads = [];
    const events: Prisma.BeatEventCreateManyInput[] = [];
    const unavailableFiles: Array<{
      title: string;
      role: BeatFileRole;
      label: string;
      fileName: string;
    }> = [];
    for (const item of purchase.items) {
      const attached = item.deliveryFiles.length
        ? item.deliveryFiles.map((file) => ({
            role: file.role,
            label: file.label,
            asset: { ...file.asset, originalName: file.originalName },
          }))
        : (() => {
            const masterFile = item.beat.files.find((file) => file.role === BeatFileRole.MASTER);
            return [
              masterFile
                ? {
                    role: masterFile.role,
                    label: masterFile.label,
                    asset: masterFile.asset,
                  }
                : { role: BeatFileRole.MASTER, label: 'Master', asset: item.beat.audioAsset },
              ...item.beat.files
                .filter(
                  (file) =>
                    file.role !== BeatFileRole.MASTER &&
                    this.isFileIncludedInLicense(file.role, item.includesStems),
                )
                .map((file) => ({
                  role: file.role,
                  label: file.label,
                  asset: file.asset,
                })),
            ];
          })();
      for (const file of attached.filter(
        (candidate) => candidate.asset.status !== FileAssetStatus.READY,
      )) {
        unavailableFiles.push({
          title: item.title,
          role: file.role,
          label: file.label ?? file.asset.originalName,
          fileName: file.asset.originalName,
        });
      }
      const readyFiles = attached.filter((file) => file.asset.status === FileAssetStatus.READY);
      const currentAssetIds = new Set([
        item.beat.audioAsset.id,
        ...item.beat.files.map((file) => file.assetId),
      ]);
      for (const file of readyFiles) {
        events.push({
          beatId: item.beatId,
          type: 'DOWNLOAD',
          metadata: {
            orderId: id,
            assetId: file.asset.id,
            ...(userId ? { userId } : {}),
            ...(ipAddress ? { ipAddress } : {}),
          },
        });
        pendingDownloads.push({
          orderItemId: item.id,
          beatId: item.beatId,
          title: item.title,
          licenseName: item.licenseName,
          role: file.role,
          label: file.label ?? file.asset.originalName,
          fileName: file.asset.originalName,
          replaced: !currentAssetIds.has(file.asset.id),
          asset: file.asset,
        });
      }
    }
    const downloads = await mapConcurrent(pendingDownloads, 8, async ({ asset, ...download }) => {
      const signed = await this.files.withUrl(asset);
      return { ...download, url: signed.audioUrl ?? signed.downloadUrl ?? signed.imageUrl ?? null };
    });
    if (events.length) await this.prisma.beatEvent.createMany({ data: events });
    return { orderId: id, downloads, unavailableFiles };
  }

  async listDownloadHistory(id: string, userId?: string, accessToken?: string) {
    const purchase = await this.getPurchase(id, userId, accessToken);
    const beatIds = [...new Set(purchase.items.map((item) => item.beatId))];
    if (beatIds.length === 0) return { orderId: id, downloads: [] };
    const titleByBeatId = new Map(purchase.items.map((item) => [item.beatId, item.title]));
    const filenameByAssetId = new Map(
      purchase.items.flatMap((item) =>
        item.deliveryFiles.map((file) => [file.assetId, file.label ?? file.originalName] as const),
      ),
    );
    const events = await this.prisma.beatEvent.findMany({
      where: {
        beatId: { in: beatIds },
        type: 'DOWNLOAD',
        metadata: { path: ['orderId'], equals: id },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { beatId: true, metadata: true, createdAt: true },
    });
    return {
      orderId: id,
      downloads: events.map((event) => {
        const metadata =
          event.metadata && typeof event.metadata === 'object' && !Array.isArray(event.metadata)
            ? (event.metadata as Record<string, unknown>)
            : {};
        const assetId = typeof metadata.assetId === 'string' ? metadata.assetId : null;
        return {
          title: titleByBeatId.get(event.beatId) ?? '',
          fileName: assetId ? (filenameByAssetId.get(assetId) ?? null) : null,
          userId: typeof metadata.userId === 'string' ? metadata.userId : null,
          ipAddress: typeof metadata.ipAddress === 'string' ? metadata.ipAddress : null,
          createdAt: event.createdAt.toISOString(),
        };
      }),
    };
  }

  private isFileIncludedInLicense(role: BeatFileRole, includesStems: boolean): boolean {
    return role !== BeatFileRole.STEMS || includesStems;
  }

  async listContracts(id: string, userId?: string, accessToken?: string) {
    const purchase = await this.getPurchase(id, userId, accessToken);
    return {
      orderId: id,
      contracts: purchase.items.map((item) => ({
        orderItemId: item.id,
        beatId: item.beatId,
        title: item.title,
        licenseName: item.licenseName,
        contract: item.contract,
      })),
    };
  }

  async acceptContract(id: string, contractId: string, userId?: string, accessToken?: string) {
    const purchase = await this.getPurchase(id, userId, accessToken);
    if (purchase.status !== 'PAID')
      throw new BadRequestException(
        'El contrato solo puede aceptarse cuando la orden está pagada.',
      );
    const item = purchase.items.find((candidate) => candidate.contract?.id === contractId);
    if (!item?.contract) throw new NotFoundException('Contrato no encontrado.');
    const acceptedAt = item.contract.acceptedAt ? new Date(item.contract.acceptedAt) : new Date();
    await this.prisma.purchaseContract.update({
      where: { id: contractId },
      data: { acceptedAt },
    });
    return { contractId, acceptedAt: acceptedAt.toISOString() };
  }

  async getContractsPdf(id: string, userId?: string, accessToken?: string): Promise<Uint8Array> {
    const purchase = await this.getPurchase(id, userId, accessToken);
    const contracts = purchase.items.filter((item) => item.contract);
    if (contracts.length === 0)
      throw new NotFoundException('La compra no tiene contratos generados.');

    const document = await PDFDocument.create();
    const regular = await document.embedFont(StandardFonts.Helvetica);
    const bold = await document.embedFont(StandardFonts.HelveticaBold);
    const pageSize: [number, number] = [595.28, 841.89];
    let page = document.addPage(pageSize);
    let y = pageSize[1] - 56;
    const margin = 48;
    const maxWidth = pageSize[0] - margin * 2;

    const ensureSpace = (height: number) => {
      if (y - height < 48) {
        page = document.addPage(pageSize);
        y = pageSize[1] - 56;
      }
    };
    const drawWrapped = (
      text: string,
      font = regular,
      size = 9.5,
      color = rgb(0.16, 0.18, 0.2),
    ) => {
      const words = text.split(/\s+/);
      let line = '';
      const lines: string[] = [];
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(candidate, size) > maxWidth && line) {
          lines.push(line);
          line = word;
        } else line = candidate;
      }
      if (line) lines.push(line);
      const lineHeight = size + 4;
      for (const current of lines) {
        ensureSpace(lineHeight);
        page.drawText(current, { x: margin, y, size, font, color });
        y -= lineHeight;
      }
    };

    page.drawText('Mundo Sonoro · Contratos de licencia', {
      x: margin,
      y,
      size: 18,
      font: bold,
      color: rgb(0.08, 0.1, 0.11),
    });
    y -= 24;
    drawWrapped(
      `Orden ${purchase.id} · ${new Date(purchase.createdAt).toLocaleDateString('es-AR')}`,
      regular,
      9,
      rgb(0.35, 0.38, 0.4),
    );
    y -= 12;

    contracts.forEach((item, index) => {
      ensureSpace(30);
      page.drawText(`${index + 1}. ${item.title} · ${item.licenseName}`, {
        x: margin,
        y,
        size: 12,
        font: bold,
        color: rgb(0.28, 0.46, 0.05),
      });
      y -= 20;
      item.contract!.content.split('\n').forEach((line) => {
        if (!line.trim()) {
          y -= 6;
          return;
        }
        const heading =
          /:$/.test(line) ||
          line === 'ARCHIVOS ENTREGADOS:' ||
          line === 'DERECHOS SOBRE EL MASTER:' ||
          line === 'DERECHOS SOBRE LA COMPOSICIÓN:' ||
          line === 'PUBLISHING:';
        drawWrapped(line, heading ? bold : regular, heading ? 9.5 : 9.5);
      });
      y -= 14;
    });

    return document.save();
  }

  async listContractsForProducer(orderId: string, producerId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, items: { some: { producerId } } },
      include: {
        items: {
          where: { producerId },
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            beatId: true,
            title: true,
            licenseName: true,
            contract: {
              select: {
                id: true,
                status: true,
                version: true,
                licenseVersion: true,
                contractVersion: true,
                installments: true,
                content: true,
                contentHash: true,
                acceptedAt: true,
                createdAt: true,
              },
            },
          },
        },
      },
    });
    if (!order) throw new NotFoundException('Orden no encontrada.');
    return {
      orderId,
      contracts: order.items.map((item) => ({
        orderItemId: item.id,
        beatId: item.beatId,
        title: item.title,
        licenseName: item.licenseName,
        contract: item.contract
          ? {
              ...item.contract,
              acceptedAt: item.contract.acceptedAt?.toISOString() ?? null,
              createdAt: item.contract.createdAt.toISOString(),
            }
          : null,
      })),
    };
  }

  private assertAccess(
    purchase: PurchaseRecord | null,
    userId?: string,
    accessToken?: string,
  ): asserts purchase is PurchaseRecord {
    if (!purchase) throw new NotFoundException('Compra no encontrada.');
    const ownsPurchase = Boolean(userId && purchase.buyerId === userId);
    const hasGuestAccess =
      !purchase.buyerId &&
      matchesPurchaseAccessToken(
        purchase.guestAccessTokenHash,
        purchase.guestAccessTokenExpiresAt,
        accessToken,
      );
    if (!ownsPurchase && !hasGuestAccess) throw new NotFoundException('Compra no encontrada.');
  }

  private serialize(purchase: PurchaseRecord) {
    return {
      id: purchase.id,
      buyerEmail: purchase.buyerEmail,
      currency: purchase.currency,
      totalCents: purchase.totalCents,
      status: purchase.status,
      externalReference: purchase.externalReference,
      createdAt: purchase.createdAt.toISOString(),
      updatedAt: purchase.updatedAt.toISOString(),
      items: purchase.items.map((item) => ({
        ...item,
        createdAt: item.createdAt.toISOString(),
        contract: item.contract
          ? {
              ...item.contract,
              acceptedAt: item.contract.acceptedAt?.toISOString() ?? null,
              createdAt: item.contract.createdAt.toISOString(),
            }
          : null,
      })),
      payments: purchase.payments.map((payment) => ({
        ...payment,
        createdAt: payment.createdAt.toISOString(),
        updatedAt: payment.updatedAt.toISOString(),
      })),
    };
  }
}
