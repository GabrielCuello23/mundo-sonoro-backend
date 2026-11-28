import { BadRequestException, Injectable } from '@nestjs/common';
import { ProducerSubscriptionStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';

export const PRODUCER_TRIAL_DAYS = 7;
export const PRODUCER_TRIAL_BEAT_LIMIT = 10;
export const PRODUCER_MONTHLY_PRICE_CENTS = 1_500_000;
export const PRODUCER_MONTHLY_CURRENCY = 'ARS';

@Injectable()
export class SubscriptionsService {
  constructor(private readonly prisma: PrismaService) {}

  async ensureForProducer(userId: string) {
    const startedAt = new Date();
    const endsAt = new Date(startedAt.getTime() + PRODUCER_TRIAL_DAYS * 24 * 60 * 60 * 1000);
    return this.prisma.producerSubscription.upsert({
      where: { userId },
      create: {
        userId,
        // The free plan is the safe default when no plan was selected.
        status: ProducerSubscriptionStatus.TRIAL,
        trialStartedAt: startedAt,
        trialEndsAt: endsAt,
        monthlyPriceCents: PRODUCER_MONTHLY_PRICE_CENTS,
        currency: PRODUCER_MONTHLY_CURRENCY,
      },
      update: {},
    });
  }

  async getStatus(userId: string) {
    const subscription = await this.ensureForProducer(userId);
    const beatCount = await this.prisma.beat.count({ where: { ownerId: userId } });
    const now = new Date();
    const status = this.effectiveStatus(
      subscription.status,
      subscription.trialEndsAt,
      subscription.freeAccessEndsAt,
      subscription.currentPeriodEndsAt,
      now,
    );
    if (status !== subscription.status) {
      await this.prisma.producerSubscription.update({
        where: { id: subscription.id },
        data: { status },
      });
    }
    const isTrial = status === ProducerSubscriptionStatus.TRIAL;
    const isActive = status === ProducerSubscriptionStatus.ACTIVE;
    const isFree = Boolean(subscription.freeAccessEndsAt && subscription.freeAccessEndsAt > now);
    const planActive = isTrial || isActive || isFree;
    return {
      status,
      plan: isFree || isTrial ? 'FREE' : 'MONTHLY',
      planActive,
      isTrial,
      isActive,
      isFree,
      canUpload: isActive || (isTrial && beatCount < PRODUCER_TRIAL_BEAT_LIMIT),
      beatCount,
      beatLimit: isActive ? null : PRODUCER_TRIAL_BEAT_LIMIT,
      trialEndsAt: subscription.trialEndsAt.toISOString(),
      freeAccessEndsAt: subscription.freeAccessEndsAt?.toISOString() ?? null,
      currentPeriodEndsAt: subscription.currentPeriodEndsAt?.toISOString() ?? null,
      monthlyPrice: subscription.monthlyPriceCents / 100,
      currency: subscription.currency,
    };
  }

  async assertCanCreateBeat(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });
    if (!user || user.role !== UserRole.PRODUCER) return;
    const status = await this.getStatus(userId);
    if (status.canUpload) return;
    if (status.isTrial) {
      throw new BadRequestException(
        `Alcanzaste el límite de ${PRODUCER_TRIAL_BEAT_LIMIT} beats del período de prueba. Activá el plan mensual para subir beats ilimitados.`,
      );
    }
    throw new BadRequestException(
      'Tu período de prueba terminó. Activá el plan mensual para seguir subiendo beats.',
    );
  }

  async activateMonthly(
    userId: string,
    providerPaymentId: string,
    providerStatus: string,
    raw: unknown,
  ) {
    const startedAt = new Date();
    const endsAt = new Date(startedAt);
    endsAt.setMonth(endsAt.getMonth() + 1);
    return this.prisma.producerSubscription.update({
      where: { userId },
      data: {
        status: ProducerSubscriptionStatus.ACTIVE,
        currentPeriodStartedAt: startedAt,
        currentPeriodEndsAt: endsAt,
        freeAccessEndsAt: null,
        providerPaymentId,
        providerOrderId: null,
        providerExternalReference: null,
        lastPaymentStatus: providerStatus,
        lastPaymentAt: startedAt,
        lastPaymentRaw: raw as object,
      },
    });
  }

  async recordPaymentStatus(
    userId: string,
    providerPaymentId: string,
    providerStatus: string,
    raw: unknown,
  ) {
    return this.prisma.producerSubscription.update({
      where: { userId },
      data: {
        providerPaymentId,
        lastPaymentStatus: providerStatus,
        lastPaymentAt: new Date(),
        lastPaymentRaw: raw as object,
      },
    });
  }

  async findByProviderPaymentId(providerPaymentId: string) {
    return this.prisma.producerSubscription.findUnique({ where: { providerPaymentId } });
  }

  async findByProviderExternalReference(providerExternalReference: string) {
    return this.prisma.producerSubscription.findUnique({
      where: { providerExternalReference },
    });
  }

  async recordOrder(
    userId: string,
    providerOrderId: string,
    providerExternalReference: string,
    raw: unknown,
  ) {
    return this.prisma.producerSubscription.update({
      where: { userId },
      data: {
        providerOrderId,
        providerExternalReference,
        lastPaymentStatus: 'preference_created',
        lastPaymentRaw: raw as object,
      },
    });
  }

  private effectiveStatus(
    status: ProducerSubscriptionStatus,
    trialEndsAt: Date,
    freeAccessEndsAt: Date | null,
    periodEndsAt: Date | null,
    now: Date,
  ) {
    if (freeAccessEndsAt && freeAccessEndsAt > now) return ProducerSubscriptionStatus.ACTIVE;
    if (status === ProducerSubscriptionStatus.ACTIVE && periodEndsAt && periodEndsAt <= now)
      return ProducerSubscriptionStatus.EXPIRED;
    if (status === ProducerSubscriptionStatus.ACTIVE && !periodEndsAt && freeAccessEndsAt) {
      return ProducerSubscriptionStatus.EXPIRED;
    }
    if (status === ProducerSubscriptionStatus.TRIAL && trialEndsAt <= now)
      return ProducerSubscriptionStatus.EXPIRED;
    return status;
  }
}
