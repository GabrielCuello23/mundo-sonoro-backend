import { randomBytes } from 'node:crypto';

export function createReferralCode() {
  return `MS${randomBytes(5).toString('hex').toUpperCase()}`;
}
