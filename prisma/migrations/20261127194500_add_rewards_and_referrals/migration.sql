ALTER TABLE "users" ADD COLUMN "referralCode" VARCHAR(32);
CREATE UNIQUE INDEX "users_referralCode_key" ON "users"("referralCode");

ALTER TABLE "orders" ADD COLUMN "referralCode" VARCHAR(32);
ALTER TABLE "orders" ADD COLUMN "referralProducerId" UUID;

CREATE TYPE "RewardTransactionType" AS ENUM ('REFERRAL_PURCHASE', 'DAILY_SPIN', 'MONTH_REDEEMED', 'ADMIN_ADJUSTMENT');

CREATE TABLE "reward_accounts" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "pointsBalance" INTEGER NOT NULL DEFAULT 0,
    "lastSpinAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "reward_accounts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "reward_accounts_userId_key" ON "reward_accounts"("userId");
CREATE INDEX "reward_accounts_pointsBalance_idx" ON "reward_accounts"("pointsBalance");

CREATE TABLE "reward_transactions" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "pointsDelta" INTEGER NOT NULL,
    "type" "RewardTransactionType" NOT NULL,
    "description" VARCHAR(240) NOT NULL,
    "orderId" UUID,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "reward_transactions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "reward_transactions_orderId_key" ON "reward_transactions"("orderId");
CREATE INDEX "reward_transactions_accountId_createdAt_idx" ON "reward_transactions"("accountId", "createdAt");
CREATE INDEX "reward_transactions_type_createdAt_idx" ON "reward_transactions"("type", "createdAt");

CREATE INDEX "orders_referralProducerId_createdAt_idx" ON "orders"("referralProducerId", "createdAt");

ALTER TABLE "reward_accounts" ADD CONSTRAINT "reward_accounts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "reward_transactions" ADD CONSTRAINT "reward_transactions_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "reward_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "reward_transactions" ADD CONSTRAINT "reward_transactions_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "orders" ADD CONSTRAINT "orders_referralProducerId_fkey" FOREIGN KEY ("referralProducerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
