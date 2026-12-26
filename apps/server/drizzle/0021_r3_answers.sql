-- R3 the two answers (docs/milestones/R3.md §4.4, ADR 0093): `character.answer` („Až se setmí, co uděláš?“: `stay` | `go`, null = none yet) and
-- `character.answer_rank` = how many buttons of the branch are learned (0 without an answer, the first one comes with it).
-- Additive, no backfill: one nullable column, one with a constant default (both instant); the two checks read the small table `character`
-- once. The ALTERs wait for a running backup, like 0018 to 0020: never deploy during one.
-- An older server keeps working: it names its own columns, creates characters with the defaults and never touches an answer that is there. It
-- shows the old buttons. Skill points already paid stay paid, the rank waits for the newer image.
-- Rollback (manual, never needed for an older image): drop both columns (their checks go with them) and delete the row of this
-- migration from `drizzle.__drizzle_migrations` (or it never runs again). The answers are lost then, the skill points they cost too.
ALTER TABLE "character" ADD COLUMN "answer" text;--> statement-breakpoint
ALTER TABLE "character" ADD COLUMN "answer_rank" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "character" ADD CONSTRAINT "character_answer_ck" CHECK ("character"."answer" in ('stay', 'go'));--> statement-breakpoint
ALTER TABLE "character" ADD CONSTRAINT "character_answer_rank_ck" CHECK ("character"."answer_rank" between 0 and 3 and ("character"."answer" is null) = ("character"."answer_rank" = 0));