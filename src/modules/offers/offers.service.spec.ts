import { BadRequestException } from '@nestjs/common';
import { OffersService } from './offers.service';

function makeService() {
  const prisma = {
    beatLicense: { findFirst: jest.fn() },
    offer: {
      create: jest.fn(),
      updateMany: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    offerMessage: { create: jest.fn() },
  };
  const notifications = { create: jest.fn().mockResolvedValue({ id: 'notification-1' }) };
  const config = { get: jest.fn().mockReturnValue('true') };
  return {
    service: new OffersService(
      prisma as never,
      {} as never,
      notifications as never,
      undefined,
      config as never,
    ),
    prisma,
    notifications,
  };
}

describe('OffersService negotiations', () => {
  it('rejects offers with an expiration beyond thirty days', async () => {
    const { service, prisma } = makeService();
    await expect(
      service.createOffer('buyer-1', {
        beatId: 'beat-1',
        licenseId: 'license-1',
        amountCents: 1200,
        expiresAt: new Date(Date.now() + 31 * 24 * 60 * 60 * 1000).toISOString(),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.beatLicense.findFirst).not.toHaveBeenCalled();
  });

  it('creates an offer with an initial message and notifies the producer', async () => {
    const { service, prisma, notifications } = makeService();
    prisma.beatLicense.findFirst.mockResolvedValue({
      id: 'license-1',
      beat: { id: 'beat-1', title: 'Beat Uno', ownerId: 'producer-1' },
    });
    prisma.offer.create.mockResolvedValue({
      id: 'offer-1',
      status: 'PENDING',
      amountCents: 1200,
      message: '¿Podemos negociar?',
      expiresAt: new Date('2026-12-01T00:00:00.000Z'),
      acceptedAt: null,
      createdAt: new Date('2026-11-27T00:00:00.000Z'),
      updatedAt: new Date('2026-11-27T00:00:00.000Z'),
      buyer: { id: 'buyer-1', displayName: 'Buyer', email: 'buyer@example.com', username: 'buyer' },
      producer: { id: 'producer-1', displayName: 'Producer', username: 'producer' },
      beat: { id: 'beat-1', title: 'Beat Uno', ownerId: 'producer-1' },
      license: {
        id: 'license-1',
        type: 'BASIC',
        name: 'Basic',
        priceCents: 1500,
        deliveryFormat: 'MP3',
        terms: null,
      },
      messages: [
        {
          id: 'message-1',
          message: '¿Podemos negociar?',
          proposedAmountCents: 1200,
          createdAt: new Date('2026-11-27T00:00:00.000Z'),
          sender: { id: 'buyer-1', displayName: 'Buyer', role: 'BUYER' },
        },
      ],
      order: null,
    });

    const result = await service.createOffer('buyer-1', {
      beatId: 'beat-1',
      licenseId: 'license-1',
      amountCents: 1200,
      message: '¿Podemos negociar?',
    });

    expect(prisma.offer.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          buyerId: 'buyer-1',
          producerId: 'producer-1',
          amountCents: 1200,
        }),
      }),
    );
    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'producer-1',
        type: 'OFFER_RECEIVED',
        entityId: 'offer-1',
      }),
    );
    expect(result).toMatchObject({ id: 'offer-1', status: 'PENDING', amountCents: 1200 });
  });
});
