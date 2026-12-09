import { DigitalPurchaseStatus, OrderStatus } from '@prisma/client';
import { claimVerifiedPurchases } from './claim-verified-purchases';

describe('verified purchase recovery', () => {
  const prisma = {
    user: { findUnique: jest.fn() },
    order: { updateMany: jest.fn() },
    digitalProductPurchase: { updateMany: jest.fn() },
    $transaction: jest.fn(),
  };
  beforeEach(() => jest.resetAllMocks());
  it('claims only unassigned paid beats and kits for the verified email', async () => {
    prisma.user.findUnique.mockResolvedValue({
      email: 'Buyer@example.com',
      emailVerifiedAt: new Date(),
      isActive: true,
    });
    await claimVerifiedPurchases(prisma as never, 'buyer');
    const email = { equals: 'Buyer@example.com', mode: 'insensitive' };
    expect(prisma.order.updateMany).toHaveBeenCalledWith({
      where: { buyerId: null, buyerEmail: email, status: OrderStatus.PAID },
      data: { buyerId: 'buyer', guestAccessTokenHash: null, guestAccessTokenExpiresAt: null },
    });
    expect(prisma.digitalProductPurchase.updateMany).toHaveBeenCalledWith({
      where: { buyerId: null, buyerEmail: email, status: DigitalPurchaseStatus.PAID },
      data: { buyerId: 'buyer', accessTokenHash: null, accessTokenExpiresAt: null },
    });
  });
  it.each([
    { emailVerifiedAt: null, isActive: true },
    { emailVerifiedAt: new Date(), isActive: false },
  ])('never claims for an unverified or inactive user', async (user) => {
    prisma.user.findUnique.mockResolvedValue({ ...user, email: 'buyer@example.com' });
    await claimVerifiedPurchases(prisma as never, 'buyer');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
