CREATE TABLE "google_oauth_states" (
    "id" UUID NOT NULL,
    "state" VARCHAR(128) NOT NULL,
    "codeVerifier" VARCHAR(128) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "google_oauth_states_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "google_oauth_states_state_key" ON "google_oauth_states"("state");
CREATE INDEX "google_oauth_states_expiresAt_idx" ON "google_oauth_states"("expiresAt");
