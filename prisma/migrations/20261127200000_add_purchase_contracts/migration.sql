-- Snapshot the license terms at purchase time and expose an immutable contract per order item.
CREATE TYPE "PurchaseContractStatus" AS ENUM ('PENDING', 'ACTIVE', 'VOID');

ALTER TABLE "order_items"
  ADD COLUMN "deliveryFormat" VARCHAR(120) NOT NULL DEFAULT 'MP3',
  ADD COLUMN "maxStreams" INTEGER,
  ADD COLUMN "maxDownloads" INTEGER,
  ADD COLUMN "maxVideos" INTEGER,
  ADD COLUMN "commercialUse" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "exclusive" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "requiresCredit" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "licenseTermsSnapshot" TEXT;

CREATE TABLE "purchase_contracts" (
  "id" UUID NOT NULL,
  "orderItemId" UUID NOT NULL,
  "status" "PurchaseContractStatus" NOT NULL DEFAULT 'PENDING',
  "version" INTEGER NOT NULL DEFAULT 1,
  "content" TEXT NOT NULL,
  "contentHash" VARCHAR(64) NOT NULL,
  "acceptedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "purchase_contracts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "purchase_contracts_orderItemId_key" ON "purchase_contracts"("orderItemId");
CREATE INDEX "purchase_contracts_status_createdAt_idx" ON "purchase_contracts"("status", "createdAt");

ALTER TABLE "purchase_contracts"
  ADD CONSTRAINT "purchase_contracts_orderItemId_fkey"
  FOREIGN KEY ("orderItemId") REFERENCES "order_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
