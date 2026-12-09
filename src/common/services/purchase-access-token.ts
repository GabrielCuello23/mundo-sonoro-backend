import { createHash, timingSafeEqual } from 'node:crypto';

export const PURCHASE_ACCESS_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export function purchaseTokenExpiry(): Date {
  return new Date(Date.now() + PURCHASE_ACCESS_TOKEN_TTL_MS);
}

export function matchesPurchaseAccessToken(
  hash: string | null,
  expiresAt: Date | null,
  value?: string,
): boolean {
  if (
    !hash ||
    !value ||
    !expiresAt ||
    !Number.isFinite(expiresAt.getTime()) ||
    expiresAt.getTime() <= Date.now()
  )
    return false;
  const expected = Buffer.from(hash, 'utf8');
  const actual = Buffer.from(createHash('sha256').update(value).digest('hex'), 'utf8');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
