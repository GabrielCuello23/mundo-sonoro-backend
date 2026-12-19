import { BadRequestException } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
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

  it('retries a registration transaction after a concurrent serialization conflict', async () => {
    const createdUser = {
      id: 'user-2',
      email: 'new@example.com',
      displayName: 'New Producer',
      role: UserRole.BUYER,
    };
    const transaction = {
      user: {
        count: jest.fn().mockResolvedValue(1),
        create: jest.fn().mockResolvedValue(createdUser),
      },
      launchWaitlistEntry: { findUnique: jest.fn().mockResolvedValue(null) },
      legalConsent: { createMany: jest.fn().mockResolvedValue({ count: 2 }) },
    };
    let transactionAttempts = 0;
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(async (callback: (tx: typeof transaction) => Promise<unknown>) => {
        transactionAttempts += 1;
        if (transactionAttempts === 1) {
          throw new Prisma.PrismaClientKnownRequestError('Serialization conflict', {
            code: 'P2034',
            clientVersion: 'test',
          });
        }
        return callback(transaction);
      }),
    };
    const service = new IdentityService(prisma as never, {} as never, {} as never);
    const sessionResult = { user: { id: createdUser.id }, token: 'session' };
    Reflect.set(service, 'withSession', jest.fn().mockResolvedValue(sessionResult));

    await expect(
      service.register({
        email: createdUser.email,
        password: 'Password-123!',
        displayName: createdUser.displayName,
        role: UserRole.BUYER,
        acceptedLegalDocuments: true,
      } as never),
    ).resolves.toEqual(sessionResult);

    expect(transactionAttempts).toBe(2);
    expect(transaction.user.create).toHaveBeenCalledTimes(1);
  });
});
