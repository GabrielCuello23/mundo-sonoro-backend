ALTER TABLE "orders"
ADD COLUMN "couponRedemptionReserved" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "couponRedemptionCounted" BOOLEAN NOT NULL DEFAULT false;

UPDATE "orders"
SET "couponRedemptionCounted" = true
WHERE "couponId" IS NOT NULL AND "status" IN ('PAID', 'REFUNDED');
