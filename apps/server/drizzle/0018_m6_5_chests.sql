-- M6.5 chests (ADR 0083, docs/milestones/M6.5.md §3.2): table `item_chest`; an `item_instance` belongs to a character OR to a
-- chest; a ledger row says by `chest_id` which side of a move it is (null = the character); three more ledger reasons.
-- Additive, no backfill: the new columns are nullable (instant), chests appear at the first opening.
-- `item_ledger_reason_ck` is NOT VALID on purpose: new rows are checked at once, the old ones satisfied the narrower list, so
-- the ever growing ledger is not checked again under a lock. The index on `item_ledger` still reads the table once and stores
-- nothing (all rows are null); the checks of `item_instance` read that table once. Nothing else runs meanwhile (the server
-- migrates before it listens) and since this release `migrate` has no time limit per statement (persistence/db.ts).
-- Measured on PostgreSQL 19 with made-up rows (25 December 2026): 200,000 things and 2 million ledger rows take 3 seconds.
-- An older server keeps working: it reads things by `character_id` and never writes the new reasons. What lies in chests is
-- out of reach until the newer image is back, nothing is lost; only its `inventory verify` would report false mismatches
-- and its `inventory economy` would list money that went into chests (tried with the code of release 20261224.1900).
-- Rollback (manual, never needed for an older image): ONLY while `item_chest` holds neither a thing nor money and no ledger
-- row has a reason `chest_*`: restore both checks from 0007 and 0014, drop "item_instance_owner_ck", both "chest_id" columns
-- and the table, set "item_instance"."character_id" NOT NULL.
CREATE TABLE "item_chest" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"character_id" uuid,
	"account_id" uuid,
	"revision" integer DEFAULT 0 NOT NULL,
	"currency" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_chest_character_id_uq" UNIQUE("character_id"),
	CONSTRAINT "item_chest_account_id_uq" UNIQUE("account_id"),
	CONSTRAINT "item_chest_owner_ck" CHECK (num_nonnulls("item_chest"."character_id", "item_chest"."account_id") = 1),
	CONSTRAINT "item_chest_currency_ck" CHECK ("item_chest"."currency" >= 0 and ("item_chest"."account_id" is not null or "item_chest"."currency" = 0))
);
--> statement-breakpoint
ALTER TABLE "item_instance" DROP CONSTRAINT "item_instance_slot_ck";--> statement-breakpoint
ALTER TABLE "item_ledger" DROP CONSTRAINT "item_ledger_reason_ck";--> statement-breakpoint
ALTER TABLE "item_instance" ALTER COLUMN "character_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "item_instance" ADD COLUMN "chest_id" uuid;--> statement-breakpoint
ALTER TABLE "item_ledger" ADD COLUMN "chest_id" uuid;--> statement-breakpoint
ALTER TABLE "item_chest" ADD CONSTRAINT "item_chest_character_id_character_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."character"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_chest" ADD CONSTRAINT "item_chest_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_instance" ADD CONSTRAINT "item_instance_chest_id_item_chest_id_fk" FOREIGN KEY ("chest_id") REFERENCES "public"."item_chest"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "item_instance_chest_slot_uq" ON "item_instance" USING btree ("chest_id","slot") WHERE "item_instance"."chest_id" is not null;--> statement-breakpoint
CREATE INDEX "item_ledger_chest_id_id_idx" ON "item_ledger" USING btree ("chest_id","id") WHERE "item_ledger"."chest_id" is not null;--> statement-breakpoint
ALTER TABLE "item_instance" ADD CONSTRAINT "item_instance_owner_ck" CHECK (("item_instance"."character_id" is not null and "item_instance"."chest_id" is null and "item_instance"."slot" !~ '^chest:') or ("item_instance"."character_id" is null and "item_instance"."chest_id" is not null and "item_instance"."slot" ~ '^(chest|tmp):'));--> statement-breakpoint
ALTER TABLE "item_instance" ADD CONSTRAINT "item_instance_slot_ck" CHECK ("item_instance"."slot" ~ '^(bag:(0|[1-9][0-9]?)|equip:(right_hand|left_hand|head|chest|legs|hands|feet)|chest:(0|[1-9][0-9]?)|tmp:.+)$');--> statement-breakpoint
ALTER TABLE "item_ledger" ADD CONSTRAINT "item_ledger_reason_ck" CHECK ("item_ledger"."reason" in ('loot', 'equip', 'unequip', 'move', 'destroy', 'use', 'gm_grant', 'starter_kit', 'event_reward', 'shop_buy', 'shop_sell', 'shop_buyback', 'quest_reward', 'chest_put', 'chest_take', 'chest_move')) NOT VALID;