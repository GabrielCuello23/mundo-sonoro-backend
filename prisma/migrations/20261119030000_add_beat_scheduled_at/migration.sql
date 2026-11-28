ALTER TABLE "beats" ADD COLUMN "scheduledAt" TIMESTAMP(3);

CREATE INDEX "beats_status_scheduledAt_idx" ON "beats"("status", "scheduledAt");
