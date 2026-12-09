import { ConfigService } from '@nestjs/config';
import { OperationsMonitorService } from './operations-monitor.service';

describe('operational alerts', () => {
  const fetchMock = jest.fn();
  const originalFetch = global.fetch;
  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = fetchMock as typeof fetch;
  });
  afterAll(() => {
    global.fetch = originalFetch;
  });
  function monitor(recipient = 'ops@example.test') {
    const counts = { count: jest.fn().mockResolvedValue(0) };
    return new OperationsMonitorService(
      { getStatus: jest.fn().mockRejectedValue(new Error('Dependency down')) } as never,
      {
        payment: counts,
        digitalProductPurchase: counts,
        serviceOrder: counts,
        order: counts,
      } as never,
      new ConfigService({
        operations: { alertEmail: recipient },
        email: { resendApiKey: 'test', from: 'ops@example.test' },
      }),
    );
  }
  it('alerts for dependency failures and suppresses repeated messages for an hour', async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = monitor();
    await service.check();
    await service.check();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body)) as {
      to: string[];
      text: string;
    };
    expect(body.to).toEqual(['ops@example.test']);
    expect(body.text).toContain('Dependencias');
  });
  it('retries after a failed alert delivery', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 503 }).mockResolvedValue({ ok: true });
    const service = monitor();
    await service.check();
    await service.check();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('does not claim delivery when a destination is missing', async () => {
    await monitor('').check();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
