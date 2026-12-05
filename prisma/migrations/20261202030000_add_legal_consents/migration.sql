-- Record the exact legal documents accepted during account creation.
CREATE TYPE "LegalDocumentType" AS ENUM ('TERMS', 'PRIVACY');

CREATE TABLE "legal_consents" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "document" "LegalDocumentType" NOT NULL,
    "version" VARCHAR(32) NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ipAddress" VARCHAR(64),
    "userAgent" VARCHAR(512),

    CONSTRAINT "legal_consents_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "legal_consents_userId_document_version_key"
ON "legal_consents"("userId", "document", "version");

CREATE INDEX "legal_consents_userId_acceptedAt_idx"
ON "legal_consents"("userId", "acceptedAt");

ALTER TABLE "legal_consents"
ADD CONSTRAINT "legal_consents_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
