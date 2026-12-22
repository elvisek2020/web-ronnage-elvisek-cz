-- P1.2 (ADR 0026). Hand-edited after the merge with M5 (docs/CONTRACTS.md "Migration order after
-- the M5 merge"): every statement is IF NOT EXISTS, because the journal moved this migration after
-- 0007_m5_inventory and a database that applied the earlier P1.2-only 0008 runs it once more.
CREATE TABLE IF NOT EXISTS "maintenance_window" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shutdown_at" timestamp with time zone NOT NULL,
	"reason" text,
	"announced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"announced_by" text NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" text,
	"completed_at" timestamp with time zone,
	CONSTRAINT "maintenance_window_reason_ck" CHECK ("maintenance_window"."reason" IS NULL OR "maintenance_window"."reason" in ('update', 'fix', 'database', 'hardware'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "telemetry_heat" (
	"zone_id" text NOT NULL,
	"bucket_start" timestamp with time zone NOT NULL,
	"cell_x" smallint NOT NULL,
	"cell_z" smallint NOT NULL,
	"samples" integer NOT NULL,
	CONSTRAINT "telemetry_heat_zone_id_bucket_start_cell_x_cell_z_pk" PRIMARY KEY("zone_id","bucket_start","cell_x","cell_z"),
	CONSTRAINT "telemetry_heat_samples_ck" CHECK ("telemetry_heat"."samples" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "maintenance_window_one_open_idx" ON "maintenance_window" USING btree ((true)) WHERE "maintenance_window"."cancelled_at" IS NULL AND "maintenance_window"."completed_at" IS NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_window_announced_at_idx" ON "maintenance_window" USING btree ("announced_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "telemetry_heat_bucket_start_idx" ON "telemetry_heat" USING btree ("bucket_start");