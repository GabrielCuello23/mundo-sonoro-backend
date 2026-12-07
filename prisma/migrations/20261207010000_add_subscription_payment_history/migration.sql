CREATE TYPE "ProducerSubscriptionPaymentKind" AS ENUM ('TRIAL_CONVERSION', 'RENEWAL', 'PAYMENT');

CREATE TABLE "producer_subscription_payments" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "providerPaymentId" VARCHAR(120) NOT NULL,
    "plan" "ProducerPlan" NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'ARS',
    "kind" "ProducerSubscriptionPaymentKind" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "producer_subscription_payments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "producer_subscription_payments_providerPaymentId_key"
ON "producer_subscription_payments"("providerPaymentId");

CREATE INDEX "producer_subscription_payments_createdAt_kind_idx"
ON "producer_subscription_payments"("createdAt", "kind");

CREATE INDEX "producer_subscription_payments_userId_createdAt_idx"
ON "producer_subscription_payments"("userId", "createdAt");

ALTER TABLE "producer_subscription_payments"
ADD CONSTRAINT "producer_subscription_payments_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Keep the latest known successful payment as a baseline; older cycles are not retained today.
INSERT INTO "producer_subscription_payments" (
    "id", "userId", "providerPaymentId", "plan", "amountCents", "currency", "kind", "createdAt"
)
SELECT
    gen_random_uuid(),
    "userId",
    "providerPaymentId",
    "plan",
    "monthlyPriceCents",
    "currency",
    'PAYMENT'::"ProducerSubscriptionPaymentKind",
    "lastPaymentAt"
FROM "producer_subscriptions"
WHERE "providerPaymentId" IS NOT NULL
  AND "lastPaymentAt" IS NOT NULL
  AND LOWER(COALESCE("lastPaymentStatus", '')) IN ('approved', 'paid', 'accredited')
ON CONFLICT ("providerPaymentId") DO NOTHING;
