import { addCalendarMonths } from '../subscriptions/subscription-ticket.utils';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, RewardTransactionType, UserRole } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { createReferralCode } from './reward-code';

export const REFERRAL_REWARD_POINTS = 30;
export const FREE_MONTH_POINTS = 150;
export const DAILY_SPIN_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const SPIN_REWARDS = [5, 10, 15, 20, 30, 50];

@Injectable()
export class RewardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionsService,
  ) {}

  async getProducerRewards(userId: string) {
    const user = await this.assertProducer(userId);
    const account = await this.ensureAccount(userId);
    const subscription = await this.subscriptions.getStatus(userId);
    const nextSpinAt = account.lastSpinAt
      ? new Date(account.lastSpinAt.getTime() + DAILY_SPIN_COOLDOWN_MS)
      : null;
    const transactions = await this.prisma.rewardTransaction.findMany({
      where: { accountId: account.id },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: { id: true, pointsDelta: true, type: true, description: true, createdAt: true },
    });
    return {
      referralCode: user.referralCode,
      emailVerified: Boolean(user.emailVerifiedAt),
      pointsBalance: account.pointsBalance,
      pointsToFreeMonth: FREE_MONTH_POINTS,
      canRedeem: account.pointsBalance >= FREE_MONTH_POINTS,
      lastSpinAt: account.lastSpinAt?.toISOString() ?? null,
      nextSpinAt: nextSpinAt?.toISOString() ?? null,
      canSpin: !nextSpinAt || nextSpinAt <= new Date(),
      subscription: {
        status: subscription.status,
        isFree: subscription.isFree,
        freeAccessEndsAt: subscription.freeAccessEndsAt,
        currentPeriodEndsAt: subscription.currentPeriodEndsAt,
      },
      transactions: transactions.map((transaction) => ({
        ...transaction,
        createdAt: transaction.createdAt.toISOString(),
      })),
    };
  }

  async spin(userId: string) {
    const producer = await this.assertProducer(userId);
    if (!producer.emailVerifiedAt)
      throw new ForbiddenException('Verificá tu email antes de girar la ruleta.');
    const account = await this.ensureAccount(userId);
    const now = new Date();
    if (
      account.lastSpinAt &&
      account.lastSpinAt.getTime() + DAILY_SPIN_COOLDOWN_MS > now.getTime()
    ) {
      throw new BadRequestException('La ruleta vuelve a estar disponible después de 24 horas.');
    }
    const points = SPIN_REWARDS[Math.floor(Math.random() * SPIN_REWARDS.length)];
    try {
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.rewardAccount.updateMany({
          where: {
            id: account.id,
            OR: [
              { lastSpinAt: null },
              { lastSpinAt: { lte: new Date(now.getTime() - DAILY_SPIN_COOLDOWN_MS) } },
            ],
          },
          data: { lastSpinAt: now, pointsBalance: { increment: points } },
        });
        if (updated.count !== 1)
          throw new BadRequestException('La ruleta vuelve a estar disponible después de 24 horas.');
        await tx.rewardTransaction.create({
          data: {
            accountId: account.id,
            pointsDelta: points,
            type: RewardTransactionType.DAILY_SPIN,
            description: `Ruleta diaria: +${points} puntos`,
          },
        });
      });
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException('No pudimos registrar el giro de la ruleta.');
    }
    return { points, ...(await this.getProducerRewards(userId)) };
  }

  async redeemFreeMonth(userId: string) {
    await this.assertProducer(userId);
    const account = await this.ensureAccount(userId);
    await this.subscriptions.ensureForProducer(userId);
    const freeAccessBeatLimit = await this.subscriptions.getFreeAccessBeatLimit();
    const freeAccessEndsAt = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))::text`;
      const subscription = await tx.producerSubscription.findUniqueOrThrow({ where: { userId } });
      const now = new Date();
      const baseDate = new Date(
        Math.max(
          now.getTime(),
          subscription.freeAccessEndsAt?.getTime() ?? 0,
          subscription.currentPeriodEndsAt?.getTime() ?? 0,
        ),
      );
      const freeAccessEndsAt = addCalendarMonths(baseDate, 1);
      const updated = await tx.rewardAccount.updateMany({
        where: { id: account.id, pointsBalance: { gte: FREE_MONTH_POINTS } },
        data: { pointsBalance: { decrement: FREE_MONTH_POINTS } },
      });
      if (updated.count !== 1)
        throw new BadRequestException(
          `Necesitás ${FREE_MONTH_POINTS} puntos para canjear un mes gratis.`,
        );
      await tx.producerSubscription.update({
        where: { userId },
        data: { status: 'ACTIVE', trialEndsAt: now, freeAccessEndsAt, freeAccessBeatLimit },
      });
      await tx.rewardTransaction.create({
        data: {
          accountId: account.id,
          pointsDelta: -FREE_MONTH_POINTS,
          type: RewardTransactionType.MONTH_REDEEMED,
          description: 'Canje de un mes gratis de suscripción',
        },
      });
      return freeAccessEndsAt;
    });
    return {
      freeAccessEndsAt: freeAccessEndsAt.toISOString(),
      ...(await this.getProducerRewards(userId)),
    };
  }

  async awardReferralForPaidOrder(orderId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        status: true,
        buyerId: true,
        buyerEmail: true,
        referralProducerId: true,
        items: { select: { producerId: true }, take: 1 },
      },
    });
    if (!order || order.status !== 'PAID' || !order.referralProducerId) return false;
    const producer = await this.prisma.user.findUnique({
      where: { id: order.referralProducerId },
      select: { id: true, role: true, isActive: true, email: true },
    });
    if (
      !producer ||
      producer.role !== UserRole.PRODUCER ||
      !producer.isActive ||
      order.buyerId === producer.id ||
      order.buyerEmail.toLowerCase() === producer.email.toLowerCase()
    )
      return false;
    const account = await this.ensureAccount(producer.id);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.rewardTransaction.create({
          data: {
            accountId: account.id,
            orderId: order.id,
            pointsDelta: REFERRAL_REWARD_POINTS,
            type: RewardTransactionType.REFERRAL_PURCHASE,
            description: `Compra referida: +${REFERRAL_REWARD_POINTS} puntos`,
          },
        });
        await tx.rewardAccount.update({
          where: { id: account.id },
          data: { pointsBalance: { increment: REFERRAL_REWARD_POINTS } },
        });
      });
      return true;
    } catch (error) {
      if (this.isUniqueViolation(error)) return false;
      throw error;
    }
  }

  async reverseReferralForRefundedOrder(orderId: string) {
    const referral = await this.prisma.rewardTransaction.findFirst({
      where: { orderId, type: RewardTransactionType.REFERRAL_PURCHASE },
      select: { id: true, accountId: true, pointsDelta: true },
    });
    if (!referral) return false;
    const existingReversal = await this.prisma.rewardTransaction.findFirst({
      where: { orderId, type: RewardTransactionType.ADMIN_ADJUSTMENT },
    });
    if (existingReversal) return false;
    await this.prisma.$transaction(async (tx) => {
      await tx.rewardTransaction.create({
        data: {
          accountId: referral.accountId,
          orderId,
          pointsDelta: -referral.pointsDelta,
          type: RewardTransactionType.ADMIN_ADJUSTMENT,
          description: 'Reversión de puntos por reembolso',
          metadata: { reversalOf: referral.id },
        },
      });
      const account = await tx.rewardAccount.findUnique({
        where: { id: referral.accountId },
        select: { pointsBalance: true },
      });
      await tx.rewardAccount.update({
        where: { id: referral.accountId },
        data: {
          pointsBalance: { decrement: Math.min(account?.pointsBalance ?? 0, referral.pointsDelta) },
        },
      });
    });
    return true;
  }

  private async assertProducer(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, isActive: true, referralCode: true, emailVerifiedAt: true },
    });
    if (!user || user.role !== UserRole.PRODUCER || !user.isActive)
      throw new ForbiddenException('Solo los productores activos pueden usar Recompensas.');
    if (user.referralCode) return user;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const referralCode = createReferralCode();
      try {
        await this.prisma.user.update({ where: { id: userId }, data: { referralCode } });
        return { ...user, referralCode };
      } catch (error) {
        if (!this.isUniqueViolation(error)) throw error;
      }
    }
    throw new NotFoundException('No pudimos generar tu código de invitación.');
  }

  private async ensureAccount(userId: string) {
    return this.prisma.rewardAccount.upsert({ where: { userId }, create: { userId }, update: {} });
  }

  private isUniqueViolation(error: unknown) {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
  }
}
