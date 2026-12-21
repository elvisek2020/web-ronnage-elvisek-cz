ALTER TABLE "account" ADD COLUMN "credentials_epoch" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "credentials_epoch" integer DEFAULT 0 NOT NULL;