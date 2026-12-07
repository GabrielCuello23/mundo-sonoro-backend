CREATE TABLE "order_item_files" (
    "id" UUID NOT NULL,
    "orderItemId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "role" "BeatFileRole" NOT NULL,
    "label" VARCHAR(120),
    "originalName" VARCHAR(255) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "order_item_files_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "order_item_files_orderItemId_assetId_key"
  ON "order_item_files"("orderItemId", "assetId");
CREATE INDEX "order_item_files_assetId_idx" ON "order_item_files"("assetId");
CREATE INDEX "order_item_files_orderItemId_role_idx" ON "order_item_files"("orderItemId", "role");

ALTER TABLE "order_item_files" ADD CONSTRAINT "order_item_files_orderItemId_fkey"
  FOREIGN KEY ("orderItemId") REFERENCES "order_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order_item_files" ADD CONSTRAINT "order_item_files_assetId_fkey"
  FOREIGN KEY ("assetId") REFERENCES "file_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Preserve the files currently attached to existing paid orders before catalog files can change again.
INSERT INTO "order_item_files" ("id", "orderItemId", "assetId", "role", "label", "originalName")
SELECT gen_random_uuid(), oi."id", bf."assetId", bf."role", bf."label", asset."originalName"
FROM "order_items" oi
JOIN "beat_files" bf ON bf."beatId" = oi."beatId"
JOIN "file_assets" asset ON asset."id" = bf."assetId"
JOIN "orders" o ON o."id" = oi."orderId" AND o."status" = 'PAID'
WHERE bf."role" <> 'STEMS' OR oi."includesStems";

INSERT INTO "order_item_files" ("id", "orderItemId", "assetId", "role", "label", "originalName")
SELECT gen_random_uuid(), oi."id", beat."audioAssetId", 'MASTER', 'Master', asset."originalName"
FROM "order_items" oi
JOIN "orders" o ON o."id" = oi."orderId" AND o."status" = 'PAID'
JOIN "beats" beat ON beat."id" = oi."beatId"
JOIN "file_assets" asset ON asset."id" = beat."audioAssetId"
WHERE NOT EXISTS (
  SELECT 1 FROM "beat_files" bf
  WHERE bf."beatId" = oi."beatId"
    AND (bf."role" = 'MASTER' OR bf."assetId" = beat."audioAssetId")
);
