-- New issue kinds from the checks in Greg's daily report (src/lib/leaco/issues/rules.ts).
-- Adding enum values is additive: existing rows and code are unaffected.
ALTER TYPE "LeacoIssueKind" ADD VALUE 'UNDER_CAPACITY';
ALTER TYPE "LeacoIssueKind" ADD VALUE 'NO_VOLUME';
ALTER TYPE "LeacoIssueKind" ADD VALUE 'BAD_GAUGE';
ALTER TYPE "LeacoIssueKind" ADD VALUE 'NOTE_CONFLICT';
