import { DigitalPurchaseStatus, OrderStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';

/** Associate only unclaimed paid purchases with the verified owner of the email. */
export async function claimVerifiedPurchases(prisma: PrismaService, userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, emailVerifiedAt: true, isActive: true },
  });
  if (!user?.isActive || !user.emailVerifiedAt) return;
  const buyerEmail = { equals: user.email.trim(), mode: 'insensitive' as const };
  await prisma.$transaction([
    prisma.order.updateMany({
      where: { buyerId: null, buyerEmail, status: OrderStatus.PAID },
      data: { buyerId: userId, guestAccessTokenHash: null, guestAccessTokenExpiresAt: null },
    }),
    prisma.digitalProductPurchase.updateMany({
      where: { buyerId: null, buyerEmail, status: DigitalPurchaseStatus.PAID },
      data: { buyerId: userId, accessTokenHash: null, accessTokenExpiresAt: null },
    }),
  ]);
}
