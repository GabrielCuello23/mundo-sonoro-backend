ALTER TYPE "NotificationType" ADD VALUE 'PRODUCER_INACTIVITY';
ALTER TABLE "producer_subscriptions" ADD COLUMN "lastInactivityReminderAt" TIMESTAMP(3);
