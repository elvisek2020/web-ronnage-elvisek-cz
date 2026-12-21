-- M1: characters + refresh-token families. M0 never wrote sessions, but clear the table anyway so
-- the NOT NULL family_id column can be added to any existing database (sessions are disposable).
DELETE FROM "session";--> statement-breakpoint
CREATE TABLE "character" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"class_id" text NOT NULL,
	"level" integer DEFAULT 1 NOT NULL,
	"xp" bigint DEFAULT 0 NOT NULL,
	"sp" bigint DEFAULT 0 NOT NULL,
	"zone_id" text NOT NULL,
	"x" double precision NOT NULL,
	"z" double precision NOT NULL,
	"heading" double precision DEFAULT 0 NOT NULL,
	"hp" integer NOT NULL,
	"mp" integer NOT NULL,
	"karma" integer DEFAULT 0 NOT NULL,
	"pk_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "family_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "rotated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "character" ADD CONSTRAINT "character_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "character_name_key_uq" ON "character" USING btree ("name_key");--> statement-breakpoint
CREATE INDEX "character_account_id_idx" ON "character" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "session_family_id_idx" ON "session" USING btree ("family_id");