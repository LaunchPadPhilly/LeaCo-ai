-- Five-year MIT due dates and permitted injection pressure limits (issue kinds).
ALTER TYPE "LeacoIssueKind" ADD VALUE 'MIT_DUE';
ALTER TYPE "LeacoIssueKind" ADD VALUE 'OVER_PERMIT';

-- Injection pressure limits read from stored permit files.
CREATE TABLE "DocumentPermit" (
    "documentId" TEXT NOT NULL,
    "version" VARCHAR(120) NOT NULL,
    "limits" JSONB NOT NULL,
    "model" VARCHAR(40) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentPermit_pkey" PRIMARY KEY ("documentId")
);

ALTER TABLE "DocumentPermit" ADD CONSTRAINT "DocumentPermit_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
