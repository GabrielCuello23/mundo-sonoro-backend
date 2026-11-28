import { BadRequestException } from '@nestjs/common';
import { IdentityService } from './identity.service';

describe('IdentityService registration', () => {
  it('does not attach a password identity to an existing account', async () => {
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 'user-1', identities: [] }),
        create: jest.fn(),
      },
    };
    const service = new IdentityService(prisma as never, {} as never, {} as never);

    await expect(
      service.register({
        email: 'existing@example.com',
        password: 'Password-123!',
        displayName: 'Attacker',
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.create).not.toHaveBeenCalled();
  });
});
