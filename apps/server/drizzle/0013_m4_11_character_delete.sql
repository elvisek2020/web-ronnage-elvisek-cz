-- M4.11 character deletion (ADR 0042, docs/milestones/M4.11.md §8): soft delete. Deleted characters
-- vanish from the list, joins and the per-account limit; their name becomes free again (the name key
-- is unique among live characters only). Inventory, item_ledger, loot_claim, gm_audit, player_report
-- and event history stay untouched; no backfill (existing rows are live). Rollback (manual, only
-- while no two rows share a name_key): DROP INDEX "character_name_key_live_uq"; CREATE UNIQUE INDEX
-- "character_name_key_uq" ON "character" ("name_key"); ALTER TABLE "character" DROP COLUMN
-- "deleted_at". Runs after M6.2's 0012_m6_2_discovery. A pre-M4.11 server image must not run
-- against this schema (README "Před nasazením M4.11").
DROP INDEX "character_name_key_uq";--> statement-breakpoint
ALTER TABLE "character" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "character_name_key_live_uq" ON "character" USING btree ("name_key") WHERE "character"."deleted_at" IS NULL;