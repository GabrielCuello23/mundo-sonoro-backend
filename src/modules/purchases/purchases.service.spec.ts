import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { BeatFileRole, FileAssetKind, FileAssetStatus, OrderStatus } from '@prisma/client';
import { PurchasesService } from './purchases.service';

describe('PurchasesService downloads', () => {
  const prisma = {
    order: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
    digitalProductPurchase: { updateMany: jest.fn() },
    $transaction: jest.fn(),
    beatEvent: { createMany: jest.fn() },
    user: { findUnique: jest.fn() },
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

  it('allows a verified email owner to recover a paid guest purchase', async () => {
    prisma.order.findUnique
      .mockResolvedValueOnce({ ...accessPurchase(OrderStatus.PAID), buyerId: null })
      .mockResolvedValueOnce({ ...accessPurchase(OrderStatus.PAID), buyerId: 'verified-user' });
    prisma.user.findUnique.mockResolvedValue({
      email: 'buyer@example.com',
      emailVerifiedAt: new Date(),
      isActive: true,
    });
    await expect(createService().getPurchase('order-1', 'verified-user')).resolves.toMatchObject({
      id: 'order-1',
    });
    expect(prisma.order.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ buyerId: null, status: OrderStatus.PAID }),
      }),
    );
  });

  it.each([
    { email: 'other@example.com', emailVerifiedAt: new Date(), isActive: true },
    { email: 'buyer@example.com', emailVerifiedAt: null, isActive: true },
    { email: 'buyer@example.com', emailVerifiedAt: new Date(), isActive: false },
  ])('denies guest recovery to an unauthorized account', async (user) => {
    prisma.order.findUnique.mockResolvedValue({
      ...accessPurchase(OrderStatus.PAID),
      buyerId: null,
    });
    prisma.user.findUnique.mockResolvedValue(user);
    await expect(createService().getPurchase('order-1', 'other-user')).rejects.toThrow(
      'Compra no encontrada.',
    );
  });

  it('does not recover unpaid or assigned purchases by email', async () => {
    prisma.order.findUnique.mockResolvedValue({
      ...accessPurchase(OrderStatus.PENDING),
      buyerId: null,
    });
    await expect(createService().getPurchase('order-1', 'other-user')).rejects.toThrow();
    prisma.order.findUnique.mockResolvedValue(accessPurchase(OrderStatus.PAID));
    await expect(createService().getPurchase('order-1', 'other-user')).rejects.toThrow();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('accepts a guest token only until its expiry and never after assignment', async () => {
    const token = 'guest-token';
    const guest = {
      ...accessPurchase(OrderStatus.PAID),
      buyerId: null,
      guestAccessTokenHash: createHash('sha256').update(token).digest('hex'),
      guestAccessTokenExpiresAt: new Date(Date.now() + 60_000),
    };
    prisma.order.findUnique.mockResolvedValue(guest);
    await expect(createService().getPurchase('order-1', undefined, token)).resolves.toMatchObject({
      id: 'order-1',
    });
    prisma.order.findUnique.mockResolvedValue({
      ...guest,
      guestAccessTokenExpiresAt: new Date(Date.now() - 1),
    });
    await expect(createService().getPurchase('order-1', undefined, token)).rejects.toThrow();
    prisma.order.findUnique.mockResolvedValue({ ...guest, buyerId: 'owner' });
    await expect(createService().getPurchase('order-1', undefined, token)).rejects.toThrow();
  });

  it('rejects downloads for an unpaid order before reading delivery files', async () => {
    prisma.order.findUnique.mockResolvedValue(accessPurchase(OrderStatus.PENDING));
    const service = createService();

    await expect(service.listDownloads('order-1', 'buyer-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(prisma.order.findFirst).not.toHaveBeenCalled();
    expect(files.withUrl).not.toHaveBeenCalled();
    expect(prisma.beatEvent.createMany).not.toHaveBeenCalled();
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
          deliveryFiles: [],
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
    expect(prisma.beatEvent.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.beatEvent.createMany.mock.calls[0][0].data).toHaveLength(3);
  });
});
