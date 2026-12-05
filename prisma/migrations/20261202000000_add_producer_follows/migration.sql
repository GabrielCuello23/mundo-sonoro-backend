CREATE TABLE "producer_follows" (
    "id" UUID NOT NULL,
    "followerId" UUID NOT NULL,
    "producerId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "producer_follows_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "producer_follows_followerId_producerId_key"
ON "producer_follows"("followerId", "producerId");

CREATE INDEX "producer_follows_producerId_createdAt_idx"
ON "producer_follows"("producerId", "createdAt");

CREATE INDEX "producer_follows_followerId_createdAt_idx"
ON "producer_follows"("followerId", "createdAt");

ALTER TABLE "producer_follows"
ADD CONSTRAINT "producer_follows_followerId_fkey"
FOREIGN KEY ("followerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "producer_follows"
ADD CONSTRAINT "producer_follows_producerId_fkey"
FOREIGN KEY ("producerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
