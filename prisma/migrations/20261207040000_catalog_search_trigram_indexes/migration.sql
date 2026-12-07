CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX CONCURRENTLY IF NOT EXISTS "beats_title_trgm_idx"
  ON "beats" USING GIN ("title" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "beats_description_trgm_idx"
  ON "beats" USING GIN ("description" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "beats_genre_trgm_idx"
  ON "beats" USING GIN ("genre" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "beats_mood_trgm_idx"
  ON "beats" USING GIN ("mood" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "users_display_name_trgm_idx"
  ON "users" USING GIN ("displayName" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "users_username_trgm_idx"
  ON "users" USING GIN ("username" gin_trgm_ops);
