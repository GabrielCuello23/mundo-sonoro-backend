-- Add a stable public handle for producer storefront URLs.
ALTER TABLE "users" ADD COLUMN "username" VARCHAR(80);

CREATE UNIQUE INDEX "users_username_key" ON "users"("username");
