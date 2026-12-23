-- M6 NPC shops (ADR 0050, docs/milestones/M6.md §10): the ledger check learns `shop_buy`,
-- `shop_sell`, `shop_buyback` and `quest_reward` (written by M6.1 only, so its migration does not
-- touch the check again). No table, no backfill; an older server never writes the new reasons.
-- Rollback (manual, only while no ledger row carries one of them): drop the constraint and add the
-- list of 0010_m5_1_events again.
ALTER TABLE "item_ledger" DROP CONSTRAINT "item_ledger_reason_ck";--> statement-breakpoint
ALTER TABLE "item_ledger" ADD CONSTRAINT "item_ledger_reason_ck" CHECK ("item_ledger"."reason" in ('loot', 'equip', 'unequip', 'move', 'destroy', 'use', 'gm_grant', 'starter_kit', 'event_reward', 'shop_buy', 'shop_sell', 'shop_buyback', 'quest_reward'));