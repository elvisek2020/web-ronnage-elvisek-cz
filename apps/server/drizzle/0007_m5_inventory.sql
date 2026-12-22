CREATE TABLE "item_instance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"character_id" uuid NOT NULL,
	"item_id" text NOT NULL,
	"qty" integer NOT NULL,
	"slot" text NOT NULL,
	"created_reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_instance_qty_ck" CHECK ("item_instance"."qty" >= 1),
	CONSTRAINT "item_instance_slot_ck" CHECK ("item_instance"."slot" ~ '^(bag:(0|[1-9][0-9]?)|equip:(right_hand|left_hand|head|chest|legs|hands|feet)|tmp:.+)$')
);
--> statement-breakpoint
CREATE TABLE "item_ledger" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "item_ledger_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"tx_id" uuid NOT NULL,
	"character_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"op" text NOT NULL,
	"instance_id" uuid,
	"item_id" text,
	"qty_delta" integer DEFAULT 0 NOT NULL,
	"currency_delta" bigint DEFAULT 0 NOT NULL,
	"from_slot" text,
	"to_slot" text,
	"source_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_ledger_reason_ck" CHECK ("item_ledger"."reason" in ('loot', 'equip', 'unequip', 'move', 'destroy', 'use', 'gm_grant', 'starter_kit')),
	CONSTRAINT "item_ledger_op_ck" CHECK ("item_ledger"."op" in ('create', 'delete', 'qty', 'move', 'currency'))
);
--> statement-breakpoint
CREATE TABLE "loot_claim" (
	"loot_key" text PRIMARY KEY NOT NULL,
	"character_id" uuid NOT NULL,
	"tx_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "character" ADD COLUMN "currency" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "character" ADD COLUMN "inventory_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "character" ADD COLUMN "starter_kit_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "item_instance" ADD CONSTRAINT "item_instance_character_id_character_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."character"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "item_instance_character_slot_uq" ON "item_instance" USING btree ("character_id","slot");--> statement-breakpoint
CREATE INDEX "item_ledger_character_id_id_idx" ON "item_ledger" USING btree ("character_id","id");--> statement-breakpoint
CREATE INDEX "item_ledger_tx_id_idx" ON "item_ledger" USING btree ("tx_id");--> statement-breakpoint
CREATE INDEX "item_ledger_created_at_idx" ON "item_ledger" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "loot_claim_created_at_idx" ON "loot_claim" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "character" ADD CONSTRAINT "character_currency_ck" CHECK ("character"."currency" >= 0);--> statement-breakpoint
-- M5 (ADR 0027): item_ledger is append-only. Hand-written addition to the generated migration
-- (drizzle-kit does not model triggers; the snapshot stays valid).
CREATE FUNCTION "item_ledger_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'item_ledger is append-only (% refused)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "item_ledger_no_update_delete" BEFORE UPDATE OR DELETE ON "item_ledger" FOR EACH ROW EXECUTE FUNCTION "item_ledger_append_only"();--> statement-breakpoint
CREATE TRIGGER "item_ledger_no_truncate" BEFORE TRUNCATE ON "item_ledger" FOR EACH STATEMENT EXECUTE FUNCTION "item_ledger_append_only"();
