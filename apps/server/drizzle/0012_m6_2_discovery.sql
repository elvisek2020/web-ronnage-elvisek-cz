CREATE TABLE "character_discovery" (
	"character_id" uuid NOT NULL,
	"zone_id" text NOT NULL,
	"kind" text NOT NULL,
	"ref_id" text NOT NULL,
	"discovered_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "character_discovery_character_id_zone_id_kind_ref_id_pk" PRIMARY KEY("character_id","zone_id","kind","ref_id"),
	CONSTRAINT "character_discovery_kind_ck" CHECK ("character_discovery"."kind" in ('waystone', 'landmark')),
	CONSTRAINT "character_discovery_ref_ck" CHECK (char_length("character_discovery"."ref_id") between 1 and 32)
);
--> statement-breakpoint
ALTER TABLE "character_discovery" ADD CONSTRAINT "character_discovery_character_id_character_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."character"("id") ON DELETE cascade ON UPDATE no action;