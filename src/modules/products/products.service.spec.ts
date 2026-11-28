import { BadRequestException } from '@nestjs/common';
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
  };
  const files = {};
  const identity = {};

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('rejects creating a product directly as published before persisting it', async () => {
    const service = new ProductsService(prisma as never, files as never, identity as never);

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
    const service = new ProductsService(prisma as never, files as never, identity as never);

    await expect(
      service.updateDigitalProduct('owner-1', 'product-1', {
        status: DigitalProductStatus.PUBLISHED,
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.digitalProduct.update).not.toHaveBeenCalled();
  });
});
