-- CreateTable
CREATE TABLE "producer_subscription_tickets" (
    "id" UUID NOT NULL,
    "code" VARCHAR(9) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "usedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "producer_subscription_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "producer_subscription_tickets_code_key" ON "producer_subscription_tickets"("code");

-- CreateIndex
CREATE INDEX "producer_subscription_tickets_usedAt_idx" ON "producer_subscription_tickets"("usedAt");

-- CreateIndex
CREATE INDEX "producer_subscription_tickets_usedById_idx" ON "producer_subscription_tickets"("usedById");

-- AddForeignKey
ALTER TABLE "producer_subscription_tickets"
ADD CONSTRAINT "producer_subscription_tickets_usedById_fkey"
FOREIGN KEY ("usedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed the initial one-time free subscription tickets.
INSERT INTO "producer_subscription_tickets" ("id", "code", "createdAt", "updatedAt") VALUES
    (gen_random_uuid(), '432194429', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    (gen_random_uuid(), '419852884', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    (gen_random_uuid(), '244052023', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    (gen_random_uuid(), '402430239', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    (gen_random_uuid(), '671350416', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    (gen_random_uuid(), '513122040', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    (gen_random_uuid(), '890552591', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    (gen_random_uuid(), '537777807', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    (gen_random_uuid(), '168996883', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    (gen_random_uuid(), '868679229', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    (gen_random_uuid(), '864156098', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    (gen_random_uuid(), '490371106', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    (gen_random_uuid(), '357322549', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    (gen_random_uuid(), '390928317', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    (gen_random_uuid(), '509218560', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
