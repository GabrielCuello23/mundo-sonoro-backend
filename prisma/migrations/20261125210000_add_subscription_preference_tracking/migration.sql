ALTER TABLE "producer_subscriptions"
ADD COLUMN "providerPreferenceId" VARCHAR(120),
ADD COLUMN "providerExternalReference" VARCHAR(180);

CREATE UNIQUE INDEX "producer_subscriptions_providerPreferenceId_key"
ON "producer_subscriptions"("providerPreferenceId");

CREATE UNIQUE INDEX "producer_subscriptions_providerExternalReference_key"
ON "producer_subscriptions"("providerExternalReference");
