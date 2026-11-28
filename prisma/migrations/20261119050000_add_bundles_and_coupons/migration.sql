-- Producer packages and producer-scoped coupon codes.
CREATE TYPE "DiscountType" AS ENUM ('PERCENTAGE', 'FIXED');

ALTER TABLE "orders"
  ADD COLUMN "subtotalCents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "discountCents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "couponId" UUID,
  ADD COLUMN "bundleId" UUID;

CREATE TABLE "producer_bundles" (
  "id" UUID NOT NULL,
  "ownerId" UUID NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "description" VARCHAR(500),
  "licenseType" "BeatLicenseType" NOT NULL,
  "priceCents" INTEGER NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "startsAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "producer_bundles_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "producer_bundle_items" (
  "id" UUID NOT NULL,
  "bundleId" UUID NOT NULL,
  "beatId" UUID NOT NULL,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "producer_bundle_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "coupons" (
  "id" UUID NOT NULL,
  "ownerId" UUID NOT NULL,
  "code" VARCHAR(40) NOT NULL,
  "description" VARCHAR(240),
  "discountType" "DiscountType" NOT NULL,
  "discountValue" INTEGER NOT NULL,
  "minimumAmountCents" INTEGER NOT NULL DEFAULT 0,
  "maxRedemptions" INTEGER,
  "usedCount" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "startsAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "coupons_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "coupon_beats" (
  "id" UUID NOT NULL,
  "couponId" UUID NOT NULL,
  "beatId" UUID NOT NULL,
  CONSTRAINT "coupon_beats_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "producer_bundle_items_bundleId_beatId_key" ON "producer_bundle_items"("bundleId", "beatId");
CREATE INDEX "producer_bundles_ownerId_active_createdAt_idx" ON "producer_bundles"("ownerId", "active", "createdAt");
CREATE INDEX "producer_bundle_items_beatId_idx" ON "producer_bundle_items"("beatId");
CREATE UNIQUE INDEX "coupons_ownerId_code_key" ON "coupons"("ownerId", "code");
CREATE INDEX "coupons_ownerId_active_expiresAt_idx" ON "coupons"("ownerId", "active", "expiresAt");
CREATE UNIQUE INDEX "coupon_beats_couponId_beatId_key" ON "coupon_beats"("couponId", "beatId");
CREATE INDEX "coupon_beats_beatId_idx" ON "coupon_beats"("beatId");
CREATE INDEX "orders_couponId_idx" ON "orders"("couponId");
CREATE INDEX "orders_bundleId_idx" ON "orders"("bundleId");

ALTER TABLE "producer_bundles" ADD CONSTRAINT "producer_bundles_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "producer_bundle_items" ADD CONSTRAINT "producer_bundle_items_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "producer_bundles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "producer_bundle_items" ADD CONSTRAINT "producer_bundle_items_beatId_fkey" FOREIGN KEY ("beatId") REFERENCES "beats"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "coupon_beats" ADD CONSTRAINT "coupon_beats_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "coupons"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "coupon_beats" ADD CONSTRAINT "coupon_beats_beatId_fkey" FOREIGN KEY ("beatId") REFERENCES "beats"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "orders" ADD CONSTRAINT "orders_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "coupons"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "orders" ADD CONSTRAINT "orders_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "producer_bundles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
