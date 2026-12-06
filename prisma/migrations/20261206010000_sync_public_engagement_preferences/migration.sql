CREATE TABLE "producer_engagement_preferences" (
    "id" UUID NOT NULL,
    "producerId" UUID NOT NULL,
    "userId" UUID,
    "visitorId" VARCHAR(80),
    "followed" BOOLEAN NOT NULL DEFAULT false,
    "subscribed" BOOLEAN NOT NULL DEFAULT false,
    "notificationsEnabled" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "producer_engagement_preferences_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "producer_engagement_preferences_producerId_userId_key"
    ON "producer_engagement_preferences"("producerId", "userId");
CREATE UNIQUE INDEX "producer_engagement_preferences_producerId_visitorId_key"
    ON "producer_engagement_preferences"("producerId", "visitorId");
CREATE INDEX "producer_engagement_preferences_userId_updatedAt_idx"
    ON "producer_engagement_preferences"("userId", "updatedAt");
CREATE INDEX "producer_engagement_preferences_visitorId_updatedAt_idx"
    ON "producer_engagement_preferences"("visitorId", "updatedAt");

ALTER TABLE "producer_engagement_preferences"
    ADD CONSTRAINT "producer_engagement_preferences_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "producer_engagement_preferences"
    ADD CONSTRAINT "producer_engagement_preferences_producerId_fkey"
    FOREIGN KEY ("producerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
