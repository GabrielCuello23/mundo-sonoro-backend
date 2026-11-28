ALTER TABLE "payments" ADD COLUMN "marketplaceFeeCents" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "mercadopago_connections" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "mpUserId" VARCHAR(80) NOT NULL,
    "mpNickname" VARCHAR(120),
    "accessTokenEncrypted" TEXT NOT NULL,
    "refreshTokenEncrypted" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "mercadopago_connections_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "mercadopago_oauth_states" (
    "id" UUID NOT NULL,
    "state" VARCHAR(120) NOT NULL,
    "userId" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mercadopago_oauth_states_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "mercadopago_connections_userId_key" ON "mercadopago_connections"("userId");
CREATE UNIQUE INDEX "mercadopago_oauth_states_state_key" ON "mercadopago_oauth_states"("state");
CREATE INDEX "mercadopago_oauth_states_userId_expiresAt_idx" ON "mercadopago_oauth_states"("userId", "expiresAt");

ALTER TABLE "mercadopago_connections" ADD CONSTRAINT "mercadopago_connections_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mercadopago_oauth_states" ADD CONSTRAINT "mercadopago_oauth_states_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
