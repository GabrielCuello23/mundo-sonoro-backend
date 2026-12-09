-- Minimum public price is maintained transactionally, including direct SQL license edits.
ALTER TABLE beats ADD COLUMN "minimumPriceCents" INTEGER;
UPDATE beats b SET "minimumPriceCents" = (
  SELECT MIN(l."priceCents") FROM beat_licenses l WHERE l."beatId" = b.id AND l.enabled
);
CREATE FUNCTION refresh_beat_minimum_price() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previous_id uuid; next_id uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN previous_id := OLD."beatId"; END IF;
  IF TG_OP <> 'DELETE' THEN next_id := NEW."beatId"; END IF;
  -- Serialize concurrent license edits for the same beat before recomputing.
  PERFORM id FROM beats WHERE id IN (previous_id, next_id) ORDER BY id FOR UPDATE;
  UPDATE beats b SET "minimumPriceCents" = (
    SELECT MIN(l."priceCents") FROM beat_licenses l WHERE l."beatId" = b.id AND l.enabled
  ) WHERE b.id IN (previous_id, next_id);
  RETURN NULL;
END;
$$;
CREATE TRIGGER beat_license_minimum_price
  AFTER INSERT OR UPDATE OR DELETE ON beat_licenses
  FOR EACH ROW EXECUTE FUNCTION refresh_beat_minimum_price();

CREATE INDEX "beats_status_createdAt_id_idx" ON beats (status, "createdAt" DESC, id DESC);
CREATE INDEX "beats_ownerId_createdAt_id_idx" ON beats ("ownerId", "createdAt" DESC, id DESC);
CREATE INDEX "beats_status_minimumPriceCents_id_idx" ON beats (status, "minimumPriceCents", id);
CREATE INDEX "notifications_userId_createdAt_idx" ON notifications ("userId", "createdAt" DESC);
CREATE INDEX "service_offerings_status_createdAt_id_idx" ON service_offerings (status, "createdAt" DESC, id DESC);
CREATE INDEX "digital_products_status_visibility_createdAt_id_idx" ON digital_products (status, visibility, "createdAt" DESC, id DESC);
CREATE INDEX "order_items_producerId_createdAt_id_idx" ON order_items ("producerId", "createdAt" DESC, id DESC);
CREATE INDEX "beat_comments_beatId_parentId_createdAt_id_idx" ON beat_comments ("beatId", "parentId", "createdAt" DESC, id DESC);
CREATE INDEX "orders_pending_receipts_idx" ON orders (id) WHERE status = 'PAID' AND "receiptEmailSentAt" IS NULL;
CREATE INDEX "digital_purchases_pending_receipts_idx" ON digital_product_purchases (id) WHERE status = 'PAID' AND "receiptEmailSentAt" IS NULL;
CREATE INDEX "orders_unclaimed_email_idx" ON orders (lower("buyerEmail"), id) WHERE "buyerId" IS NULL AND status = 'PAID';
CREATE INDEX "digital_purchases_unclaimed_email_idx" ON digital_product_purchases (lower("buyerEmail"), id) WHERE "buyerId" IS NULL AND status = 'PAID';

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX "digital_products_title_trgm_idx" ON digital_products USING GIN (title gin_trgm_ops);
CREATE INDEX "digital_products_description_trgm_idx" ON digital_products USING GIN (description gin_trgm_ops);
CREATE INDEX "digital_products_genre_trgm_idx" ON digital_products USING GIN (genre gin_trgm_ops);
CREATE INDEX "service_offerings_title_trgm_idx" ON service_offerings USING GIN (title gin_trgm_ops);
CREATE INDEX "service_offerings_description_trgm_idx" ON service_offerings USING GIN (description gin_trgm_ops);

CREATE INDEX "users_verified_email_idx" ON users (lower(email)) WHERE "emailVerifiedAt" IS NOT NULL AND "isActive" = true;
