ALTER TABLE "orders"
ADD COLUMN "buyerId" UUID,
ADD COLUMN "guestAccessTokenHash" VARCHAR(64);

CREATE UNIQUE INDEX "orders_guestAccessTokenHash_key" ON "orders"("guestAccessTokenHash");
CREATE INDEX "orders_buyerId_createdAt_idx" ON "orders"("buyerId", "createdAt");

ALTER TABLE "orders"
ADD CONSTRAINT "orders_buyerId_fkey"
FOREIGN KEY ("buyerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
