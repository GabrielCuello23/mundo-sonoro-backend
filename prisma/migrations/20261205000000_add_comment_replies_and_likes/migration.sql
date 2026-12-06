ALTER TABLE "beat_comments" ADD COLUMN "parentId" UUID;

CREATE INDEX "beat_comments_parentId_createdAt_idx"
ON "beat_comments"("parentId", "createdAt");

ALTER TABLE "beat_comments"
ADD CONSTRAINT "beat_comments_parentId_fkey"
FOREIGN KEY ("parentId") REFERENCES "beat_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "beat_comment_likes" (
    "id" UUID NOT NULL,
    "commentId" UUID NOT NULL,
    "userId" UUID,
    "visitorId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "beat_comment_likes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "beat_comment_likes_commentId_userId_key"
ON "beat_comment_likes"("commentId", "userId");
CREATE UNIQUE INDEX "beat_comment_likes_commentId_visitorId_key"
ON "beat_comment_likes"("commentId", "visitorId");
CREATE INDEX "beat_comment_likes_userId_createdAt_idx"
ON "beat_comment_likes"("userId", "createdAt");

ALTER TABLE "beat_comment_likes"
ADD CONSTRAINT "beat_comment_likes_commentId_fkey"
FOREIGN KEY ("commentId") REFERENCES "beat_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "beat_comment_likes"
ADD CONSTRAINT "beat_comment_likes_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
