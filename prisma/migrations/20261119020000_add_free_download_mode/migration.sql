CREATE TYPE "FreeDownloadMode" AS ENUM ('PERSONAL', 'COMMERCIAL');

ALTER TABLE "beats"
ADD COLUMN "freeDownloadMode" "FreeDownloadMode" NOT NULL DEFAULT 'PERSONAL';
