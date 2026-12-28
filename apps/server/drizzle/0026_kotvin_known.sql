-- The waystone of Kotvín was known to everybody until 20261228.1200, so the server never wrote it down for anybody. From this release on a new
-- character finds it, or learns it with the letter of Matěj (`teaches` in content/quests/coast.yaml). Every character of today keeps it: one row each,
-- as if it had been found. No column, no lock but that of new rows; a row that is there already stays.
-- An older server ignores the row (it knows the stone by default). Rollback (manual, never needed for an older image): none.
INSERT INTO "character_discovery" ("character_id", "zone_id", "kind", "ref_id")
SELECT "id", 'zone.greenhollow', 'waystone', 'kotvin' FROM "character"
ON CONFLICT DO NOTHING;
