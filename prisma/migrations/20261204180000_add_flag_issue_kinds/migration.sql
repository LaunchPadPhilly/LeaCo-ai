-- Issue kinds from the client's flags to focus on (src/lib/leaco/issues/rules.ts), and the
-- stored best days for the record-day rule. Additive: existing rows and code are unaffected.
ALTER TYPE "LeacoIssueKind" ADD VALUE 'STATUS_MISMATCH';
ALTER TYPE "LeacoIssueKind" ADD VALUE 'CASING_DROP';
ALTER TYPE "LeacoIssueKind" ADD VALUE 'NO_PRESSURE';
ALTER TYPE "LeacoIssueKind" ADD VALUE 'INJECTOR_SWING';
ALTER TYPE "LeacoIssueKind" ADD VALUE 'METER_STUCK';
ALTER TYPE "LeacoIssueKind" ADD VALUE 'RECORD_DAY';
ALTER TYPE "LeacoIssueKind" ADD VALUE 'LONG_SHUTDOWN';

-- CreateTable
CREATE TABLE "LeacoRecord" (
    "scope" VARCHAR(16) NOT NULL,
    "key" TEXT NOT NULL,
    "bbl" DOUBLE PRECISION NOT NULL,
    "day" VARCHAR(10) NOT NULL,
    "prevBbl" DOUBLE PRECISION,
    "prevDay" VARCHAR(10),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeacoRecord_pkey" PRIMARY KEY ("scope","key")
);
