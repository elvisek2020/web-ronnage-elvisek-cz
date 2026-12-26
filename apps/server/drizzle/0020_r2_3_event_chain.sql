-- R2.3 chains of events (docs/milestones/R2.md part "R2.3", docs/modules/events.md): table `event_chain` (where a chain is, one
-- row per zone and chain), `event_run` takes the kind `chain` with one row per step and a nullable column for its id.
-- Additive, no backfill: the new column is nullable (instant), the wider check reads the small table `event_run` once. The two
-- ALTERs of `event_run` wait for a running backup, like 0018 and 0019: never deploy during one.
-- An older server keeps working: it never looks at `event_chain` and names its own columns of `event_run`. One trap is closed by
-- the rows themselves: at its start it takes every OPEN row that is no invasion for a manual XP boost. Rows of the kind `chain`
-- therefore always have `ends_at` = `started_at`, and such a "boost" is over: the older server closes the row as expired and
-- nothing else happens. A contract for a chain is left out of the quest log like any quest the content does not know, its row stays.
-- Back on the newer image the chain goes on from its row (older than `resume.max_age_s` = it rests).
-- Rollback (manual, never needed for an older image): delete the rows of `event_run` with kind 'chain', restore the old check
-- (kind in ('invasion', 'xp_boost')), drop the column "step" and the table "event_chain", and delete the row of this
-- migration from `drizzle.__drizzle_migrations` (or it never runs again). Nothing refers to them; what was paid stays in the
-- ledger and in `loot_claim`.
CREATE TABLE "event_chain" (
	"zone_id" text NOT NULL,
	"chain_id" text NOT NULL,
	"step" text,
	"aftermath" text,
	"aftermath_until" timestamp with time zone,
	"next_at" timestamp with time zone,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "event_chain_pk" PRIMARY KEY("zone_id","chain_id"),
	CONSTRAINT "event_chain_aftermath_ck" CHECK (("event_chain"."aftermath" IS NULL) = ("event_chain"."aftermath_until" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "event_run" DROP CONSTRAINT "event_run_kind_ck";--> statement-breakpoint
ALTER TABLE "event_run" ADD COLUMN "step" text;--> statement-breakpoint
ALTER TABLE "event_run" ADD CONSTRAINT "event_run_kind_ck" CHECK ("event_run"."kind" in ('invasion', 'xp_boost', 'chain'));