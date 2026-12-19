import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DigitalProductStatus } from '@prisma/client';
import { ProductsService } from './products.service';

describe('ProductsService digital products', () => {
  const prisma = {
    digitalProduct: {
      create: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    digitalProductFile: { count: jest.fn() },
    digitalProductPurchase: { findUnique: jest.fn() },
  };
  const files = {};
  const identity = {};
  const config = { get: jest.fn().mockReturnValue('true') };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('checks guest token expiry for kit downloads and contracts', async () => {
    const token = 'guest-token';
    const purchase = {
      id: 'kit',
      buyerId: null,
      productId: 'product',
      status: 'PAID',
      accessTokenHash: createHash('sha256').update(token).digest('hex'),
      accessTokenExpiresAt: new Date(Date.now() + 60_000),
      product: { title: 'Kit', files: [] },
      deliveryFiles: [],
      contract: { id: 'contract', createdAt: new Date(), acceptedAt: null },
    };
    prisma.digitalProductPurchase.findUnique.mockResolvedValue(purchase);
    const service = new ProductsService(
      prisma as never,
      files as never,
      identity as never,
      config as never,
    );
    await expect(
      service.getDigitalPurchaseDownloads('kit', undefined, token),
    ).resolves.toMatchObject({ id: 'kit' });
    await expect(
      service.getDigitalPurchaseContract('kit', undefined, token),
    ).resolves.toMatchObject({ id: 'contract' });
    prisma.digitalProductPurchase.findUnique.mockResolvedValue({
      ...purchase,
      accessTokenExpiresAt: new Date(Date.now() - 1),
    });
    await expect(service.getDigitalPurchaseDownloads('kit', undefined, token)).rejects.toThrow();
    await expect(service.getDigitalPurchaseContract('kit', undefined, token)).rejects.toThrow();
  });

  it('rejects creating a product directly as published before persisting it', async () => {
    const service = new ProductsService(
      prisma as never,
      files as never,
      identity as never,
      config as never,
    );

    await expect(
      service.createDigitalProduct('owner-1', { status: DigitalProductStatus.PUBLISHED } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.digitalProduct.create).not.toHaveBeenCalled();
  });

  it('validates the downloadable file before changing a product to published', async () => {
    prisma.digitalProduct.findFirst.mockResolvedValue({
      id: 'product-1',
      status: DigitalProductStatus.DRAFT,
    });
    prisma.digitalProductFile.count.mockResolvedValue(0);
    const service = new ProductsService(
      prisma as never,
      files as never,
      identity as never,
      config as never,
    );

    await expect(
      service.updateDigitalProduct('owner-1', 'product-1', {
        status: DigitalProductStatus.PUBLISHED,
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.digitalProduct.update).not.toHaveBeenCalled();
  });
});
