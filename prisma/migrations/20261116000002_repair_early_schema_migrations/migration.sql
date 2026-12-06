-- The first two migrations were timestamped before their prerequisites.
-- Apply their schema changes here, after users and BeatLicenseType exist.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "username" VARCHAR(80);
CREATE UNIQUE INDEX IF NOT EXISTS "users_username_key" ON "users"("username");

CREATE TABLE IF NOT EXISTS "license_presets" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(300),
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "license_presets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "license_preset_items" (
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

CREATE INDEX IF NOT EXISTS "license_presets_ownerId_isDefault_createdAt_idx"
    ON "license_presets"("ownerId", "isDefault", "createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "license_presets_ownerId_name_key"
    ON "license_presets"("ownerId", "name");
CREATE INDEX IF NOT EXISTS "license_preset_items_presetId_enabled_sortOrder_idx"
    ON "license_preset_items"("presetId", "enabled", "sortOrder");
CREATE UNIQUE INDEX IF NOT EXISTS "license_preset_items_presetId_type_key"
    ON "license_preset_items"("presetId", "type");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'license_presets_ownerId_fkey'
    ) THEN
        ALTER TABLE "license_presets"
            ADD CONSTRAINT "license_presets_ownerId_fkey"
            FOREIGN KEY ("ownerId") REFERENCES "users"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'license_preset_items_presetId_fkey'
    ) THEN
        ALTER TABLE "license_preset_items"
            ADD CONSTRAINT "license_preset_items_presetId_fkey"
            FOREIGN KEY ("presetId") REFERENCES "license_presets"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
