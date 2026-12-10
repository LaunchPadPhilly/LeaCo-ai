-- The short description under a file name on the Documents pages and the well page.
CREATE TABLE "DocumentBrief" (
    "documentId" TEXT NOT NULL,
    "version" VARCHAR(120) NOT NULL,
    "text" TEXT NOT NULL,
    "model" VARCHAR(40) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentBrief_pkey" PRIMARY KEY ("documentId")
);

-- AddForeignKey
ALTER TABLE "DocumentBrief" ADD CONSTRAINT "DocumentBrief_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
