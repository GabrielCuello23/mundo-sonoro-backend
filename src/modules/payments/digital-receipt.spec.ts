import { DigitalPurchaseStatus, PurchaseContractStatus } from '@prisma/client';
import { PaymentsService } from './payments.service';

describe('digital purchase receipt', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });
  it('sends a recoverable library link without a bearer token for a paid kit', async () => {
    const update = jest.fn();
    const prisma = {
      digitalProductPurchase: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'kit',
          status: DigitalPurchaseStatus.PAID,
          receiptEmailSentAt: null,
          buyerEmail: 'buyer@example.test',
          receiptLanguage: 'en',
          product: { title: 'Samples' },
          contract: { status: PurchaseContractStatus.ACTIVE },
        }),
        update,
      },
    };
    const config = {
      get: jest.fn((key: string) =>
        key === 'email.resendApiKey'
          ? 'test'
          : key === 'app.publicSiteUrl'
            ? 'https://example.test'
            : undefined,
      ),
      getOrThrow: jest.fn(() => 'from@example.test'),
    };
    const send = jest.fn().mockResolvedValue({ ok: true });
    global.fetch = send as typeof fetch;
    const service = new PaymentsService(prisma as never, config as never, {} as never, {} as never);
    await service.sendDigitalReceipt('kit');
    const body = JSON.parse(String((send.mock.calls[0][1] as RequestInit).body)) as {
      text: string;
    };
    expect(body.text).toContain('https://example.test/purchases');
    expect(body.text).not.toContain('token=');
    expect(update).toHaveBeenCalledTimes(1);
  });
});
