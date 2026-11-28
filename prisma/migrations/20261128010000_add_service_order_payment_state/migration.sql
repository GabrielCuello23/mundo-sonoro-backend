ALTER TABLE "service_orders"
  ADD COLUMN "providerPaymentId" VARCHAR(120),
  ADD COLUMN "paymentStatus" "PaymentStatus" NOT NULL DEFAULT 'PENDING';

CREATE UNIQUE INDEX "service_orders_providerPaymentId_key" ON "service_orders"("providerPaymentId");
