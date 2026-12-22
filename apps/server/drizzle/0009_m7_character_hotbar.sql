CREATE TABLE "character_hotbar" (
	"character_id" uuid NOT NULL,
	"slot" smallint NOT NULL,
	"type" text NOT NULL,
	"ref" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "character_hotbar_character_id_slot_pk" PRIMARY KEY("character_id","slot"),
	CONSTRAINT "character_hotbar_slot_ck" CHECK ("character_hotbar"."slot" >= 0 and "character_hotbar"."slot" < 12),
	CONSTRAINT "character_hotbar_type_ck" CHECK ("character_hotbar"."type" in ('action', 'skill', 'empty'))
);
--> statement-breakpoint
ALTER TABLE "character_hotbar" ADD CONSTRAINT "character_hotbar_character_id_character_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."character"("id") ON DELETE cascade ON UPDATE no action;