import jwt from 'jsonwebtoken';
import { UnauthorizedException } from '@nestjs/common';
import { IdentityService } from './identity.service';
import { SessionGuard } from '../../common/guards/session.guard';
import { IS_PUBLIC_KEY, PUBLIC_SESSION_KEY } from '../../common/decorators/public.decorator';

const secret = 'test-session-secret';
const user = {
  id: 'buyer',
  isActive: true,
  role: 'BUYER',
  email: 'buyer@example.test',
  musicPreferences: [],
};
const token = jwt.sign({ sub: user.id, jti: 'session', reason: 'email-code-login' }, secret);

describe('session read cost and revocation', () => {
  const prisma = { authSession: { findUnique: jest.fn() }, user: { findUnique: jest.fn() } };
  const files = { withUrl: jest.fn() };
  const service = new IdentityService(
    prisma as never,
    { getOrThrow: () => secret } as never,
    files as never,
  );
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.authSession.findUnique.mockResolvedValue({
      userId: user.id,
      user,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
    });
  });
  it('validates once without another user query or signing an avatar', async () => {
    await expect(service.userFromToken(token)).resolves.toMatchObject({
      id: user.id,
      avatarUrl: null,
    });
    expect(prisma.authSession.findUnique).toHaveBeenCalledTimes(1);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(files.withUrl).not.toHaveBeenCalled();
  });
  it.each([
    { revokedAt: new Date() },
    { expiresAt: new Date(0) },
    { userId: 'someone-else' },
    { user: { ...user, isActive: false } },
    { user: { ...user, role: 'SUPERADMIN' } },
  ])('continues enforcing invalid session checks: %j', async (override) => {
    prisma.authSession.findUnique.mockResolvedValue({
      userId: user.id,
      user,
      expiresAt: new Date(Date.now() + 60000),
      ...override,
    });
    await expect(service.userFromToken(token)).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it('skips session hydration only for explicitly anonymous public routes', async () => {
    const identity = { userFromToken: jest.fn() };
    const reflector = {
      getAllAndOverride: (key: string) =>
        key === IS_PUBLIC_KEY ? true : key === PUBLIC_SESSION_KEY ? false : undefined,
    };
    const guard = new SessionGuard(
      reflector as never,
      identity as never,
      { getOrThrow: () => 'session' } as never,
    );
    await expect(
      guard.canActivate({
        getHandler: () => null,
        getClass: () => null,
        switchToHttp: () => ({ getRequest: () => ({ cookies: { session: token } }) }),
      } as never),
    ).resolves.toBe(true);
    expect(identity.userFromToken).not.toHaveBeenCalled();
  });
});
