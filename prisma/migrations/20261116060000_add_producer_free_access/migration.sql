ALTER TABLE "producer_subscriptions"
ADD COLUMN "freeAccessEndsAt" TIMESTAMP(3);

CREATE INDEX "producer_subscriptions_freeAccessEndsAt_idx"
ON "producer_subscriptions"("freeAccessEndsAt");
