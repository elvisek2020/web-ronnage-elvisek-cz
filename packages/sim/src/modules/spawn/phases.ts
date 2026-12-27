/** P3 (docs/milestones/T2.md §7.1): creatures that come with a phase of the tide and leave with another one (`ZoneSpawn.phase`). */
import { TIDE_PHASES, type SpawnPhase } from '@ronnage/content-schema';
import { isBetweenPhases, type TideNow } from '@ronnage/shared';
import type { SimContext } from '../../core';
import { isInCombat } from '../vitals';
import { removeMob } from './api';
import { spawnSlot } from './slots';
import type { Slot } from './state';

/** @internal The sea of a zone in this tick, asked once. */
export type SeaOf = (zoneId: string) => TideNow | null;

/** Number of the tide in which the window that is open now has opened: one that reaches over low water opened in the tide before. */
function openedIn({ from }: SpawnPhase, { phase, tide }: TideNow): number {
  return TIDE_PHASES.indexOf(phase) >= TIDE_PHASES.indexOf(from) ? tide : tide - 1;
}

/**
 * @internal One tick of a slot with a phase. It brings its creature once a tide, whatever becomes of it (`respawn_s` does not count); a start of the zone
 * between the two phases brings it at once, a clock that jumps back brings nobody twice. When its time is over it goes, out of a fight as soon as
 * that one ends. Without a sea there is nobody.
 */
export function followTide(
  ctx: SimContext,
  slot: Slot,
  phase: SpawnPhase,
  seaOf: SeaOf,
  isHeld: boolean,
): void {
  const now = seaOf(slot.zoneId);
  const tide = now && isBetweenPhases(now.phase, phase) ? openedIn(phase, now) : null;
  if (slot.entity !== null) {
    // Whoever is still here when the next window opens (a long fight, a jump of the clock) is the one of that tide as well.
    if (tide !== null) slot.broughtTide = Math.max(tide, slot.broughtTide ?? tide);
    else if (!isInCombat(ctx, slot.entity)) removeMob(ctx, slot.entity);
    return;
  }
  if (tide === null || isHeld || tide <= (slot.broughtTide ?? -Infinity)) return;
  if (slot.respawnAtMs !== null && ctx.clock.nowMs < slot.respawnAtMs) return;
  if (spawnSlot(ctx, slot)) slot.broughtTide = tide;
}
