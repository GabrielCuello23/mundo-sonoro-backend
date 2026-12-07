CREATE TYPE "AfterSalesCaseType" AS ENUM ('REFUND', 'CHARGEBACK', 'DISPUTE', 'RIGHTS_CLAIM');
CREATE TYPE "AfterSalesCaseStatus" AS ENUM ('OPEN', 'IN_REVIEW', 'WAITING_ON_CUSTOMER', 'RESOLVED', 'REJECTED');

CREATE TABLE "after_sales_cases" (
    "id" UUID NOT NULL,
    "type" "AfterSalesCaseType" NOT NULL,
    "status" "AfterSalesCaseStatus" NOT NULL DEFAULT 'OPEN',
    "subject" VARCHAR(180) NOT NULL,
    "description" TEXT NOT NULL,
    "contactEmail" VARCHAR(320) NOT NULL,
    "amountCents" INTEGER,
    "currency" VARCHAR(3),
    "internalNote" TEXT,
    "orderId" UUID,
    "paymentId" UUID,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "after_sales_cases_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "after_sales_cases_status_updatedAt_idx" ON "after_sales_cases"("status", "updatedAt");
CREATE INDEX "after_sales_cases_type_updatedAt_idx" ON "after_sales_cases"("type", "updatedAt");
CREATE INDEX "after_sales_cases_contactEmail_createdAt_idx" ON "after_sales_cases"("contactEmail", "createdAt");

ALTER TABLE "after_sales_cases" ADD CONSTRAINT "after_sales_cases_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "after_sales_cases" ADD CONSTRAINT "after_sales_cases_paymentId_fkey"
  FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
