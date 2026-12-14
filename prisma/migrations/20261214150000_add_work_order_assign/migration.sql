-- Assigning contractors on the Issues page: when a job is needed, whether it was texted, and
-- issues assigned together on one trip (one text, replies filed to the trip's first job).
-- (The generated DROP INDEX "DocumentPage_searchVector_idx" and ALTER COLUMN ... DROP DEFAULT
-- were removed: prisma misreads that generated column.)

-- CreateEnum
CREATE TYPE "WorkOrderNeed" AS ENUM ('TODAY', 'TOMORROW', 'THIS_WEEK');

-- AlterTable
ALTER TABLE "WorkOrder" ADD COLUMN     "neededBy" "WorkOrderNeed",
ADD COLUMN     "texted" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "tripId" VARCHAR(64);

-- CreateIndex
CREATE INDEX "WorkOrder_tripId_idx" ON "WorkOrder"("tripId");
