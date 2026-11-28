CREATE TYPE "ProducerSubscriptionStatus" AS ENUM ('TRIAL', 'ACTIVE', 'EXPIRED', 'PAST_DUE', 'CANCELLED');

CREATE TABLE "producer_subscriptions" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "status" "ProducerSubscriptionStatus" NOT NULL DEFAULT 'TRIAL',
    "trialStartedAt" TIMESTAMP(3) NOT NULL,
    "trialEndsAt" TIMESTAMP(3) NOT NULL,
    "currentPeriodStartedAt" TIMESTAMP(3),
    "currentPeriodEndsAt" TIMESTAMP(3),
    "monthlyPriceCents" INTEGER NOT NULL DEFAULT 370,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'USD',
    "providerPaymentId" VARCHAR(120),
    "lastPaymentStatus" VARCHAR(40),
    "lastPaymentAt" TIMESTAMP(3),
    "lastPaymentRaw" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "producer_subscriptions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "producer_subscriptions_userId_key" ON "producer_subscriptions"("userId");
CREATE UNIQUE INDEX "producer_subscriptions_providerPaymentId_key" ON "producer_subscriptions"("providerPaymentId");
CREATE INDEX "producer_subscriptions_status_trialEndsAt_idx" ON "producer_subscriptions"("status", "trialEndsAt");
CREATE INDEX "producer_subscriptions_currentPeriodEndsAt_idx" ON "producer_subscriptions"("currentPeriodEndsAt");

ALTER TABLE "producer_subscriptions" ADD CONSTRAINT "producer_subscriptions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "producer_subscriptions" ("id", "userId", "status", "trialStartedAt", "trialEndsAt", "monthlyPriceCents", "currency", "createdAt", "updatedAt")
SELECT gen_random_uuid(), "id", 'TRIAL', "createdAt", "createdAt" + INTERVAL '7 days', 370, 'USD', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "users"
WHERE "role" = 'PRODUCER';
