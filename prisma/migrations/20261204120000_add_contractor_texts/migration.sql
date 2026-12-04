
-- CreateEnum
CREATE TYPE "WorkOrderStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "JobEventDirection" AS ENUM ('OUTBOUND', 'INBOUND');

-- CreateTable
CREATE TABLE "Contractor" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "company" VARCHAR(120),
    "phone" VARCHAR(16) NOT NULL,
    "consentAt" TIMESTAMP(3) NOT NULL,
    "consentMethod" VARCHAR(200) NOT NULL,
    "consentById" TEXT,
    "optedOutAt" TIMESTAMP(3),
    "pendingEventId" TEXT,
    "pendingChoices" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Contractor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkOrder" (
    "id" TEXT NOT NULL,
    "issueId" TEXT NOT NULL,
    "contractorId" TEXT NOT NULL,
    "status" "WorkOrderStatus" NOT NULL DEFAULT 'OPEN',
    "sentById" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "WorkOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobEvent" (
    "id" TEXT NOT NULL,
    "contractorId" TEXT NOT NULL,
    "workOrderId" TEXT,
    "direction" "JobEventDirection" NOT NULL,
    "body" VARCHAR(1600) NOT NULL,
    "mediaUrls" TEXT[],
    "providerSid" VARCHAR(64),
    "deliveryStatus" VARCHAR(20),
    "isReport" BOOLEAN NOT NULL DEFAULT false,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JobEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Contractor_phone_key" ON "Contractor"("phone");

-- CreateIndex
CREATE INDEX "WorkOrder_contractorId_status_idx" ON "WorkOrder"("contractorId", "status");

-- CreateIndex
CREATE INDEX "WorkOrder_issueId_idx" ON "WorkOrder"("issueId");

-- CreateIndex
CREATE UNIQUE INDEX "JobEvent_providerSid_key" ON "JobEvent"("providerSid");

-- CreateIndex
CREATE INDEX "JobEvent_workOrderId_createdAt_idx" ON "JobEvent"("workOrderId", "createdAt");

-- CreateIndex
CREATE INDEX "JobEvent_direction_readAt_idx" ON "JobEvent"("direction", "readAt");

-- AddForeignKey
ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "LeacoIssue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_contractorId_fkey" FOREIGN KEY ("contractorId") REFERENCES "Contractor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobEvent" ADD CONSTRAINT "JobEvent_contractorId_fkey" FOREIGN KEY ("contractorId") REFERENCES "Contractor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobEvent" ADD CONSTRAINT "JobEvent_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

