-- CreateEnum
CREATE TYPE "FileAssetKind" AS ENUM ('AUDIO', 'IMAGE');

-- CreateEnum
CREATE TYPE "BeatStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "BeatLicenseType" AS ENUM ('BASIC', 'PREMIUM', 'UNLIMITED', 'EXCLUSIVE');

-- AlterTable
ALTER TABLE "file_assets" ADD COLUMN     "kind" "FileAssetKind" NOT NULL DEFAULT 'AUDIO';

-- CreateTable
CREATE TABLE "beats" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "audioAssetId" UUID NOT NULL,
    "coverAssetId" UUID,
    "title" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "tags" TEXT[],
    "genre" VARCHAR(80),
    "mood" VARCHAR(80),
    "bpm" INTEGER,
    "musicalKey" VARCHAR(20),
    "status" "BeatStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "beats_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "beat_licenses" (
    "id" UUID NOT NULL,
    "beatId" UUID NOT NULL,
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

    CONSTRAINT "beat_licenses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "beats_audioAssetId_key" ON "beats"("audioAssetId");

-- CreateIndex
CREATE UNIQUE INDEX "beats_coverAssetId_key" ON "beats"("coverAssetId");

-- CreateIndex
CREATE INDEX "beats_ownerId_status_createdAt_idx" ON "beats"("ownerId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "beat_licenses_beatId_enabled_sortOrder_idx" ON "beat_licenses"("beatId", "enabled", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "beat_licenses_beatId_type_key" ON "beat_licenses"("beatId", "type");

-- CreateIndex
CREATE INDEX "file_assets_ownerId_kind_createdAt_idx" ON "file_assets"("ownerId", "kind", "createdAt");

-- AddForeignKey
ALTER TABLE "beats" ADD CONSTRAINT "beats_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "beats" ADD CONSTRAINT "beats_audioAssetId_fkey" FOREIGN KEY ("audioAssetId") REFERENCES "file_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "beats" ADD CONSTRAINT "beats_coverAssetId_fkey" FOREIGN KEY ("coverAssetId") REFERENCES "file_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "beat_licenses" ADD CONSTRAINT "beat_licenses_beatId_fkey" FOREIGN KEY ("beatId") REFERENCES "beats"("id") ON DELETE CASCADE ON UPDATE CASCADE;
