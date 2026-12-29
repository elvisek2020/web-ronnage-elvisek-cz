-- „Zpětná vazba“ says what the player saw (docs/adr/0019-bug-reports.md, addition of 29 December 2026): camera, light and weather in numbers, and
-- level and class of the character. Nullable columns without a default: nothing is rewritten, no backfill. The ALTERs wait for a running backup, like
-- 0018 to 0025: never deploy during one.
-- An older server keeps working (it neither writes nor reads them). Rollback (manual, never needed for an older image): drop the three columns and
-- delete the row of this migration from `drizzle.__drizzle_migrations`.
ALTER TABLE "bug_report" ADD COLUMN "character_level" integer;--> statement-breakpoint
ALTER TABLE "bug_report" ADD COLUMN "character_class" text;--> statement-breakpoint
ALTER TABLE "bug_report" ADD COLUMN "view" jsonb;
