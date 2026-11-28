CREATE TABLE "license_presets" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(300),
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "license_presets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "license_preset_items" (
    "id" UUID NOT NULL,
    "presetId" UUID NOT NULL,
    "type" "BeatLicenseType" NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "priceCents" INTEGER NOT NULL,
    "deliveryFormat" VARCHAR(120) NOT NULL,
    "maxStreams" INTEGER,
    "maxDownloads" INTEGER,
    "maxVideos" INTEGER,
    "commercialUse" BOOLEAN NOT NULL DEFAULT true,
    "exclusive" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "license_preset_items_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "license_presets_ownerId_isDefault_createdAt_idx" ON "license_presets"("ownerId", "isDefault", "createdAt");
CREATE UNIQUE INDEX "license_presets_ownerId_name_key" ON "license_presets"("ownerId", "name");
CREATE INDEX "license_preset_items_presetId_enabled_sortOrder_idx" ON "license_preset_items"("presetId", "enabled", "sortOrder");
CREATE UNIQUE INDEX "license_preset_items_presetId_type_key" ON "license_preset_items"("presetId", "type");
ALTER TABLE "license_presets" ADD CONSTRAINT "license_presets_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "license_preset_items" ADD CONSTRAINT "license_preset_items_presetId_fkey" FOREIGN KEY ("presetId") REFERENCES "license_presets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
