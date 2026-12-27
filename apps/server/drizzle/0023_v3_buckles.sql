-- V3 „Sedm přezek“ (docs/milestones/V3.md, ADR 0097): table `character_buckle` = how many steps the buckle of a place has (no row = none), and one more
-- ledger reason, `temper` = the gold and the grains of a step.
-- Additive, no backfill. `item_ledger_reason_ck` is NOT VALID on purpose, like in 0018: new rows are checked at once, the old ones satisfied the narrower
-- list, so the ever growing ledger is not read again under a lock. The ALTERs wait for a running backup, like 0018 to 0022: never deploy during one.
-- An older server keeps working: it never reads the table and never writes the reason; buckles then add nothing, they are there again with the newer image.
-- Rollback (manual, never needed for an older image): ONLY while no ledger row has the reason `temper`: put the check of 0018 back; then drop the table and
-- delete the row of this migration from `drizzle.__drizzle_migrations` (or it never runs again). The buckles are lost then, the gold they cost too.
CREATE TABLE "character_buckle" (
	"character_id" uuid NOT NULL,
	"slot" text NOT NULL,
	"step" smallint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "character_buckle_character_id_slot_pk" PRIMARY KEY("character_id","slot"),
	CONSTRAINT "character_buckle_slot_ck" CHECK ("character_buckle"."slot" in ('right_hand', 'left_hand', 'head', 'chest', 'legs', 'hands', 'feet')),
	CONSTRAINT "character_buckle_step_ck" CHECK ("character_buckle"."step" between 1 and 9)
);
--> statement-breakpoint
ALTER TABLE "item_ledger" DROP CONSTRAINT "item_ledger_reason_ck";--> statement-breakpoint
ALTER TABLE "character_buckle" ADD CONSTRAINT "character_buckle_character_id_character_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."character"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_ledger" ADD CONSTRAINT "item_ledger_reason_ck" CHECK ("item_ledger"."reason" in ('loot', 'equip', 'unequip', 'move', 'destroy', 'use', 'gm_grant', 'starter_kit', 'event_reward', 'shop_buy', 'shop_sell', 'shop_buyback', 'quest_reward', 'chest_put', 'chest_take', 'chest_move', 'temper')) NOT VALID;