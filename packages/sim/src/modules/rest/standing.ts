import type { EntityId, SimContext } from '../../core';
import { setMoveHold } from '../movement';
import { setRegenFactor } from '../vitals';
import { Sitting } from './components';
import type { SitChangeReason } from './types';

/**
 * The `rest` source of the multi-source regeneration factor (M7, ADR 0031 §5): sitting is one
 * factor, buffs (`effects`) another; `vitals` multiplies them.
 */
const REGEN_SOURCE = 'rest';

/**
 * M4.9 (ADR 0025 addendum "nejdřív vstát", docs/milestones/M4.9.md §4.2): the `rest` holder id in
 * the `movement` `MoveHold` set. While seated every own movement intent is refused (`held`) and
 * never stands the character up; every stand-up lifts the hold.
 */
export const REST_HOLD = 'rest';

/**
 * Sits a player character down (M4.8.md §5.2 step 7, after the stops): adds `Sitting {sinceMs}`,
 * sets its regeneration factor source to `balance.regen.sit_factor`, holds it in place (M4.9:
 * `setMoveHold(…, REST_HOLD, true)`) and emits `rest.sit_changed` (`command`). Internal to `rest`
 * (not exported from `index.ts`).
 */
export function sitDown(ctx: SimContext, entity: EntityId): void {
  const { world, clock, content, bus } = ctx;
  world.add(entity, Sitting, { sinceMs: clock.nowMs });
  setRegenFactor(ctx, entity, content.balance.regen.sit_factor, REGEN_SOURCE);
  setMoveHold(world, entity, REST_HOLD, true);
  bus.emit('rest.sit_changed', { entity, sitting: true, reason: 'command' });
}

/**
 * Stands a seated character up (M4.8.md §5.1): removes `Sitting`, removes its regeneration factor
 * source (factor 1), lifts the `rest` movement hold (M4.9; other holders stay) and emits exactly
 * one `rest.sit_changed {sitting: false, reason}`. No-op (false) when the entity does not exist or
 * does not sit. M4.17: exported for `travel.jump`, which takes a seated character along.
 */
export function standUp(ctx: SimContext, entity: EntityId, reason: SitChangeReason): boolean {
  const { world, bus } = ctx;
  if (!world.exists(entity) || !world.has(entity, Sitting)) return false;
  world.remove(entity, Sitting);
  setRegenFactor(ctx, entity, 1, REGEN_SOURCE);
  setMoveHold(world, entity, REST_HOLD, false);
  bus.emit('rest.sit_changed', { entity, sitting: false, reason });
  return true;
}
