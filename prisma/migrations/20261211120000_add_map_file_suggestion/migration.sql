-- Claude's suggestions of map files (KMZ) for the map, decided by an admin in Admin → Map.
-- Generated with `prisma migrate diff`; the known bogus DocumentPage.searchVector statements removed.
CREATE TYPE "MapSuggestionVerdict" AS ENUM ('LAND', 'NOT_LAND', 'OLDER_COPY', 'UNSURE');

CREATE TYPE "MapSuggestionDecision" AS ENUM ('PENDING', 'ADDED', 'IGNORED');

CREATE TABLE "MapFileSuggestion" (
    "documentId" TEXT NOT NULL,
    "contentHash" VARCHAR(120) NOT NULL,
    "verdict" "MapSuggestionVerdict" NOT NULL,
    "property" VARCHAR(80),
    "reason" VARCHAR(600) NOT NULL,
    "olderCopyOfId" TEXT,
    "decision" "MapSuggestionDecision" NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "model" VARCHAR(40) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MapFileSuggestion_pkey" PRIMARY KEY ("documentId")
);

CREATE INDEX "MapFileSuggestion_decision_idx" ON "MapFileSuggestion"("decision");

ALTER TABLE "MapFileSuggestion" ADD CONSTRAINT "MapFileSuggestion_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
