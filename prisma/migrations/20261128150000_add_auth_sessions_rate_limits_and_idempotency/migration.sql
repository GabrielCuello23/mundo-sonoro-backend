-- Persistent sessions let production revoke a token before its JWT expires.
CREATE TABLE "auth_sessions" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "ipAddress" VARCHAR(64),
    "userAgent" VARCHAR(512),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "auth_sessions_userId_revokedAt_expiresAt_idx"
ON "auth_sessions"("userId", "revokedAt", "expiresAt");
CREATE INDEX "auth_sessions_expiresAt_idx" ON "auth_sessions"("expiresAt");
ALTER TABLE "auth_sessions"
ADD CONSTRAINT "auth_sessions_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "auth_rate_limits" (
    "id" UUID NOT NULL,
    "key" VARCHAR(380) NOT NULL,
    "windowStartedAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "auth_rate_limits_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "auth_rate_limits_key_key" ON "auth_rate_limits"("key");
CREATE INDEX "auth_rate_limits_windowStartedAt_idx" ON "auth_rate_limits"("windowStartedAt");

CREATE TABLE "auth_idempotency" (
    "id" UUID NOT NULL,
    "key" VARCHAR(128) NOT NULL,
    "userId" UUID,
    "resourceType" VARCHAR(40) NOT NULL,
    "resourceId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "auth_idempotency_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "auth_idempotency_key_key" ON "auth_idempotency"("key");
CREATE INDEX "auth_idempotency_userId_resourceType_createdAt_idx"
ON "auth_idempotency"("userId", "resourceType", "createdAt");
ALTER TABLE "auth_idempotency"
ADD CONSTRAINT "auth_idempotency_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "orders" ADD COLUMN "idempotencyKey" VARCHAR(128);
CREATE UNIQUE INDEX "orders_idempotencyKey_key" ON "orders"("idempotencyKey");

ALTER TABLE "digital_product_purchases" ADD COLUMN "idempotencyKey" VARCHAR(128);
CREATE UNIQUE INDEX "digital_product_purchases_idempotencyKey_key"
ON "digital_product_purchases"("idempotencyKey");

ALTER TABLE "service_orders" ADD COLUMN "idempotencyKey" VARCHAR(128);
CREATE UNIQUE INDEX "service_orders_idempotencyKey_key" ON "service_orders"("idempotencyKey");
