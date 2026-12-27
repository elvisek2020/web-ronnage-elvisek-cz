-- G1 „Hrát jako host“ (docs/milestones/G1.md, ADR 0098): `account.kind` takes `guest` (no password, no staff role, no confirmed e-mail: `account_guest_ck`),
-- the link of a guest carries the address and the password hash it confirms (`claim_*`, both or neither), and `guest_control` is the door for guests
-- (one row like `bot_control`, no row = open).
-- Additive, no backfill. Both checks of `account` and the one of the links are proved against today's rows at once, the tables are small. The ALTERs and
-- the index wait for a running backup, like 0018 to 0023: never deploy during one.
-- An older server keeps working: a guest is to it an account with an unconfirmed e-mail and is refused with 4007. It may mail his placeholder address
-- (`…@guest.invalid`, nobody gets it), and the link of a guest answers 500 there, because `account_guest_ck` refuses to confirm him: nothing changes, the
-- link works again with the newer image.
-- Rollback (manual, never needed for an older image): ONLY while no account has the kind `guest` (removing one deletes his character, so rather let them
-- register or run out): put `account_kind_ck` of 0017 back, drop `account_guest_ck`, `account_guest_created_at_idx`, `email_verification_token_claim_ck`,
-- both `claim_*` columns and `guest_control`, and delete the row of this migration from `drizzle.__drizzle_migrations` (or it never runs again).
CREATE TABLE "guest_control" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"open" boolean NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"changed_by" text NOT NULL,
	CONSTRAINT "guest_control_one_row_ck" CHECK ("guest_control"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "account" DROP CONSTRAINT "account_kind_ck";--> statement-breakpoint
ALTER TABLE "email_verification_token" ADD COLUMN "claim_email" text;--> statement-breakpoint
ALTER TABLE "email_verification_token" ADD COLUMN "claim_password_hash" text;--> statement-breakpoint
CREATE INDEX "account_guest_created_at_idx" ON "account" USING btree ("created_at") WHERE "account"."kind" = 'guest';--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_guest_ck" CHECK ("account"."kind" <> 'guest' or ("account"."role" = 'player' and "account"."password_hash" = '!' and "account"."email_verified_at" is null));--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_kind_ck" CHECK ("account"."kind" in ('player', 'bot', 'guest'));--> statement-breakpoint
ALTER TABLE "email_verification_token" ADD CONSTRAINT "email_verification_token_claim_ck" CHECK (("email_verification_token"."claim_email" is null) = ("email_verification_token"."claim_password_hash" is null));