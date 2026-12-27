-- P1 „Moře se vrací“ (docs/milestones/T1.md, ADR 0095): `character_discovery.kind` takes a third kind, `find` = what the ebb left for a character
-- (one a day by `discovered_at`, the ids stand in `zone.tide.finds.ids`).
-- It only widens a check: no column, no backfill. The new check reads the table once and both ALTERs wait for a running backup, like 0018 to
-- 0021: never deploy during one.
-- An older server keeps working: it reads every kind that is no `waystone` as a landmark and the simulation drops ids that are no area. For that
-- the id of a find never equals an area or a waystone of the zone (`ZoneSchema` checks it). Its hall of fame counts the finds as places.
-- Rollback (manual, never needed for an older image): delete the rows of kind `find`, put the old check back and delete the row of this
-- migration from `drizzle.__drizzle_migrations` (or it never runs again). The finds are lost then.
ALTER TABLE "character_discovery" DROP CONSTRAINT "character_discovery_kind_ck";--> statement-breakpoint
ALTER TABLE "character_discovery" ADD CONSTRAINT "character_discovery_kind_ck" CHECK ("character_discovery"."kind" in ('waystone', 'landmark', 'find'));