import { BadRequestException } from '@nestjs/common';
import { BeatFileRole, FileAssetKind, FileAssetStatus, OrderStatus } from '@prisma/client';
import { PurchasesService } from './purchases.service';

describe('PurchasesService downloads', () => {
  const prisma = {
    order: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
    },
    beatEvent: { create: jest.fn() },
  };
  const files = { withUrl: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  function createService() {
    return new PurchasesService(prisma as never, files as never);
  }

  function accessPurchase(status: OrderStatus) {
    const now = new Date('2026-12-01T00:00:00.000Z');
    return {
      id: 'order-1',
      buyerId: 'buyer-1',
      buyerEmail: 'buyer@example.com',
      currency: 'ARS',
      totalCents: 1000,
      subtotalCents: 1000,
      discountCents: 0,
      status,
      externalReference: 'order-1',
      guestAccessTokenHash: null,
      createdAt: now,
      updatedAt: now,
      items: [
        {
          id: 'item-1',
          beatId: 'beat-1',
          licenseId: 'license-1',
          title: 'Test beat',
          licenseName: 'Basic',
          priceCents: 1000,
          createdAt: now,
          contract: null,
          producer: { id: 'producer-1', displayName: 'Producer', username: 'producer' },
        },
      ],
      payments: [],
    };
  }

  function asset(id: string, originalName: string, kind: FileAssetKind) {
    return {
      id,
      originalName,
      extension: originalName.split('.').pop() ?? 'bin',
      mimeType: 'application/octet-stream',
      sizeBytes: 10,
      kind,
      status: FileAssetStatus.READY,
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
    };
  }

  it('rejects downloads for an unpaid order before reading delivery files', async () => {
    prisma.order.findUnique.mockResolvedValue(accessPurchase(OrderStatus.PENDING));
    const service = createService();

    await expect(service.listDownloads('order-1', 'buyer-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(prisma.order.findFirst).not.toHaveBeenCalled();
    expect(files.withUrl).not.toHaveBeenCalled();
    expect(prisma.beatEvent.create).not.toHaveBeenCalled();
  });

  it('returns the master and only files allowed by the purchased license', async () => {
    const master = asset('master-1', 'master.mp3', FileAssetKind.AUDIO);
    const stems = asset('stems-1', 'stems.zip', FileAssetKind.STEMS);
    const midi = asset('midi-1', 'notes.mid', FileAssetKind.MIDI);
    const license = asset('license-1', 'license.pdf', FileAssetKind.DOCUMENT);
    const now = new Date('2026-12-01T00:00:00.000Z');
    const purchase = {
      ...accessPurchase(OrderStatus.PAID),
      items: [
        {
          id: 'item-1',
          beatId: 'beat-1',
          title: 'Test beat',
          licenseName: 'Basic',
          includesStems: false,
          beat: {
            audioAsset: master,
            files: [
              { role: BeatFileRole.STEMS, label: 'Stems', asset: stems },
              { role: BeatFileRole.MIDI, label: 'MIDI', asset: midi },
              { role: BeatFileRole.LICENSE, label: 'License', asset: license },
            ],
          },
          createdAt: now,
        },
      ],
    };
    prisma.order.findUnique.mockResolvedValue(accessPurchase(OrderStatus.PAID));
    prisma.order.findFirst.mockResolvedValue(purchase);
    files.withUrl.mockImplementation(async (file: { id: string }) => ({
      id: file.id,
      audioUrl: `https://downloads.test/${file.id}`,
    }));
    const service = createService();

    const result = await service.listDownloads('order-1', 'buyer-1');

    expect(result.downloads.map((download) => download.role)).toEqual([
      BeatFileRole.MASTER,
      BeatFileRole.MIDI,
      BeatFileRole.LICENSE,
    ]);
    expect(files.withUrl).not.toHaveBeenCalledWith(stems);
    expect(prisma.beatEvent.create).toHaveBeenCalledTimes(3);
  });
});
