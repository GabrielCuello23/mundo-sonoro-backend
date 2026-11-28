-- Contract-grade sound kit licensing: multiple licenses, previews, collaborators,
-- release visibility, and immutable purchase contracts/snapshots.
CREATE TYPE "DigitalProductVisibility" AS ENUM ('PUBLIC', 'PRIVATE', 'UNLISTED');
CREATE TYPE "SoundKitLicenseKind" AS ENUM ('ROYALTY_FREE', 'FUTURE_PARTICIPATION');

ALTER TABLE "digital_products"
  ADD COLUMN "soundCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "visibility" "DigitalProductVisibility" NOT NULL DEFAULT 'PRIVATE',
  ADD COLUMN "scheduledAt" TIMESTAMP(3);

CREATE TABLE "digital_product_previews" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "label" VARCHAR(160),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "digital_product_previews_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "digital_product_licenses" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "kind" "SoundKitLicenseKind" NOT NULL DEFAULT 'ROYALTY_FREE',
    "name" VARCHAR(120) NOT NULL,
    "priceCents" INTEGER NOT NULL,
    "deliveryFormat" VARCHAR(120) NOT NULL DEFAULT 'ZIP / archivos digitales',
    "terms" TEXT,
    "royaltyFree" BOOLEAN NOT NULL DEFAULT true,
    "futureParticipation" BOOLEAN NOT NULL DEFAULT false,
    "profitShareBps" INTEGER NOT NULL DEFAULT 0,
    "publishingShareBps" INTEGER NOT NULL DEFAULT 0,
    "commercialUse" BOOLEAN NOT NULL DEFAULT true,
    "requiresCredit" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "digital_product_licenses_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "digital_product_collaborators" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "userId" UUID,
    "name" VARCHAR(120) NOT NULL,
    "email" VARCHAR(320),
    "role" VARCHAR(80),
    "profitShareBps" INTEGER NOT NULL DEFAULT 0,
    "publishingShareBps" INTEGER NOT NULL DEFAULT 0,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "digital_product_collaborators_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "digital_purchase_contracts" (
    "id" UUID NOT NULL,
    "purchaseId" UUID NOT NULL,
    "status" "PurchaseContractStatus" NOT NULL DEFAULT 'PENDING',
    "version" INTEGER NOT NULL DEFAULT 1,
    "content" TEXT NOT NULL,
    "contentHash" VARCHAR(64) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "digital_purchase_contracts_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "digital_product_purchases"
  ADD COLUMN "licenseId" UUID,
  ADD COLUMN "licenseNameSnapshot" VARCHAR(120),
  ADD COLUMN "licenseKindSnapshot" "SoundKitLicenseKind",
  ADD COLUMN "licenseTermsSnapshot" TEXT,
  ADD COLUMN "profitShareBps" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "publishingShareBps" INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX "digital_product_previews_productId_assetId_key" ON "digital_product_previews"("productId", "assetId");
CREATE INDEX "digital_product_previews_productId_sortOrder_idx" ON "digital_product_previews"("productId", "sortOrder");
CREATE INDEX "digital_product_licenses_productId_enabled_sortOrder_idx" ON "digital_product_licenses"("productId", "enabled", "sortOrder");
CREATE INDEX "digital_product_collaborators_productId_sortOrder_idx" ON "digital_product_collaborators"("productId", "sortOrder");
CREATE INDEX "digital_product_collaborators_userId_idx" ON "digital_product_collaborators"("userId");
CREATE UNIQUE INDEX "digital_purchase_contracts_purchaseId_key" ON "digital_purchase_contracts"("purchaseId");
CREATE INDEX "digital_purchase_contracts_status_createdAt_idx" ON "digital_purchase_contracts"("status", "createdAt");
CREATE INDEX "digital_products_status_visibility_scheduledAt_createdAt_idx" ON "digital_products"("status", "visibility", "scheduledAt", "createdAt");

ALTER TABLE "digital_product_previews" ADD CONSTRAINT "digital_product_previews_productId_fkey" FOREIGN KEY ("productId") REFERENCES "digital_products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "digital_product_previews" ADD CONSTRAINT "digital_product_previews_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "file_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "digital_product_licenses" ADD CONSTRAINT "digital_product_licenses_productId_fkey" FOREIGN KEY ("productId") REFERENCES "digital_products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "digital_product_collaborators" ADD CONSTRAINT "digital_product_collaborators_productId_fkey" FOREIGN KEY ("productId") REFERENCES "digital_products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "digital_product_collaborators" ADD CONSTRAINT "digital_product_collaborators_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "digital_purchase_contracts" ADD CONSTRAINT "digital_purchase_contracts_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "digital_product_purchases"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "digital_product_purchases" ADD CONSTRAINT "digital_product_purchases_licenseId_fkey" FOREIGN KEY ("licenseId") REFERENCES "digital_product_licenses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Preserve the behavior of existing products while giving them the new model.
UPDATE "digital_products" SET "visibility" = 'PUBLIC' WHERE "status" = 'PUBLISHED';

INSERT INTO "digital_product_licenses" (
  "id", "productId", "kind", "name", "priceCents", "deliveryFormat", "terms",
  "royaltyFree", "futureParticipation", "commercialUse", "requiresCredit", "updatedAt"
)
SELECT
  gen_random_uuid(), "id", 'ROYALTY_FREE', "licenseName", "priceCents", 'ZIP / archivos digitales', "licenseTerms",
  true, false, true, false, CURRENT_TIMESTAMP
FROM "digital_products";

INSERT INTO "digital_product_previews" ("id", "productId", "assetId", "label", "sortOrder")
SELECT gen_random_uuid(), "id", "previewAudioAssetId", 'Preview principal', 0
FROM "digital_products"
WHERE "previewAudioAssetId" IS NOT NULL;

UPDATE "digital_product_purchases" AS purchase
SET
  "licenseId" = license."id",
  "licenseNameSnapshot" = COALESCE(purchase."licenseNameSnapshot", license."name"),
  "licenseKindSnapshot" = COALESCE(purchase."licenseKindSnapshot", license."kind"),
  "licenseTermsSnapshot" = COALESCE(purchase."licenseTermsSnapshot", license."terms")
FROM "digital_product_licenses" AS license
WHERE purchase."productId" = license."productId" AND purchase."licenseId" IS NULL;
