ALTER TABLE "beats"
ADD COLUMN "freeDownloadEnabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "beat_likes" (
    "id" UUID NOT NULL,
    "beatId" UUID NOT NULL,
    "visitorId" VARCHAR(80) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "beat_likes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "beat_likes_beatId_visitorId_key"
ON "beat_likes"("beatId", "visitorId");

CREATE INDEX "beat_likes_beatId_createdAt_idx"
ON "beat_likes"("beatId", "createdAt");

CREATE TABLE "free_download_leads" (
    "id" UUID NOT NULL,
    "beatId" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "email" VARCHAR(320) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "free_download_leads_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "free_download_leads_beatId_createdAt_idx"
ON "free_download_leads"("beatId", "createdAt");

CREATE INDEX "free_download_leads_email_createdAt_idx"
ON "free_download_leads"("email", "createdAt");

ALTER TABLE "beat_likes"
ADD CONSTRAINT "beat_likes_beatId_fkey"
FOREIGN KEY ("beatId") REFERENCES "beats"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "free_download_leads"
ADD CONSTRAINT "free_download_leads_beatId_fkey"
FOREIGN KEY ("beatId") REFERENCES "beats"("id") ON DELETE CASCADE ON UPDATE CASCADE;
