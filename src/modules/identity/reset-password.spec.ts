import { UserRole } from '@prisma/client';
import { IdentityService } from './identity.service';

describe('password recovery', () => {
  it('does not reset an administrator password with email alone', async () => {
    const prisma = {
      user: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'admin', isActive: true, role: UserRole.SUPERADMIN }),
      },
      authIdentity: { upsert: jest.fn() },
    };
    const service = new IdentityService(prisma as never, {} as never, {} as never);
    await expect(
      service.resetPassword({
        email: 'admin@example.test',
        code: '123456',
        newPassword: 'new-password',
      }),
    ).rejects.toThrow();
    expect(prisma.authIdentity.upsert).not.toHaveBeenCalled();
  });
  it('does not change a password if the emailed code fails verification', async () => {
    const prisma = {
      user: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'buyer', isActive: true, role: UserRole.BUYER }),
      },
      authIdentity: { upsert: jest.fn() },
    };
    const service = new IdentityService(prisma as never, {} as never, {} as never);
    jest.spyOn(service, 'verifyLoginCode').mockRejectedValue(new Error('invalid code'));
    await expect(
      service.resetPassword({
        email: 'buyer@example.test',
        code: '123456',
        newPassword: 'new-password',
      }),
    ).rejects.toThrow();
    expect(prisma.authIdentity.upsert).not.toHaveBeenCalled();
  });
});
