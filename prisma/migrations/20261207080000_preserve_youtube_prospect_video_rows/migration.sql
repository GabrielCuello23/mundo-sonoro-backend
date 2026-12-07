DROP INDEX "producer_prospect_videos_sourceUrl_key";

ALTER TABLE "producer_prospect_videos"
  ADD COLUMN "sourceRow" INTEGER;

WITH numbered AS (
  SELECT "id", ROW_NUMBER() OVER (ORDER BY "createdAt", "id")::INTEGER AS row_number
  FROM "producer_prospect_videos"
)
UPDATE "producer_prospect_videos" AS videos
SET "sourceRow" = numbered.row_number
FROM numbered
WHERE videos."id" = numbered."id";

ALTER TABLE "producer_prospect_videos"
  ALTER COLUMN "sourceRow" SET NOT NULL;

CREATE UNIQUE INDEX "producer_prospect_videos_sourceRow_key" ON "producer_prospect_videos"("sourceRow");
CREATE INDEX "producer_prospect_videos_sourceUrl_idx" ON "producer_prospect_videos"("sourceUrl");
