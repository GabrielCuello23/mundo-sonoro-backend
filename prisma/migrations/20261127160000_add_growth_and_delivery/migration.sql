ALTER TYPE "FileAssetKind" ADD VALUE IF NOT EXISTS 'STEMS';
ALTER TYPE "FileAssetKind" ADD VALUE IF NOT EXISTS 'MIDI';
ALTER TYPE "FileAssetKind" ADD VALUE IF NOT EXISTS 'DOCUMENT';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'BEAT_PLAYED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'FREE_DOWNLOAD';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'ORDER_PAID';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'PAYMENT_FAILED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'FILE_READY';

CREATE TYPE "BeatEventType" AS ENUM ('PLAY', 'PREVIEW_START', 'FAVORITE', 'SHARE', 'ADD_TO_CART', 'CHECKOUT_STARTED', 'PURCHASE', 'DOWNLOAD', 'FREE_DOWNLOAD');
CREATE TYPE "BeatFileRole" AS ENUM ('MASTER', 'STEMS', 'MIDI', 'LICENSE', 'OTHER');

ALTER TABLE "beat_licenses"
ADD COLUMN "terms" TEXT,
ADD COLUMN "requiresCredit" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "license_preset_items"
ADD COLUMN "terms" TEXT,
ADD COLUMN "requiresCredit" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "beat_files" (
    "id" UUID NOT NULL,
    "beatId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "role" "BeatFileRole" NOT NULL,
    "label" VARCHAR(120),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "beat_files_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "beat_files_beatId_assetId_key" ON "beat_files"("beatId", "assetId");
CREATE INDEX "beat_files_beatId_role_idx" ON "beat_files"("beatId", "role");

CREATE TABLE "beat_events" (
    "id" UUID NOT NULL,
    "beatId" UUID NOT NULL,
    "type" "BeatEventType" NOT NULL,
    "visitorId" VARCHAR(80),
    "sessionId" VARCHAR(80),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "beat_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "beat_events_beatId_type_createdAt_idx" ON "beat_events"("beatId", "type", "createdAt");
CREATE INDEX "beat_events_type_createdAt_idx" ON "beat_events"("type", "createdAt");

ALTER TABLE "beat_files"
ADD CONSTRAINT "beat_files_beatId_fkey"
FOREIGN KEY ("beatId") REFERENCES "beats"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "beat_files"
ADD CONSTRAINT "beat_files_assetId_fkey"
FOREIGN KEY ("assetId") REFERENCES "file_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "beat_events"
ADD CONSTRAINT "beat_events_beatId_fkey"
FOREIGN KEY ("beatId") REFERENCES "beats"("id") ON DELETE CASCADE ON UPDATE CASCADE;
