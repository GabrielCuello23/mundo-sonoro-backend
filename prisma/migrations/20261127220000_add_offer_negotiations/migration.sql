CREATE TYPE "OfferStatus" AS ENUM ('PENDING', 'COUNTERED', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED');

ALTER TYPE "NotificationType" ADD VALUE 'OFFER_RECEIVED';
ALTER TYPE "NotificationType" ADD VALUE 'OFFER_COUNTERED';
ALTER TYPE "NotificationType" ADD VALUE 'OFFER_ACCEPTED';
ALTER TYPE "NotificationType" ADD VALUE 'OFFER_REJECTED';
ALTER TYPE "NotificationType" ADD VALUE 'OFFER_MESSAGE';

CREATE TABLE "offers" (
    "id" UUID NOT NULL,
    "buyerId" UUID NOT NULL,
    "producerId" UUID NOT NULL,
    "beatId" UUID NOT NULL,
    "licenseId" UUID NOT NULL,
    "status" "OfferStatus" NOT NULL DEFAULT 'PENDING',
    "amountCents" INTEGER NOT NULL,
    "message" VARCHAR(1000),
    "expiresAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "offers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "offer_messages" (
    "id" UUID NOT NULL,
    "offerId" UUID NOT NULL,
    "senderId" UUID NOT NULL,
    "message" VARCHAR(1000) NOT NULL,
    "proposedAmountCents" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "offer_messages_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "orders" ADD COLUMN "offerId" UUID;
CREATE UNIQUE INDEX "orders_offerId_key" ON "orders"("offerId");

CREATE INDEX "offers_buyerId_status_updatedAt_idx" ON "offers"("buyerId", "status", "updatedAt");
CREATE INDEX "offers_producerId_status_updatedAt_idx" ON "offers"("producerId", "status", "updatedAt");
CREATE INDEX "offers_beatId_status_createdAt_idx" ON "offers"("beatId", "status", "createdAt");
CREATE INDEX "offer_messages_offerId_createdAt_idx" ON "offer_messages"("offerId", "createdAt");
CREATE INDEX "offer_messages_senderId_createdAt_idx" ON "offer_messages"("senderId", "createdAt");

ALTER TABLE "offers" ADD CONSTRAINT "offers_buyerId_fkey" FOREIGN KEY ("buyerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "offers" ADD CONSTRAINT "offers_producerId_fkey" FOREIGN KEY ("producerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "offers" ADD CONSTRAINT "offers_beatId_fkey" FOREIGN KEY ("beatId") REFERENCES "beats"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "offers" ADD CONSTRAINT "offers_licenseId_fkey" FOREIGN KEY ("licenseId") REFERENCES "beat_licenses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "offer_messages" ADD CONSTRAINT "offer_messages_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "offers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "offer_messages" ADD CONSTRAINT "offer_messages_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "orders" ADD CONSTRAINT "orders_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "offers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
