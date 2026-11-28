-- Versioned, product-specific license terms and exclusivity state.
ALTER TYPE "BeatLicenseType" ADD VALUE 'CUSTOM';

ALTER TABLE "beats"
ADD COLUMN "exclusiveSoldAt" TIMESTAMP(3);

ALTER TABLE "beat_licenses"
ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "includesStems" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "contractVersion" VARCHAR(24) NOT NULL DEFAULT '1.0';

ALTER TABLE "license_presets"
ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "contractVersion" VARCHAR(24) NOT NULL DEFAULT '1.0';

ALTER TABLE "license_preset_items"
ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "includesStems" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "contractVersion" VARCHAR(24) NOT NULL DEFAULT '1.0';

ALTER TABLE "order_items"
ADD COLUMN "licenseVersion" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "includesStems" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "contractVersionSnapshot" VARCHAR(24) NOT NULL DEFAULT '1.0';

ALTER TABLE "purchase_contracts"
ADD COLUMN "licenseVersion" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "contractVersion" VARCHAR(24) NOT NULL DEFAULT '1.0';

ALTER TABLE "digital_product_licenses"
ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "contractVersion" VARCHAR(24) NOT NULL DEFAULT '1.0';

ALTER TABLE "digital_product_purchases"
ADD COLUMN "licenseVersionSnapshot" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "contractVersionSnapshot" VARCHAR(24) NOT NULL DEFAULT '1.0';

ALTER TABLE "digital_purchase_contracts"
ADD COLUMN "licenseVersion" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "contractVersion" VARCHAR(24) NOT NULL DEFAULT '1.0';

ALTER TABLE "service_offerings"
ADD COLUMN "licenseName" VARCHAR(120) NOT NULL DEFAULT 'Licencia de servicio',
ADD COLUMN "licenseTerms" TEXT,
ADD COLUMN "licenseVersion" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "contractVersion" VARCHAR(24) NOT NULL DEFAULT '1.0';

ALTER TABLE "service_orders"
ADD COLUMN "licenseNameSnapshot" VARCHAR(120) NOT NULL DEFAULT 'Licencia de servicio',
ADD COLUMN "licenseTermsSnapshot" TEXT,
ADD COLUMN "licenseVersionSnapshot" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "contractVersionSnapshot" VARCHAR(24) NOT NULL DEFAULT '1.0';
