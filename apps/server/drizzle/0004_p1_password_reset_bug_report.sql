CREATE TABLE "bug_report" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"character_id" uuid,
	"category" text,
	"description" text NOT NULL,
	"client_version" text NOT NULL,
	"server_version" text NOT NULL,
	"zone_id" text,
	"pos_x" double precision,
	"pos_z" double precision,
	"user_agent" text,
	"viewport_width" integer,
	"viewport_height" integer,
	"client_errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status_changed_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "bug_report_status_ck" CHECK ("bug_report"."status" in ('new', 'seen', 'resolved'))
);
--> statement-breakpoint
CREATE TABLE "password_reset_token" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "bug_report" ADD CONSTRAINT "bug_report_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bug_report" ADD CONSTRAINT "bug_report_character_id_character_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."character"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_reset_token" ADD CONSTRAINT "password_reset_token_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bug_report_created_at_idx" ON "bug_report" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "bug_report_status_created_at_idx" ON "bug_report" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "bug_report_account_id_idx" ON "bug_report" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "password_reset_token_account_id_idx" ON "password_reset_token" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "password_reset_token_expires_at_idx" ON "password_reset_token" USING btree ("expires_at");