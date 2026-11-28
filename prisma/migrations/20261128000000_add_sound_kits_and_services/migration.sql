-- Sound kits, downloadable digital products and producer services.
CREATE TYPE "DigitalProductType" AS ENUM ('SOUND_KIT', 'SAMPLE_PACK', 'PRESET_PACK', 'MIDI_PACK', 'VOCAL_PACK');
CREATE TYPE "DigitalProductStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');
CREATE TYPE "DigitalProductFileRole" AS ENUM ('DOWNLOAD', 'BONUS', 'LICENSE');
CREATE TYPE "DigitalPurchaseStatus" AS ENUM ('PENDING', 'PAID', 'CANCELLED', 'REFUNDED');
CREATE TYPE "ServiceOfferingStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');
CREATE TYPE "ServiceCategory" AS ENUM ('CUSTOM_BEAT', 'MIXING', 'MASTERING', 'VOCAL_PRODUCTION', 'AUDIO_EDITING', 'RECORDING');
CREATE TYPE "ServiceOrderStatus" AS ENUM ('REQUESTED', 'ACCEPTED', 'IN_PROGRESS', 'REVISION', 'DELIVERED', 'COMPLETED', 'CANCELLED', 'REJECTED');

CREATE TABLE "digital_products" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "coverAssetId" UUID,
    "previewAudioAssetId" UUID,
    "title" VARCHAR(160) NOT NULL,
    "slug" VARCHAR(190) NOT NULL,
    "description" TEXT,
    "type" "DigitalProductType" NOT NULL DEFAULT 'SOUND_KIT',
    "tags" TEXT[] NOT NULL,
    "genre" VARCHAR(80),
    "bpm" INTEGER,
    "priceCents" INTEGER NOT NULL,
    "licenseName" VARCHAR(120) NOT NULL,
    "licenseTerms" TEXT,
    "clearanceNote" VARCHAR(500),
    "status" "DigitalProductStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "digital_products_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "digital_product_files" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "role" "DigitalProductFileRole" NOT NULL DEFAULT 'DOWNLOAD',
    "label" VARCHAR(160),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "digital_product_files_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "digital_product_purchases" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "buyerId" UUID,
    "buyerEmail" VARCHAR(320) NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'ARS',
    "priceCents" INTEGER NOT NULL,
    "status" "DigitalPurchaseStatus" NOT NULL DEFAULT 'PENDING',
    "providerPaymentId" VARCHAR(120),
    "accessTokenHash" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "digital_product_purchases_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "service_offerings" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "slug" VARCHAR(190) NOT NULL,
    "category" "ServiceCategory" NOT NULL,
    "description" TEXT NOT NULL,
    "priceCents" INTEGER NOT NULL,
    "minimumPriceCents" INTEGER,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'ARS',
    "deliveryDays" INTEGER NOT NULL,
    "revisionsIncluded" INTEGER NOT NULL DEFAULT 1,
    "packages" JSONB,
    "includes" TEXT[] NOT NULL,
    "status" "ServiceOfferingStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "service_offerings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "service_orders" (
    "id" UUID NOT NULL,
    "offeringId" UUID NOT NULL,
    "buyerId" UUID,
    "producerId" UUID NOT NULL,
    "buyerEmail" VARCHAR(320) NOT NULL,
    "brief" TEXT NOT NULL,
    "agreedPriceCents" INTEGER,
    "deliveryDays" INTEGER NOT NULL,
    "revisionsIncluded" INTEGER NOT NULL DEFAULT 1,
    "revisionCount" INTEGER NOT NULL DEFAULT 0,
    "status" "ServiceOrderStatus" NOT NULL DEFAULT 'REQUESTED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "service_orders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "service_order_files" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "label" VARCHAR(160),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "service_order_files_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "service_deliveries" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "assetId" UUID,
    "message" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "service_deliveries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "digital_products_slug_key" ON "digital_products"("slug");
CREATE UNIQUE INDEX "digital_product_files_productId_assetId_key" ON "digital_product_files"("productId", "assetId");
CREATE UNIQUE INDEX "digital_product_purchases_providerPaymentId_key" ON "digital_product_purchases"("providerPaymentId");
CREATE UNIQUE INDEX "digital_product_purchases_accessTokenHash_key" ON "digital_product_purchases"("accessTokenHash");
CREATE UNIQUE INDEX "service_offerings_slug_key" ON "service_offerings"("slug");
CREATE UNIQUE INDEX "service_order_files_orderId_assetId_key" ON "service_order_files"("orderId", "assetId");

CREATE INDEX "digital_products_ownerId_status_createdAt_idx" ON "digital_products"("ownerId", "status", "createdAt");
CREATE INDEX "digital_products_status_type_createdAt_idx" ON "digital_products"("status", "type", "createdAt");
CREATE INDEX "digital_product_files_productId_role_sortOrder_idx" ON "digital_product_files"("productId", "role", "sortOrder");
CREATE INDEX "digital_product_purchases_productId_status_createdAt_idx" ON "digital_product_purchases"("productId", "status", "createdAt");
CREATE INDEX "digital_product_purchases_buyerId_createdAt_idx" ON "digital_product_purchases"("buyerId", "createdAt");
CREATE INDEX "service_offerings_ownerId_status_createdAt_idx" ON "service_offerings"("ownerId", "status", "createdAt");
CREATE INDEX "service_offerings_status_category_createdAt_idx" ON "service_offerings"("status", "category", "createdAt");
CREATE INDEX "service_orders_buyerId_status_updatedAt_idx" ON "service_orders"("buyerId", "status", "updatedAt");
CREATE INDEX "service_orders_producerId_status_updatedAt_idx" ON "service_orders"("producerId", "status", "updatedAt");
CREATE INDEX "service_deliveries_orderId_createdAt_idx" ON "service_deliveries"("orderId", "createdAt");

ALTER TABLE "digital_products" ADD CONSTRAINT "digital_products_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "digital_products" ADD CONSTRAINT "digital_products_coverAssetId_fkey" FOREIGN KEY ("coverAssetId") REFERENCES "file_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "digital_products" ADD CONSTRAINT "digital_products_previewAudioAssetId_fkey" FOREIGN KEY ("previewAudioAssetId") REFERENCES "file_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "digital_product_files" ADD CONSTRAINT "digital_product_files_productId_fkey" FOREIGN KEY ("productId") REFERENCES "digital_products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "digital_product_files" ADD CONSTRAINT "digital_product_files_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "file_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "digital_product_purchases" ADD CONSTRAINT "digital_product_purchases_productId_fkey" FOREIGN KEY ("productId") REFERENCES "digital_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "digital_product_purchases" ADD CONSTRAINT "digital_product_purchases_buyerId_fkey" FOREIGN KEY ("buyerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "service_offerings" ADD CONSTRAINT "service_offerings_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "service_orders" ADD CONSTRAINT "service_orders_offeringId_fkey" FOREIGN KEY ("offeringId") REFERENCES "service_offerings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "service_orders" ADD CONSTRAINT "service_orders_buyerId_fkey" FOREIGN KEY ("buyerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "service_orders" ADD CONSTRAINT "service_orders_producerId_fkey" FOREIGN KEY ("producerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "service_order_files" ADD CONSTRAINT "service_order_files_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "service_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "service_order_files" ADD CONSTRAINT "service_order_files_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "file_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "service_deliveries" ADD CONSTRAINT "service_deliveries_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "service_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "service_deliveries" ADD CONSTRAINT "service_deliveries_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "file_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
