-- CreateEnum
CREATE TYPE "ProducerPlan" AS ENUM ('MONTHLY', 'PRO');

-- AlterTable
ALTER TABLE "producer_subscriptions"
ADD COLUMN "plan" "ProducerPlan" NOT NULL DEFAULT 'MONTHLY',
ADD COLUMN "pendingPlan" "ProducerPlan";

-- CreateTable
CREATE TABLE "producer_landings" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "heroTitle" VARCHAR(120),
    "heroSubtitle" VARCHAR(280),
    "logoUrl" VARCHAR(1024),
    "coverUrl" VARCHAR(1024),
    "primaryColor" VARCHAR(7) NOT NULL DEFAULT '#d8fa6d',
    "secondaryColor" VARCHAR(7) NOT NULL DEFAULT '#ff846c',
    "seoTitle" VARCHAR(160),
    "seoDescription" VARCHAR(320),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "producer_landings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "producer_landings_userId_key" ON "producer_landings"("userId");

-- AddForeignKey
ALTER TABLE "producer_landings"
ADD CONSTRAINT "producer_landings_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
