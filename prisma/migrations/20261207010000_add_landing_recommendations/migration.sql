CREATE TABLE "landing_recommendations" (
    "id" UUID NOT NULL,
    "quote" VARCHAR(500) NOT NULL,
    "authorName" VARCHAR(120) NOT NULL,
    "authorRole" VARCHAR(120) NOT NULL,
    "rating" INTEGER NOT NULL DEFAULT 5,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "landing_recommendations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "landing_recommendations_enabled_sortOrder_createdAt_idx"
    ON "landing_recommendations"("enabled", "sortOrder", "createdAt");
CREATE INDEX "landing_recommendations_rating_createdAt_idx"
    ON "landing_recommendations"("rating", "createdAt");

CREATE TABLE "landing_recommendation_settings" (
    "id" VARCHAR(32) NOT NULL DEFAULT 'global',
    "displayCount" INTEGER NOT NULL DEFAULT 4,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "landing_recommendation_settings_pkey" PRIMARY KEY ("id")
);
