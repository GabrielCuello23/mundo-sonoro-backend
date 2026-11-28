ALTER TABLE "producer_subscriptions"
RENAME COLUMN "providerPreferenceId" TO "providerOrderId";

ALTER INDEX "producer_subscriptions_providerPreferenceId_key"
RENAME TO "producer_subscriptions_providerOrderId_key";
