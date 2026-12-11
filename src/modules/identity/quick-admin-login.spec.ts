import { createHash } from 'node:crypto';
import { UserRole } from '@prisma/client';
import { IdentityService } from './identity.service';

describe('quick administrator login', () => {
  const pin = 'TEST42';
  const pinHash = createHash('sha256').update(pin).digest('hex');
  const user = {
    id: 'admin-1',
    email: 'admin@example.test',
    role: UserRole.ADMIN,
    isActive: true,
    displayName: 'Admin',
    username: null,
    storeName: null,
    bio: null,
    emailVerifiedAt: null,
    musicPreferences: [],
    surpriseMe: false,
    avatarAsset: null,
  };
  const prisma = {
    user: { findUnique: jest.fn() },
    authRateLimit: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      upsert: jest.fn(),
      update: jest.fn(),
      deleteMany: jest.fn(),
    },
    authSession: { create: jest.fn(), findUnique: jest.fn() },
  };
  const config = {
    get: jest.fn((key: string) =>
      key === 'auth.quickAdminPinHash'
        ? pinHash
        : key === 'app.nodeEnv'
          ? 'development'
          : undefined,
    ),
    getOrThrow: jest.fn(() => 'unit-test-secret'),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.user.findUnique.mockResolvedValue(user);
    prisma.authRateLimit.findMany.mockResolvedValue([]);
    prisma.authRateLimit.findUnique.mockResolvedValue(null);
  });

  it('issues a session only for an active administrator with the configured PIN', async () => {
    const service = new IdentityService(prisma as never, config as never, {} as never);
    const result = await service.quickAdminLogin(
      { email: ' ADMIN@example.test ', pin },
      { ipAddress: '127.0.0.1' },
    );
    expect(result.user.role).toBe(UserRole.ADMIN);
    expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { email: user.email } });
    expect(prisma.authSession.create).toHaveBeenCalledTimes(1);
  });

  it('accepts the quick-admin session for authenticated requests', async () => {
    const service = new IdentityService(prisma as never, config as never, {} as never);
    const result = await service.quickAdminLogin({ email: user.email, pin });
    prisma.authSession.findUnique.mockImplementation(
      async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        userId: user.id,
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
        user,
      }),
    );

    await expect(service.userFromToken(result.token)).resolves.toMatchObject({
      id: user.id,
      role: UserRole.ADMIN,
    });
  });

  it.each([UserRole.BUYER, UserRole.PRODUCER])(
    'rejects role %s even with the right PIN',
    async (role) => {
      prisma.user.findUnique.mockResolvedValue({ ...user, role });
      const service = new IdentityService(prisma as never, config as never, {} as never);
      await expect(service.quickAdminLogin({ email: user.email, pin })).rejects.toThrow();
      expect(prisma.authSession.create).not.toHaveBeenCalled();
      expect(prisma.authRateLimit.upsert).toHaveBeenCalled();
    },
  );

  it('rejects a wrong PIN and records the failure', async () => {
    const service = new IdentityService(prisma as never, config as never, {} as never);
    await expect(service.quickAdminLogin({ email: user.email, pin: 'WRONG1' })).rejects.toThrow();
    expect(prisma.authSession.create).not.toHaveBeenCalled();
    expect(prisma.authRateLimit.upsert).toHaveBeenCalledTimes(2);
  });

  it.each(['production', 'staging', 'test'])(
    'rejects quick access in %s even with a valid PIN',
    async (environment) => {
      config.get.mockImplementationOnce(() => environment);
      const service = new IdentityService(prisma as never, config as never, {} as never);
      await expect(service.quickAdminLogin({ email: user.email, pin })).rejects.toThrow();
      expect(prisma.authSession.create).not.toHaveBeenCalled();
    },
  );

  it('is unavailable without a configured PIN hash', async () => {
    config.get.mockImplementationOnce(() => 'development').mockImplementationOnce(() => undefined);
    const service = new IdentityService(prisma as never, config as never, {} as never);
    await expect(service.quickAdminLogin({ email: user.email, pin })).rejects.toThrow();
    expect(prisma.authSession.create).not.toHaveBeenCalled();
  });
});
