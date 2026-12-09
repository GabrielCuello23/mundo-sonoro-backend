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

describe('receipt delivery', () => {
  const order = {
    id: 'order-1',
    buyerEmail: 'buyer@example.com',
    currency: 'ARS',
    totalCents: 100,
    status: 'PAID',
    receiptEmailSentAt: null,
    receiptLanguage: 'en',
    items: [{ title: 'Beat', licenseName: 'Basic', contract: { status: 'ACTIVE' } }],
  };
  const findUnique = jest.fn();
  const update = jest.fn();
  const originalFetch = global.fetch;
  const send = jest.fn();
  const service = new PaymentsService(
    { order: { findUnique, update } } as never,
    {
      get: jest.fn((key: string) =>
        key === 'email.resendApiKey'
          ? 'test-key'
          : key === 'app.publicSiteUrl'
            ? 'https://example.test/'
            : undefined,
      ),
      getOrThrow: jest.fn(() => 'Mundo Sonoro <test@example.test>'),
    } as never,
    {} as never,
    {} as never,
  );
  beforeEach(() => {
    jest.clearAllMocks();
    findUnique.mockResolvedValue(order);
    global.fetch = send as typeof fetch;
  });
  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('sends a receipt without a bearer token and marks it sent', async () => {
    send.mockResolvedValue({ ok: true });
    await service.sendOrderReceipt(order.id);
    const options = send.mock.calls[0][1] as RequestInit;
    const body = JSON.parse(String(options.body)) as { text: string; html: string };
    expect(body.text).toContain('https://example.test/purchase/order-1');
    expect(body.text).not.toContain('token=');
    expect(body.html).not.toContain('token=');
    expect(options.headers).toMatchObject({ 'Idempotency-Key': 'receipt/order-1' });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('keeps a failed receipt pending for reconciliation', async () => {
    send.mockResolvedValue({ ok: false, status: 503 });
    await service.sendOrderReceipt(order.id);
    expect(update).not.toHaveBeenCalled();
  });
  it('throws a provider failure to allow durable worker retries', async () => {
    send.mockResolvedValue({ ok: false, status: 503 });
    await expect(service.sendOrderReceipt(order.id, true)).rejects.toThrow('503');
    expect(update).not.toHaveBeenCalled();
  });
});
