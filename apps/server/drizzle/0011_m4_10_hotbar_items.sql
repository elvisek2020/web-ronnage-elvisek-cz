-- M4.10 items on the action bar (ADR 0036, docs/milestones/M4.10.md §5): character_hotbar rows may
-- be of type 'item' (ref = a usable item template id). Additive: an older server never writes
-- 'item' and resolves unknown row types to an empty slot. Rollback (manual): delete the 'item' rows,
-- then restore the old character_hotbar_type_ck (action, skill, empty). Developed in parallel with
-- M4.9: the integrator renumbers this file if M4.9 adds a migration first.
ALTER TABLE "character_hotbar" DROP CONSTRAINT "character_hotbar_type_ck";--> statement-breakpoint
ALTER TABLE "character_hotbar" ADD CONSTRAINT "character_hotbar_type_ck" CHECK ("character_hotbar"."type" in ('action', 'skill', 'empty', 'item'));