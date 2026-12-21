CREATE TABLE "account_block" (
	"account_id" uuid NOT NULL,
	"blocked_account_id" uuid NOT NULL,
	"blocked_name" text NOT NULL,
	"blocked_name_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_block_account_id_blocked_account_id_pk" PRIMARY KEY("account_id","blocked_account_id"),
	CONSTRAINT "account_block_not_self_ck" CHECK ("account_block"."account_id" <> "account_block"."blocked_account_id")
);
--> statement-breakpoint
CREATE TABLE "account_sanction" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"created_by_account_id" uuid,
	"created_by_label" text NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by_label" text,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "account_sanction_kind_ck" CHECK ("account_sanction"."kind" in ('mute', 'ban'))
);
--> statement-breakpoint
CREATE TABLE "gm_audit" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "gm_audit_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source" text NOT NULL,
	"actor_account_id" uuid,
	"actor_label" text NOT NULL,
	"actor_role" text,
	"command" text NOT NULL,
	"target_account_id" uuid,
	"target_label" text,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"result" text NOT NULL,
	"applied" boolean DEFAULT false NOT NULL,
	CONSTRAINT "gm_audit_source_ck" CHECK ("gm_audit"."source" in ('game', 'cli'))
);
--> statement-breakpoint
CREATE TABLE "player_report" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reporter_account_id" uuid NOT NULL,
	"reporter_character_id" uuid,
	"target_account_id" uuid NOT NULL,
	"target_character_id" uuid,
	"target_name" text NOT NULL,
	"category" text NOT NULL,
	"note" text,
	"zone_id" text,
	"context" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" text,
	"resolution_note" text,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "player_report_status_ck" CHECK ("player_report"."status" in ('new', 'actioned', 'dismissed')),
	CONSTRAINT "player_report_category_ck" CHECK ("player_report"."category" in ('spam', 'harassment', 'hate', 'cheating', 'name', 'other'))
);
--> statement-breakpoint
ALTER TABLE "account" ADD COLUMN "role" text DEFAULT 'player' NOT NULL;--> statement-breakpoint
ALTER TABLE "account_block" ADD CONSTRAINT "account_block_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_block" ADD CONSTRAINT "account_block_blocked_account_id_account_id_fk" FOREIGN KEY ("blocked_account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_sanction" ADD CONSTRAINT "account_sanction_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_sanction" ADD CONSTRAINT "account_sanction_created_by_account_id_account_id_fk" FOREIGN KEY ("created_by_account_id") REFERENCES "public"."account"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_report" ADD CONSTRAINT "player_report_reporter_account_id_account_id_fk" FOREIGN KEY ("reporter_account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_report" ADD CONSTRAINT "player_report_reporter_character_id_character_id_fk" FOREIGN KEY ("reporter_character_id") REFERENCES "public"."character"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_report" ADD CONSTRAINT "player_report_target_account_id_account_id_fk" FOREIGN KEY ("target_account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_report" ADD CONSTRAINT "player_report_target_character_id_character_id_fk" FOREIGN KEY ("target_character_id") REFERENCES "public"."character"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_block_blocked_account_id_idx" ON "account_block" USING btree ("blocked_account_id");--> statement-breakpoint
CREATE INDEX "account_sanction_account_id_kind_idx" ON "account_sanction" USING btree ("account_id","kind");--> statement-breakpoint
CREATE INDEX "gm_audit_created_at_idx" ON "gm_audit" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "gm_audit_actor_account_id_idx" ON "gm_audit" USING btree ("actor_account_id");--> statement-breakpoint
CREATE INDEX "gm_audit_target_account_id_idx" ON "gm_audit" USING btree ("target_account_id");--> statement-breakpoint
CREATE INDEX "player_report_status_created_at_idx" ON "player_report" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "player_report_target_account_id_idx" ON "player_report" USING btree ("target_account_id");--> statement-breakpoint
CREATE INDEX "player_report_reporter_created_at_idx" ON "player_report" USING btree ("reporter_account_id","created_at");--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_role_ck" CHECK ("account"."role" in ('player', 'gm', 'admin'));--> statement-breakpoint
-- M4.7 (ADR 0024 §5): gm_audit is append-only. Hand-written addition to the generated migration
-- (drizzle-kit does not model triggers; the snapshot stays valid).
CREATE FUNCTION "gm_audit_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'gm_audit is append-only (% refused)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "gm_audit_no_update_delete" BEFORE UPDATE OR DELETE ON "gm_audit" FOR EACH ROW EXECUTE FUNCTION "gm_audit_append_only"();--> statement-breakpoint
CREATE TRIGGER "gm_audit_no_truncate" BEFORE TRUNCATE ON "gm_audit" FOR EACH STATEMENT EXECUTE FUNCTION "gm_audit_append_only"();
