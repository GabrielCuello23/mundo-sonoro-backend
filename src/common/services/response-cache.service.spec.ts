import { ResponseCacheService } from './response-cache.service';

describe('response cache request coalescing', () => {
  it('loads once for concurrent callers and retries after a source error', async () => {
    const service = new ResponseCacheService({ get: () => undefined } as never);
    const load = jest.fn(async () => ({ value: 42 }));
    const result = await Promise.all([
      service.remember('key', 120, load),
      service.remember('key', 120, load),
    ]);
    expect(result).toEqual([{ value: 42 }, { value: 42 }]);
    expect(load).toHaveBeenCalledTimes(1);
    await expect(
      service.remember('error', 120, async () => {
        throw new Error('source');
      }),
    ).rejects.toThrow('source');
    await expect(service.remember('error', 120, load)).resolves.toEqual({ value: 42 });
  });
});
