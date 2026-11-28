UPDATE "producer_subscriptions"
SET "monthlyPriceCents" = 1500000,
    "currency" = 'ARS'
WHERE "monthlyPriceCents" = 370
   OR "currency" <> 'ARS';
