-- R2.1 second page of the action bar (docs/milestones/R2.md §4, ADR 0032): places 10-19 of `character_hotbar`, and
-- `character.skills_offered` = how many skills of the class list the stored bar was offered (5 = the ones on every default bar).
-- Additive, no backfill: the column has a constant default (instant), the wider check reads the small table once. Both ALTERs
-- wait for a running backup, like 0018: never deploy during one.
-- An older server keeps working: it reads only the places it knows, leaves the column alone and creates characters with the
-- default. The first change of a bar writes its ten places only, so the second page of that bar is gone then and new skills on the
-- first page with it; the newer server sees the short bar and offers them once more (`offeredOf`).
-- Rollback (manual, never needed for an older image): delete the rows with slot >= 12, restore the old check (slot < 12), drop
-- the column.
ALTER TABLE "character_hotbar" DROP CONSTRAINT "character_hotbar_slot_ck";--> statement-breakpoint
ALTER TABLE "character" ADD COLUMN "skills_offered" smallint DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "character_hotbar" ADD CONSTRAINT "character_hotbar_slot_ck" CHECK ("character_hotbar"."slot" >= 0 and "character_hotbar"."slot" < 20);