ALTER TABLE "producer_prospect_videos"
  ALTER COLUMN "sourceRow" DROP NOT NULL,
  ADD COLUMN "youtubeVideoId" VARCHAR(20),
  ADD COLUMN "publishedAt" TIMESTAMP(3),
  ADD COLUMN "beatType" VARCHAR(120);

-- Original imports contain search-result URLs, so their row identifiers stay intact.
CREATE UNIQUE INDEX "producer_prospect_videos_youtubeVideoId_key"
  ON "producer_prospect_videos"("youtubeVideoId");

CREATE TYPE "YoutubeProspectSearchStatus" AS ENUM ('RUNNING', 'COMPLETED', 'FAILED');
CREATE TABLE "youtube_prospect_searches" (
  "id" UUID NOT NULL,
  "beatType" VARCHAR(120) NOT NULL,
  "dateFrom" DATE NOT NULL,
  "dateTo" DATE NOT NULL,
  "maxResults" INTEGER NOT NULL,
  "status" "YoutubeProspectSearchStatus" NOT NULL DEFAULT 'RUNNING',
  "videosFound" INTEGER NOT NULL DEFAULT 0,
  "videosAdded" INTEGER NOT NULL DEFAULT 0,
  "producersAdded" INTEGER NOT NULL DEFAULT 0,
  "requestedById" UUID NOT NULL,
  "errorCode" VARCHAR(40),
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finishedAt" TIMESTAMP(3),
  CONSTRAINT "youtube_prospect_searches_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "youtube_prospect_searches_startedAt_idx" ON "youtube_prospect_searches"("startedAt");
-- One active search across all API instances; interrupted runs expire after ten minutes.
CREATE UNIQUE INDEX "youtube_prospect_searches_one_running_idx"
  ON "youtube_prospect_searches"("status") WHERE "status" = 'RUNNING';
