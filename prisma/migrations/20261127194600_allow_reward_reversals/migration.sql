DROP INDEX "reward_transactions_orderId_key";
CREATE UNIQUE INDEX "reward_transactions_orderId_type_key" ON "reward_transactions"("orderId", "type");
