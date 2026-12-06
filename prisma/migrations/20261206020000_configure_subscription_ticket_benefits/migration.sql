ALTER TABLE "producer_subscription_tickets"
ADD COLUMN "plan" "ProducerPlan" NOT NULL DEFAULT 'MONTHLY',
ADD COLUMN "accessDurationMonths" INTEGER NOT NULL DEFAULT 1;
