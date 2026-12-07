CREATE TYPE "ProducerProspectStatus" AS ENUM (
  'PENDING_REVIEW',
  'REVIEWING',
  'NO_CONTACT_DATA',
  'IN_NEGOTIATION',
  'REJECTED',
  'NO_RESPONSE'
);

CREATE TABLE "producer_prospects" (
  "id" UUID NOT NULL,
  "sourceKey" VARCHAR(180) NOT NULL,
  "name" VARCHAR(180),
  "youtubeChannelUrl" VARCHAR(500),
  "youtubeHandle" VARCHAR(120),
  "latestVideoTitle" VARCHAR(300),
  "latestVideoSourceUrl" VARCHAR(1000),
  "emails" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "phoneNumbers" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "socialLinks" JSONB,
  "websiteUrl" VARCHAR(500),
  "notes" VARCHAR(4000),
  "status" "ProducerProspectStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
  "statusChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "producer_prospects_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "producer_prospect_videos" (
  "id" UUID NOT NULL,
  "prospectId" UUID NOT NULL,
  "title" VARCHAR(300) NOT NULL,
  "sourceUrl" VARCHAR(1000) NOT NULL,
  "publishedAgeLabel" VARCHAR(80),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "producer_prospect_videos_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "producer_prospects_sourceKey_key" ON "producer_prospects"("sourceKey");
CREATE INDEX "producer_prospects_status_statusChangedAt_idx" ON "producer_prospects"("status", "statusChangedAt");
CREATE INDEX "producer_prospects_name_idx" ON "producer_prospects"("name");
CREATE UNIQUE INDEX "producer_prospect_videos_sourceUrl_key" ON "producer_prospect_videos"("sourceUrl");
CREATE INDEX "producer_prospect_videos_prospectId_createdAt_idx" ON "producer_prospect_videos"("prospectId", "createdAt");

ALTER TABLE "producer_prospect_videos"
  ADD CONSTRAINT "producer_prospect_videos_prospectId_fkey"
  FOREIGN KEY ("prospectId") REFERENCES "producer_prospects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
