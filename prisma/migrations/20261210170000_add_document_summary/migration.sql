-- Plain-words summaries of stored files for the Documents file page ("What's in this file").
CREATE TABLE "DocumentSummary" (
    "documentId" TEXT NOT NULL,
    "version" VARCHAR(120) NOT NULL,
    "summary" TEXT NOT NULL,
    "facts" TEXT[],
    "pagesRead" INTEGER NOT NULL,
    "model" VARCHAR(40) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentSummary_pkey" PRIMARY KEY ("documentId")
);

ALTER TABLE "DocumentSummary" ADD CONSTRAINT "DocumentSummary_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
