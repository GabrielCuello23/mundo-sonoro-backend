CREATE TYPE "ProducerActivityModule" AS ENUM (
  'DASHBOARD', 'BEATS', 'DIGITAL_PRODUCTS', 'SERVICES', 'MEMBERSHIPS',
  'OFFERS', 'ORDERS', 'PLAYLISTS', 'RANKINGS', 'LANDING', 'PROFILE', 'FILES', 'REWARDS'
);

CREATE TABLE "producer_activity_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "producerId" UUID NOT NULL,
  "module" "ProducerActivityModule" NOT NULL,
  "sessionId" VARCHAR(64) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "producer_activity_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "producer_activity_events_producerId_createdAt_idx"
  ON "producer_activity_events"("producerId", "createdAt" DESC);
CREATE INDEX "producer_activity_events_module_createdAt_idx"
  ON "producer_activity_events"("module", "createdAt");
CREATE INDEX "producer_activity_events_sessionId_createdAt_idx"
  ON "producer_activity_events"("sessionId", "createdAt");

ALTER TABLE "producer_activity_events"
  ADD CONSTRAINT "producer_activity_events_producerId_fkey"
  FOREIGN KEY ("producerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
