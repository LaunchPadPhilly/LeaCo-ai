-- Widen AppSetting.value to text so a setting can hold a list (map.sources: the Dropbox map
-- files the map's land comes from). varchar -> text needs no table rewrite in Postgres, and
-- running code that writes short values is unaffected.
-- prisma migrate dev also proposed dropping DocumentPage_searchVector_idx and altering the
-- generated searchVector column: that is Prisma misreading the generated column, removed by hand.

-- AlterTable
ALTER TABLE "AppSetting" ALTER COLUMN "value" SET DATA TYPE TEXT;
