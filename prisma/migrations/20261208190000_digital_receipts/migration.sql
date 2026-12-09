ALTER TABLE "digital_product_purchases"
  ADD COLUMN "receiptEmailSentAt" TIMESTAMP(3),
  ADD COLUMN "receiptLanguage" VARCHAR(5) NOT NULL DEFAULT 'es';
ALTER TABLE "users" ADD COLUMN "savedSearches" JSONB NOT NULL DEFAULT '[]';
CREATE TABLE "admin_login_challenges" (
  "id" UUID NOT NULL, "userId" UUID NOT NULL, "codeHash" VARCHAR(255) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL, "consumedAt" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 0, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "admin_login_challenges_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "admin_login_challenges_expiresAt_idx" ON "admin_login_challenges"("expiresAt");
