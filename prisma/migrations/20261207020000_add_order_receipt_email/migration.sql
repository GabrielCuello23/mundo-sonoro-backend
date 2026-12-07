ALTER TABLE "orders" ADD COLUMN "receiptEmailSentAt" TIMESTAMP(3);
ALTER TABLE "orders" ADD COLUMN "receiptLanguage" VARCHAR(2) NOT NULL DEFAULT 'es';
