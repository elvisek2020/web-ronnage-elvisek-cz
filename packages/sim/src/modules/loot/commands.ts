/**
 * Command handlers of `loot` (docs/milestones/M5.md §4.3 lists the validation order). Both answer
 * `ok` when the drop was claimed (in range) or an approach walk started; the pickup itself is
 * confirmed later by `loot.picked_up` (after the DB commit) or refused by `loot.pickup_failed`.
 */
import { z } from 'zod';
import type { CommandHandler, CommandResult } from '../../core';
import { isInventoryBusy, planGrant } from '../inventory';
import { dropInZone, nearestCandidates, pickUpDrop, resolvePicker } from './pickup';
import { lootOf } from './api';
import { LOOT_COMMANDS, LOOT_ERRORS, type PickupNearestPayload, type PickupPayload } from './types';

const Seq = z.number().int().min(0).max(0xffff_ffff);
const PickupSchema = z.object({
  lootId: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  seq: Seq.optional(),
});
const PickupNearestSchema = z.object({ seq: Seq.optional() });

const fail = (reason: string): CommandResult => ({ ok: false, reason });

export const pickupCommand: CommandHandler<PickupPayload> = {
  type: LOOT_COMMANDS.pickup,
  handle(command, ctx) {
    // 1. payload, actor, dead
    const parsed = PickupSchema.safeParse(command.payload);
    if (!parsed.success) return fail(LOOT_ERRORS.invalid_payload);
    const picker = resolvePicker(ctx, command.actor);
    if (typeof picker === 'string') return fail(picker);
    const { lootId, seq = 0 } = parsed.data;
    // 2. the drop in the picker's zone
    const loot = dropInZone(ctx, picker, lootId);
    if (!loot) return fail(LOOT_ERRORS.not_found);
    // 3.–9.
    return pickUpDrop(ctx, picker, lootId, loot, { seq, approach: true });
  },
};

export const pickupNearestCommand: CommandHandler<PickupNearestPayload> = {
  type: LOOT_COMMANDS.pickupNearest,
  handle(command, ctx) {
    const parsed = PickupNearestSchema.safeParse(command.payload);
    if (!parsed.success) return fail(LOOT_ERRORS.invalid_payload);
    const picker = resolvePicker(ctx, command.actor);
    if (typeof picker === 'string') return fail(picker);
    const seq = parsed.data.seq ?? 0;
    const candidates = nearestCandidates(ctx, picker);
    if (candidates.length === 0) return fail(LOOT_ERRORS.nothing_nearby);
    if (isInventoryBusy(ctx.world, picker.entity)) return fail(LOOT_ERRORS.busy);
    for (const lootId of candidates) {
      const loot = lootOf(ctx.world, lootId);
      if (!loot) continue;
      if (!planGrant(ctx, picker.entity, [{ itemId: loot.itemId, qty: loot.qty }])) continue;
      // The first candidate that fits continues at step 7 (claim) or 8 (approach).
      return pickUpDrop(ctx, picker, lootId, loot, { seq, approach: true });
    }
    return fail(LOOT_ERRORS.inventory_full);
  },
};
