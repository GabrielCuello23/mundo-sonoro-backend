import { createHash } from 'node:crypto';
import {
  matchesPurchaseAccessToken,
  purchaseTokenExpiry,
  PURCHASE_ACCESS_TOKEN_TTL_MS,
} from './purchase-access-token';

describe('guest purchase access tokens', () => {
  const token = 'guest-secret';
  const hash = createHash('sha256').update(token).digest('hex');
  const now = new Date('2026-12-09T12:00:00Z');
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(now);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('issues expiry at 24 hours and only accepts the matching unexpired token', () => {
    const expiry = purchaseTokenExpiry();
    expect(expiry.getTime() - now.getTime()).toBe(PURCHASE_ACCESS_TOKEN_TTL_MS);
    expect(matchesPurchaseAccessToken(hash, expiry, token)).toBe(true);
    expect(matchesPurchaseAccessToken(hash, expiry, 'wrong')).toBe(false);
    jest.setSystemTime(expiry);
    expect(matchesPurchaseAccessToken(hash, expiry, token)).toBe(false);
  });

  it('rejects legacy tokens without an expiry and invalid expiry values', () => {
    expect(matchesPurchaseAccessToken(hash, null, token)).toBe(false);
    expect(matchesPurchaseAccessToken(hash, new Date('invalid'), token)).toBe(false);
  });
});
