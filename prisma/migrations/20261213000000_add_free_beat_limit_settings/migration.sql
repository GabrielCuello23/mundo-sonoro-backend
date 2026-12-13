CREATE TABLE "producer_subscription_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "freeAccessBeatLimit" INTEGER NOT NULL DEFAULT 20,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "producer_subscription_settings_pkey" PRIMARY KEY ("id")
);

INSERT INTO "producer_subscription_settings" ("id", "freeAccessBeatLimit", "createdAt", "updatedAt")
VALUES (1, 20, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

ALTER TABLE "producer_subscription_tickets"
ADD COLUMN "beatLimit" INTEGER NOT NULL DEFAULT 20;

ALTER TABLE "producer_subscriptions"
ADD COLUMN "freeAccessBeatLimit" INTEGER;
