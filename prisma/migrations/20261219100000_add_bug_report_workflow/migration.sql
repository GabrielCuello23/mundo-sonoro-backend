ALTER TABLE "support_tickets"
ADD COLUMN "kind" VARCHAR(24) NOT NULL DEFAULT 'GENERAL',
ADD COLUMN "reporterLanguage" VARCHAR(5) NOT NULL DEFAULT 'es',
ADD COLUMN "selectedChannels" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "reportQuality" INTEGER,
ADD COLUMN "responseMessage" TEXT,
ADD COLUMN "respondedAt" TIMESTAMP(3);

CREATE INDEX "support_tickets_kind_status_createdAt_idx"
ON "support_tickets"("kind", "status", "createdAt");

ALTER TYPE "NotificationType" ADD VALUE 'SUPPORT_REPORT_UPDATED';
