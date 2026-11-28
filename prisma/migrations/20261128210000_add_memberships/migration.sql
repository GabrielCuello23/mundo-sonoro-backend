-- CreateEnum
CREATE TYPE "MembershipSubscriptionStatus" AS ENUM ('ACTIVE', 'CANCELLED', 'PAST_DUE');

-- CreateEnum
CREATE TYPE "MembershipContentType" AS ENUM ('AUDIO', 'VIDEO', 'DOWNLOAD', 'POST');

-- CreateTable
CREATE TABLE "membership_plans" (
    "id" UUID NOT NULL,
    "producerId" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" TEXT,
    "priceCents" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'ARS',
    "monthlyDownloads" INTEGER NOT NULL DEFAULT 0,
    "benefits" TEXT[] NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "providerPlanId" VARCHAR(160),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "membership_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "membership_contents" (
    "id" UUID NOT NULL,
    "producerId" UUID NOT NULL,
    "planId" UUID,
    "title" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "type" "MembershipContentType" NOT NULL DEFAULT 'POST',
    "externalUrl" VARCHAR(1000),
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "membership_contents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "membership_subscriptions" (
    "id" UUID NOT NULL,
    "planId" UUID NOT NULL,
    "subscriberId" UUID NOT NULL,
    "status" "MembershipSubscriptionStatus" NOT NULL DEFAULT 'ACTIVE',
    "currentPeriodStartedAt" TIMESTAMP(3) NOT NULL,
    "currentPeriodEndsAt" TIMESTAMP(3) NOT NULL,
    "monthlyDownloadsUsed" INTEGER NOT NULL DEFAULT 0,
    "providerSubscriptionId" VARCHAR(160),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "membership_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "membership_plans_producerId_active_sortOrder_idx" ON "membership_plans"("producerId", "active", "sortOrder");
CREATE INDEX "membership_contents_producerId_publishedAt_idx" ON "membership_contents"("producerId", "publishedAt");
CREATE INDEX "membership_contents_planId_publishedAt_idx" ON "membership_contents"("planId", "publishedAt");
CREATE UNIQUE INDEX "membership_subscriptions_providerSubscriptionId_key" ON "membership_subscriptions"("providerSubscriptionId");
CREATE INDEX "membership_subscriptions_subscriberId_status_currentPeriodEndsAt_idx" ON "membership_subscriptions"("subscriberId", "status", "currentPeriodEndsAt");
CREATE INDEX "membership_subscriptions_planId_status_idx" ON "membership_subscriptions"("planId", "status");

-- AddForeignKey
ALTER TABLE "membership_plans" ADD CONSTRAINT "membership_plans_producerId_fkey" FOREIGN KEY ("producerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "membership_contents" ADD CONSTRAINT "membership_contents_producerId_fkey" FOREIGN KEY ("producerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "membership_contents" ADD CONSTRAINT "membership_contents_planId_fkey" FOREIGN KEY ("planId") REFERENCES "membership_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "membership_subscriptions" ADD CONSTRAINT "membership_subscriptions_planId_fkey" FOREIGN KEY ("planId") REFERENCES "membership_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "membership_subscriptions" ADD CONSTRAINT "membership_subscriptions_subscriberId_fkey" FOREIGN KEY ("subscriberId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
