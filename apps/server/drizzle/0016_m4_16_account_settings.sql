-- M4.16 (ADR 0055, ADR 0056, docs/milestones/M4.16.md): settings of the account, the measurement in a bug
-- report, and one backfill: the DEFAULT action bar no longer holds "sit" on slot 2 (the skills move up).
-- A character without rows has always been shown the default, so the bar such a character sees today is
-- stored here once; only characters created later get the new default. Additive for an older server.
CREATE TABLE "account_setting" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "account_setting_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" uuid NOT NULL,
	"character_id" uuid,
	"section" text NOT NULL,
	"format" integer NOT NULL,
	"data" jsonb NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_setting_section_uq" UNIQUE NULLS NOT DISTINCT("account_id","character_id","section"),
	CONSTRAINT "account_setting_section_ck" CHECK (char_length("account_setting"."section") between 1 and 32),
	CONSTRAINT "account_setting_format_ck" CHECK ("account_setting"."format" >= 1),
	CONSTRAINT "account_setting_data_ck" CHECK (jsonb_typeof("account_setting"."data") = 'object')
);
--> statement-breakpoint
ALTER TABLE "bug_report" ADD COLUMN "performance" text;--> statement-breakpoint
ALTER TABLE "account_setting" ADD CONSTRAINT "account_setting_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_setting" ADD CONSTRAINT "account_setting_character_id_character_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."character"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_setting_character_idx" ON "account_setting" USING btree ("character_id");--> statement-breakpoint
INSERT INTO "character_hotbar" ("character_id", "slot", "type", "ref")
SELECT c."id", d."slot", d."type", d."ref"
FROM "character" c
JOIN (VALUES
  ('class.warden', 0::smallint, 'action', 'attack'),
  ('class.warden', 1::smallint, 'action', 'sit'),
  ('class.warden', 2::smallint, 'skill', 'skill.heavy_blow'),
  ('class.warden', 3::smallint, 'skill', 'skill.iron_skin'),
  ('class.warden', 4::smallint, 'skill', 'skill.battle_cry'),
  ('class.warden', 5::smallint, 'skill', 'skill.hamstring'),
  ('class.warden', 6::smallint, 'skill', 'skill.second_wind'),
  ('class.warden', 7::smallint, 'empty', ''),
  ('class.warden', 8::smallint, 'empty', ''),
  ('class.warden', 9::smallint, 'empty', ''),
  ('class.rune_mage', 0::smallint, 'action', 'attack'),
  ('class.rune_mage', 1::smallint, 'action', 'sit'),
  ('class.rune_mage', 2::smallint, 'skill', 'skill.spark_rune'),
  ('class.rune_mage', 3::smallint, 'skill', 'skill.ward_rune'),
  ('class.rune_mage', 4::smallint, 'skill', 'skill.frost_rune'),
  ('class.rune_mage', 5::smallint, 'skill', 'skill.mending_rune'),
  ('class.rune_mage', 6::smallint, 'skill', 'skill.rune_burst'),
  ('class.rune_mage', 7::smallint, 'empty', ''),
  ('class.rune_mage', 8::smallint, 'empty', ''),
  ('class.rune_mage', 9::smallint, 'empty', '')
) AS d("class_id", "slot", "type", "ref") ON d."class_id" = c."class_id"
WHERE c."deleted_at" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "character_hotbar" h WHERE h."character_id" = c."id");
