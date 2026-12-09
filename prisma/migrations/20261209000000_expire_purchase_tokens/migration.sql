-- Legacy guest tokens have no expiry and must no longer grant access.
ALTER TABLE "orders" ADD COLUMN "guestAccessTokenExpiresAt" TIMESTAMP(3);
ALTER TABLE "digital_product_purchases" ADD COLUMN "accessTokenExpiresAt" TIMESTAMP(3);
UPDATE "orders" SET "guestAccessTokenHash" = NULL WHERE "guestAccessTokenHash" IS NOT NULL;
UPDATE "digital_product_purchases" SET "accessTokenHash" = NULL WHERE "accessTokenHash" IS NOT NULL;
