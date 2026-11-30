-- Direction A phase 3: well status changes (additive only). The two DocumentPage statements
-- prisma migrate dev generates (searchVector misread) were removed by hand; see CLAUDE.md.

-- CreateTable
CREATE TABLE "LeacoStatusEvent" (
    "id" TEXT NOT NULL,
    "assetKey" TEXT NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeacoStatusEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LeacoStatusEvent_assetKey_observedAt_idx" ON "LeacoStatusEvent"("assetKey", "observedAt");
