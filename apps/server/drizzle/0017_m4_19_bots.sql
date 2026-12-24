-- M4.19 (ADR 0064, docs/milestones/M4.19.md §6): bots of the server: `account.kind`, their slots, the standing
-- wish and the load tests. Additive for an older server: it ignores the tables and reads bot accounts as
-- ordinary ones nobody can sign in to (`password_hash` '!' is no argon2 hash).
CREATE TABLE "bot_control" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"life_on" boolean NOT NULL,
	"life_count" smallint NOT NULL,
	"life_hours" jsonb,
	"life_regions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"life_ends_at" timestamp with time zone,
	"changed_at" timestamp with time zone NOT NULL,
	"changed_by" text NOT NULL,
	CONSTRAINT "bot_control_one_row_ck" CHECK ("bot_control"."id" = 1),
	CONSTRAINT "bot_control_count_ck" CHECK ("bot_control"."life_count" between 0 and 50)
);
--> statement-breakpoint
CREATE TABLE "bot_load_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"started_by" text NOT NULL,
	"count" smallint NOT NULL,
	"minutes" smallint NOT NULL,
	"server_version" text NOT NULL,
	"budget_ms" double precision NOT NULL,
	"ended_at" timestamp with time zone,
	"outcome" text,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "bot_load_run_count_ck" CHECK ("bot_load_run"."count" between 1 and 50),
	CONSTRAINT "bot_load_run_minutes_ck" CHECK ("bot_load_run"."minutes" between 1 and 60),
	CONSTRAINT "bot_load_run_end_ck" CHECK (("bot_load_run"."ended_at" IS NULL) = ("bot_load_run"."outcome" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "bot_profile" (
	"slot" smallint PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"character_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bot_profile_account_id_uq" UNIQUE("account_id"),
	CONSTRAINT "bot_profile_character_id_uq" UNIQUE("character_id"),
	CONSTRAINT "bot_profile_slot_ck" CHECK ("bot_profile"."slot" between 0 and 49)
);
--> statement-breakpoint
ALTER TABLE "account" ADD COLUMN "kind" text DEFAULT 'player' NOT NULL;--> statement-breakpoint
ALTER TABLE "bot_profile" ADD CONSTRAINT "bot_profile_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bot_profile" ADD CONSTRAINT "bot_profile_character_id_character_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."character"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bot_load_run_one_open_idx" ON "bot_load_run" USING btree ((true)) WHERE "bot_load_run"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "bot_load_run_started_at_idx" ON "bot_load_run" USING btree ("started_at");--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_kind_ck" CHECK ("account"."kind" in ('player', 'bot'));--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_bot_ck" CHECK ("account"."kind" <> 'bot' or ("account"."role" = 'player' and "account"."password_hash" = '!'));