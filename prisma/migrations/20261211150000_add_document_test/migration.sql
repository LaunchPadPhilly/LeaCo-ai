-- Pressure tests read from stored files (bradenhead tests, MITs) for the well page.
CREATE TABLE "DocumentTest" (
    "documentId" TEXT NOT NULL,
    "version" VARCHAR(120) NOT NULL,
    "tests" JSONB NOT NULL,
    "model" VARCHAR(40) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentTest_pkey" PRIMARY KEY ("documentId")
);

ALTER TABLE "DocumentTest" ADD CONSTRAINT "DocumentTest_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
