/**
 * Command handlers of `loot` (docs/milestones/M5.md §4.3 lists the validation order). Both answer
 * `ok` when the drop was claimed (in range) or an approach walk started; the pickup itself is
 * confirmed later by `loot.picked_up` (after the DB commit) or refused by `loot.pickup_failed`.
 */
import { z } from 'zod';
import type { Command, CommandHandler, CommandResult, SimContext } from '../../core';
import { isBackgroundPending, isInventoryBusy, planGrant } from '../inventory';
import { LootDeferred } from './components';
import { dropInZone, nearestCandidates, pickUpDrop, resolvePicker, type Picker } from './pickup';
import { lootOf } from './api';
import { LOOT_COMMANDS, LOOT_ERRORS, type PickupNearestPayload, type PickupPayload } from './types';

const Seq = z.number().int().min(0).max(0xffff_ffff);
const PickupSchema = z.object({
  lootId: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  seq: Seq.optional(),
});
const PickupNearestSchema = z.object({ seq: Seq.optional() });

const fail = (reason: string): CommandResult => ({ ok: false, reason });

/**
 * M4.10 (ADR 0035 §7, review correctness-1): while only the automatic pickup's background mutation
 * is pending, a manual pickup waits as `LootDeferred` (answers `ok`) instead of failing as `busy`;
 * `loot.auto_pickup` runs it before claiming anything else. A second one while one waits is `busy`.
 */
function deferred(command: Command<unknown>, ctx: SimContext, picker: Picker): boolean {
  const { world } = ctx;
  if (!isBackgroundPending(world, picker.entity) || world.has(picker.entity, LootDeferred)) {
    return false;
  }
  world.add(picker.entity, LootDeferred, { type: command.type, payload: command.payload });
  return true;
}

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
    // M4.10: wait for a pending automatic claim instead of `busy`.
    if (deferred(command, ctx, picker)) return { ok: true };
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
    if (deferred(command, ctx, picker)) return { ok: true };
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
