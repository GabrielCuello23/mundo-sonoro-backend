ALTER TABLE "file_assets" ADD COLUMN "previewObjectKey" VARCHAR(512), ADD COLUMN "previewSizeBytes" INTEGER, ADD COLUMN "previewDurationSeconds" DOUBLE PRECISION;
CREATE UNIQUE INDEX "file_assets_previewObjectKey_key" ON "file_assets"("previewObjectKey");
ALTER TABLE "users" ADD COLUMN "onboardingSharedAt" TIMESTAMP(3);
