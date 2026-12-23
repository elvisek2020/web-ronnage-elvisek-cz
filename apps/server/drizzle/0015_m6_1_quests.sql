-- M6.1 quests (ADR 0051, docs/milestones/M6.1.md §7.1): two new tables, nothing else is touched (the
-- ledger reason `quest_reward` came with 0014). Additive, no backfill: a character without rows simply
-- has an empty log. An older server ignores both tables.
CREATE TABLE "character_quest" (
	"character_id" uuid NOT NULL,
	"quest_id" text NOT NULL,
	"period" text DEFAULT '' NOT NULL,
	"stage" smallint DEFAULT 0 NOT NULL,
	"progress" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "character_quest_character_id_quest_id_pk" PRIMARY KEY("character_id","quest_id"),
	CONSTRAINT "character_quest_id_ck" CHECK (char_length("character_quest"."quest_id") between 3 and 64),
	CONSTRAINT "character_quest_period_ck" CHECK ("character_quest"."period" ~ '^(|\d{4}-\d{2}-\d{2})$'),
	CONSTRAINT "character_quest_stage_ck" CHECK ("character_quest"."stage" between 0 and 7)
);
--> statement-breakpoint
CREATE TABLE "character_quest_done" (
	"character_id" uuid NOT NULL,
	"quest_id" text NOT NULL,
	"period" text DEFAULT '' NOT NULL,
	"xp" integer NOT NULL,
	"sp" integer NOT NULL,
	"xp_applied" boolean DEFAULT false NOT NULL,
	"tx_id" uuid NOT NULL,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "character_quest_done_character_id_quest_id_period_pk" PRIMARY KEY("character_id","quest_id","period")
);
--> statement-breakpoint
ALTER TABLE "character_quest" ADD CONSTRAINT "character_quest_character_id_character_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."character"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_quest_done" ADD CONSTRAINT "character_quest_done_character_id_character_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."character"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "character_quest_done_unpaid_idx" ON "character_quest_done" USING btree ("character_id") WHERE not "character_quest_done"."xp_applied";
