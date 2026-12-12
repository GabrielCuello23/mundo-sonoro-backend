-- CreateEnum
CREATE TYPE "LaunchWaitlistRole" AS ENUM ('BUYER', 'PRODUCER');

-- CreateTable
CREATE TABLE "launch_waitlist_entries" (
    "id" UUID NOT NULL,
    "email" VARCHAR(320) NOT NULL,
    "role" "LaunchWaitlistRole" NOT NULL,
    "notifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "launch_waitlist_entries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "launch_waitlist_entries_email_key" ON "launch_waitlist_entries"("email");
CREATE INDEX "launch_waitlist_entries_role_createdAt_idx" ON "launch_waitlist_entries"("role", "createdAt");
CREATE INDEX "launch_waitlist_entries_createdAt_idx" ON "launch_waitlist_entries"("createdAt");

-- CreateTable
CREATE TABLE "platform_launch_settings" (
    "id" VARCHAR(32) NOT NULL DEFAULT 'global',
    "launchAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_launch_settings_pkey" PRIMARY KEY ("id")
);
