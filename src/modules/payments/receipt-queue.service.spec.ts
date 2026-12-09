import { ReceiptQueueService } from './receipt-queue.service';

const mockAdd = jest.fn();
jest.mock('bullmq', () => ({
  Queue: jest.fn().mockImplementation(() => ({ add: mockAdd, on: jest.fn(), close: jest.fn() })),
}));
jest.mock('ioredis', () =>
  jest.fn().mockImplementation(() => ({ on: jest.fn(), disconnect: jest.fn() })),
);

describe('durable receipt scheduling', () => {
  const config = { get: (key: string) => (key === 'redis.url' ? 'redis://localhost' : 'test-key') };
  beforeEach(() => {
    jest.clearAllMocks();
  });
  it('deduplicates receipts by purchase with exponential worker retries', async () => {
    mockAdd.mockResolvedValue({});
    await new ReceiptQueueService(config as never).enqueue('order', '123');
    expect(mockAdd).toHaveBeenCalledWith(
      'send-receipt',
      { kind: 'order', id: '123' },
      expect.objectContaining({
        jobId: 'receipt-order-123',
        attempts: 5,
        backoff: { type: 'exponential', delay: 5000 },
      }),
    );
  });
  it('allows checkout to finish during a Redis outage and leaves reconciliation to retry', async () => {
    mockAdd.mockRejectedValue(new Error('offline'));
    await expect(
      new ReceiptQueueService(config as never).enqueue('digital', '123'),
    ).resolves.toBeUndefined();
  });
  it('bounds waiting even when a Redis connection never becomes ready', async () => {
    jest.useFakeTimers();
    try {
      mockAdd.mockReturnValue(new Promise(() => undefined));
      const scheduled = new ReceiptQueueService(config as never).enqueue('order', '123');
      await jest.advanceTimersByTimeAsync(1501);
      await expect(scheduled).resolves.toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });
});
