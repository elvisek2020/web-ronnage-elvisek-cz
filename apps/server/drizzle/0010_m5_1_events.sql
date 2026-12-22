-- M5.1 events lite (ADR 0033, docs/milestones/M5.1.md §4.1): invasion / manual XP boost history
-- (event_run), the operator request queue of the `events` CLI (event_request) and the new ledger
-- reason `event_reward`. Additive only: an older server ignores both tables and never writes the
-- new reason. Rollback = drop both tables and restore the old item_ledger_reason_ck (manual).
CREATE TABLE "event_request" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "event_request_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"action" text NOT NULL,
	"event_id" text,
	"xp_factor" double precision,
	"requested_by" text NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"handled_at" timestamp with time zone,
	"result" text,
	CONSTRAINT "event_request_action_ck" CHECK ("event_request"."action" in ('start', 'stop', 'xp'))
);
--> statement-breakpoint
CREATE TABLE "event_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" text NOT NULL,
	"kind" text NOT NULL,
	"zone_id" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_by" text NOT NULL,
	"xp_factor" double precision,
	"ends_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"outcome" text,
	"ended_by" text,
	"waves_total" integer,
	"waves_cleared" integer,
	"contributors" integer,
	"rewarded" integer,
	CONSTRAINT "event_run_kind_ck" CHECK ("event_run"."kind" in ('invasion', 'xp_boost')),
	CONSTRAINT "event_run_outcome_ck" CHECK ("event_run"."outcome" IS NULL OR "event_run"."outcome" in ('success', 'failure', 'stopped', 'aborted'))
);
--> statement-breakpoint
ALTER TABLE "item_ledger" DROP CONSTRAINT "item_ledger_reason_ck";--> statement-breakpoint
CREATE INDEX "event_request_pending_idx" ON "event_request" USING btree ("id") WHERE "event_request"."handled_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "event_run_one_open_idx" ON "event_run" USING btree ("zone_id","kind") WHERE "event_run"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "event_run_started_at_idx" ON "event_run" USING btree ("started_at");--> statement-breakpoint
ALTER TABLE "item_ledger" ADD CONSTRAINT "item_ledger_reason_ck" CHECK ("item_ledger"."reason" in ('loot', 'equip', 'unequip', 'move', 'destroy', 'use', 'gm_grant', 'starter_kit', 'event_reward'));