-- When a job is needed becomes a calendar day picked on the Assign panel, instead of
-- today / tomorrow / this week. Existing rows keep their meaning: the day is counted from the
-- day the job was sent at the leases (America/Denver); "this week" becomes the Sunday ending
-- that week, or the send day itself when it was sent on a Sunday.
-- (WorkOrderNeed was added in 20261214150000_add_work_order_assign and never reached UAT or
-- production, so it is dropped here rather than in a later release.)

-- AlterTable
ALTER TABLE "WorkOrder" ADD COLUMN "neededOn" DATE;

UPDATE "WorkOrder"
SET "neededOn" = CASE "neededBy"
    WHEN 'TODAY' THEN ("sentAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Denver')::date
    WHEN 'TOMORROW' THEN ("sentAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Denver')::date + 1
    WHEN 'THIS_WEEK' THEN ("sentAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Denver')::date
        + ((7 - EXTRACT(DOW FROM ("sentAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Denver'))::int) % 7)
END
WHERE "neededBy" IS NOT NULL;

ALTER TABLE "WorkOrder" DROP COLUMN "neededBy";

-- DropEnum
DROP TYPE "WorkOrderNeed";
