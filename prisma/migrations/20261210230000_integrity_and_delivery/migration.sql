-- AlterTable
ALTER TABLE "beats" ADD COLUMN     "exclusiveReservedOrderId" UUID;

-- AlterTable
ALTER TABLE "digital_product_purchases" ADD COLUMN     "externalReference" VARCHAR(120);

-- AlterTable
ALTER TABLE "service_orders" ADD COLUMN     "externalReference" VARCHAR(120);

-- CreateTable
CREATE TABLE "digital_purchase_files" (
    "id" UUID NOT NULL,
    "purchaseId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "label" TEXT,
    "originalName" VARCHAR(255) NOT NULL,

    CONSTRAINT "digital_purchase_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "storage_deletion_jobs" (
    "objectKey" VARCHAR(512) NOT NULL,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "storage_deletion_jobs_pkey" PRIMARY KEY ("objectKey")
);

-- CreateIndex
CREATE INDEX "digital_purchase_files_assetId_idx" ON "digital_purchase_files"("assetId");

-- CreateIndex
CREATE UNIQUE INDEX "digital_purchase_files_purchaseId_assetId_key" ON "digital_purchase_files"("purchaseId", "assetId");

-- CreateIndex
CREATE INDEX "storage_deletion_jobs_availableAt_idx" ON "storage_deletion_jobs"("availableAt");

-- CreateIndex
CREATE INDEX "beats_exclusiveReservedOrderId_idx" ON "beats"("exclusiveReservedOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "digital_product_purchases_externalReference_key" ON "digital_product_purchases"("externalReference");

-- CreateIndex
CREATE UNIQUE INDEX "service_orders_externalReference_key" ON "service_orders"("externalReference");

-- AddForeignKey
ALTER TABLE "beats" ADD CONSTRAINT "beats_exclusiveReservedOrderId_fkey" FOREIGN KEY ("exclusiveReservedOrderId") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "digital_purchase_files" ADD CONSTRAINT "digital_purchase_files_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "digital_product_purchases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "digital_purchase_files" ADD CONSTRAINT "digital_purchase_files_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "file_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Retain the currently available deliverables for historical kit purchases.
-- Existing historical versions cannot be reconstructed if they were already replaced.
INSERT INTO "digital_purchase_files" ("id", "purchaseId", "assetId", "label", "originalName")
SELECT md5(p.id::text || ':' || f."assetId"::text)::uuid, p.id, f."assetId", f.label, a."originalName"
FROM "digital_product_purchases" p JOIN "digital_product_files" f ON f."productId" = p."productId"
JOIN "file_assets" a ON a.id = f."assetId" WHERE f.role = 'DOWNLOAD'
ON CONFLICT ("purchaseId", "assetId") DO NOTHING;

-- Make already sold exclusives idempotently identifiable without reopening their licenses.
UPDATE "beats" b SET "exclusiveReservedOrderId" = (
  SELECT i."orderId" FROM "order_items" i JOIN "orders" o ON o.id = i."orderId"
  WHERE i."beatId" = b.id AND i.exclusive = true AND o.status = 'PAID'
  ORDER BY o."createdAt", o.id LIMIT 1
) WHERE b."exclusiveSoldAt" IS NOT NULL;

ALTER TABLE "offers" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0;
