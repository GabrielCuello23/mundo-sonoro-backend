ALTER TABLE "producer_prospects"
  ADD COLUMN "latestBeatVideoId" VARCHAR(20),
  ADD COLUMN "latestBeatPublishedAt" TIMESTAMP(3),
  ADD COLUMN "lastBeatCheckedAt" TIMESTAMP(3);
