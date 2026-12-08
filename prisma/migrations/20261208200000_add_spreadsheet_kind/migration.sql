-- Spreadsheets (.xlsx, .xlsm, .csv) are read as their own kind. Files already stored as OTHER
-- are read again by the next sync, which sees their kind change (planChanges).
ALTER TYPE "DocumentKind" ADD VALUE 'SPREADSHEET' BEFORE 'OTHER';
