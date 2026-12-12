ALTER TABLE "launch_waitlist_entries"
ADD COLUMN "benefitCode" VARCHAR(9);

CREATE UNIQUE INDEX "launch_waitlist_entries_benefitCode_key"
ON "launch_waitlist_entries"("benefitCode");
