import { defineComponent, type EntityId } from '../../core';

/** Selected target (M3; players via `combat.target`, mobs via `startAutoAttack`). Owned by `combat`. */
export interface Target {
  entity: EntityId;
}
export const Target = defineComponent<Target>('combat.target');

/** Present while the entity auto-attacks `target` (M3.md §5.4). Owned by `combat`. */
export interface AutoAttack {
  target: EntityId;
  /** Movement seq used for approach paths (from the `attack` message; 0 for mobs). */
  seq: number;
  /** Earliest `clock.nowMs` of the next approach re-plan. */
  repathAtMs: number;
  /** Goal of the last approach path (null = none planned yet). */
  goal: { x: number; z: number } | null;
}
export const AutoAttack = defineComponent<AutoAttack>('combat.auto_attack');

/**
 * Swing cooldown (M3). Survives the end of an auto-attack, so re-sending `attack` never swings
 * faster than `atkSpeed`. Owned by `combat`.
 */
export interface SwingTimer {
  /** `clock.nowMs` from which the next swing may happen. */
  readyAtMs: number;
}
export const SwingTimer = defineComponent<SwingTimer>('combat.swing_timer');
