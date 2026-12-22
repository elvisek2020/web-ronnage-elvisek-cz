import type { EntityId, SimContext } from '../../core';
import { setRegenFactor } from '../vitals';
import { Sitting } from './components';
import type { SitChangeReason } from './types';

/**
 * The `rest` source of the multi-source regeneration factor (M7, ADR 0031 §5): sitting is one
 * factor, buffs (`effects`) another; `vitals` multiplies them.
 */
const REGEN_SOURCE = 'rest';

/**
 * Sits a player character down (M4.8.md §5.2 step 7, after the stops): adds `Sitting {sinceMs}`,
 * sets its regeneration factor source to `balance.regen.sit_factor` and emits `rest.sit_changed`
 * (`command`). Internal to `rest` (not exported from `index.ts`).
 */
export function sitDown(ctx: SimContext, entity: EntityId): void {
  const { world, clock, content, bus } = ctx;
  world.add(entity, Sitting, { sinceMs: clock.nowMs });
  setRegenFactor(ctx, entity, content.balance.regen.sit_factor, REGEN_SOURCE);
  bus.emit('rest.sit_changed', { entity, sitting: true, reason: 'command' });
}

/**
 * Stands a seated character up (M4.8.md §5.1): removes `Sitting`, removes its regeneration factor
 * source (factor 1) and emits exactly one `rest.sit_changed {sitting: false, reason}`. No-op (false) when the
 * entity does not exist or does not sit. Internal to `rest`.
 */
export function standUp(ctx: SimContext, entity: EntityId, reason: SitChangeReason): boolean {
  const { world, bus } = ctx;
  if (!world.exists(entity) || !world.has(entity, Sitting)) return false;
  world.remove(entity, Sitting);
  setRegenFactor(ctx, entity, 1, REGEN_SOURCE);
  bus.emit('rest.sit_changed', { entity, sitting: false, reason });
  return true;
}
