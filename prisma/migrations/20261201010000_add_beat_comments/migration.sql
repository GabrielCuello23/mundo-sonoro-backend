CREATE TABLE "beat_comments" (
    "id" UUID NOT NULL,
    "beatId" UUID NOT NULL,
    "userId" UUID,
    "authorName" VARCHAR(80),
    "content" VARCHAR(2000) NOT NULL,
    "isAnonymous" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "beat_comments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "beat_comments_beatId_createdAt_idx"
ON "beat_comments"("beatId", "createdAt");

CREATE INDEX "beat_comments_userId_createdAt_idx"
ON "beat_comments"("userId", "createdAt");

ALTER TABLE "beat_comments"
ADD CONSTRAINT "beat_comments_beatId_fkey"
FOREIGN KEY ("beatId") REFERENCES "beats"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "beat_comments"
ADD CONSTRAINT "beat_comments_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
