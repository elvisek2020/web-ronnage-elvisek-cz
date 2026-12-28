-- P6 the deeper ranks of the answers (docs/milestones/P6.md, ADR 0093): `character.answer_rank` goes to 6: three buttons, then three rules for them.
-- Without it the database would refuse every save of a character with rank 4, not only its rank. It ships with the release in which the ranks still
-- sleep (`open_ranks: 3` in content/branches.yaml), so until they are opened nobody has more than 3.
-- No column, no backfill: one check is another one, proved against today's rows at once (the table `character` is small). The ALTERs wait for a running
-- backup, like 0018 to 0024: never deploy during one.
-- An older server keeps working as long as nobody has rank 4. After the ranks were opened NEVER go back behind the release with this migration: an older
-- image refuses to restore rank 4 and more, shows the old buttons, and whoever then answers at the lamp „for the first time“ has rank 1 written over
-- what was paid for. Closing them again (`open_ranks: 3`) is safe: a stored rank waits.
-- Rollback (manual, never needed for an older image): ONLY while `select count(*) from "character" where answer_rank > 3` is 0: put the check of 0021
-- back and delete the row of this migration from `drizzle.__drizzle_migrations` (or it never runs again).
ALTER TABLE "character" DROP CONSTRAINT "character_answer_rank_ck";--> statement-breakpoint
ALTER TABLE "character" ADD CONSTRAINT "character_answer_rank_ck" CHECK ("character"."answer_rank" between 0 and 6 and ("character"."answer" is null) = ("character"."answer_rank" = 0));