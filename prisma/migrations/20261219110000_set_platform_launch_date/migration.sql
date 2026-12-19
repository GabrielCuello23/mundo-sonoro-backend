UPDATE "platform_launch_settings"
SET "launchAt" = TIMESTAMP '2027-01-04 00:00:00.000',
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "id" = 'global';
