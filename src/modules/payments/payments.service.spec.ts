import { BadRequestException } from '@nestjs/common';
import { PaymentsService } from './payments.service';

function makeService(findMany: jest.Mock) {
  return new PaymentsService(
    {
      beat: { findMany },
    } as never,
    {
      get: jest.fn((key: string) => (key === 'mercadopago.currencyId' ? 'ARS' : undefined)),
    } as never,
    {} as never,
    {} as never,
  );
}

describe('PaymentsService cart quotes', () => {
  it('sums cart licenses from one producer and returns the item count', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'beat-1',
        owner: { id: 'producer-1' },
        licenses: [{ id: 'license-1', priceCents: 1200 }],
      },
      {
        id: 'beat-2',
        owner: { id: 'producer-1' },
        licenses: [{ id: 'license-2', priceCents: 800 }],
      },
    ]);
    const service = makeService(findMany);

    await expect(
      service.quoteMercadoPagoPayment({
        items: [
          { beatId: 'beat-1', licenseId: 'license-1' },
          { beatId: 'beat-2', licenseId: 'license-2' },
        ],
      }),
    ).resolves.toMatchObject({
      subtotalCents: 2000,
      discountCents: 0,
      totalCents: 2000,
      itemCount: 2,
    });
  });

  it('rejects a cart that mixes producers until split payouts exist', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'beat-1',
        owner: { id: 'producer-1' },
        licenses: [{ id: 'license-1', priceCents: 1200 }],
      },
      {
        id: 'beat-2',
        owner: { id: 'producer-2' },
        licenses: [{ id: 'license-2', priceCents: 800 }],
      },
    ]);
    const service = makeService(findMany);

    await expect(
      service.quoteMercadoPagoPayment({
        items: [
          { beatId: 'beat-1', licenseId: 'license-1' },
          { beatId: 'beat-2', licenseId: 'license-2' },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
