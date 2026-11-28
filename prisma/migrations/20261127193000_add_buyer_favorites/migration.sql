ALTER TABLE "beat_likes" ALTER COLUMN "visitorId" DROP NOT NULL;
ALTER TABLE "beat_likes" ADD COLUMN "userId" UUID;

CREATE UNIQUE INDEX "beat_likes_beatId_userId_key" ON "beat_likes"("beatId", "userId");
CREATE INDEX "beat_likes_userId_createdAt_idx" ON "beat_likes"("userId", "createdAt");

ALTER TABLE "beat_likes" ADD CONSTRAINT "beat_likes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "producer_favorites" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "producerId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "producer_favorites_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "producer_favorites_userId_producerId_key" ON "producer_favorites"("userId", "producerId");
CREATE INDEX "producer_favorites_userId_createdAt_idx" ON "producer_favorites"("userId", "createdAt");
CREATE INDEX "producer_favorites_producerId_createdAt_idx" ON "producer_favorites"("producerId", "createdAt");

ALTER TABLE "producer_favorites" ADD CONSTRAINT "producer_favorites_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "producer_favorites" ADD CONSTRAINT "producer_favorites_producerId_fkey" FOREIGN KEY ("producerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
