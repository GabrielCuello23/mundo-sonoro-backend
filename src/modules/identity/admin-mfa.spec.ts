import { createHash } from 'node:crypto';
import { UserRole } from '@prisma/client';
import { IdentityService } from './identity.service';

describe('administrator second factor', () => {
  const challenge = {
    id: 'challenge',
    userId: 'admin',
    codeHash: createHash('sha256').update('123456').digest('hex'),
    expiresAt: new Date(Date.now() + 60_000),
    consumedAt: null,
    attempts: 0,
  };
  const prisma = {
    adminLoginChallenge: { findUnique: jest.fn(), updateMany: jest.fn() },
    user: { findUnique: jest.fn() },
    authSession: { create: jest.fn() },
  };
  const config = { get: jest.fn(), getOrThrow: jest.fn() };
  beforeEach(() => {
    jest.resetAllMocks();
    prisma.adminLoginChallenge.findUnique.mockResolvedValue(challenge);
    prisma.adminLoginChallenge.updateMany.mockResolvedValue({ count: 1 });
  });
  it('rejects an incorrect code and increments attempts without creating a session', async () => {
    const service = new IdentityService(prisma as never, config as never, {} as never);
    await expect(
      service.verifyAdminMfa({ challengeId: 'challenge', code: '999999' }),
    ).rejects.toThrow();
    expect(prisma.adminLoginChallenge.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { attempts: { increment: 1 } } }),
    );
    expect(prisma.authSession.create).not.toHaveBeenCalled();
  });
  it('does not issue a session for a challenge already consumed concurrently', async () => {
    prisma.adminLoginChallenge.updateMany.mockResolvedValue({ count: 0 });
    prisma.user.findUnique.mockResolvedValue({
      id: 'admin',
      isActive: true,
      role: UserRole.SUPERADMIN,
    });
    const service = new IdentityService(prisma as never, config as never, {} as never);
    await expect(
      service.verifyAdminMfa({ challengeId: 'challenge', code: '123456' }),
    ).rejects.toThrow();
    expect(prisma.authSession.create).not.toHaveBeenCalled();
  });
});
