import { defineComponent, type EntityId } from '../../core';

/**
 * What a mob is doing (M3.md §5.6). M7: `fleeing` = running away at low HP (`ai.flee`), then
 * `returning`.
 */
export type BrainState = 'idle' | 'engaged' | 'returning' | 'fleeing';

/** Mob brain, added on `spawn.mob_spawned`. Owned by `ai`. */
export interface Brain {
  state: BrainState;
  /** Home point (= spawn point, from `Mob.homeX/homeZ`). */
  homeX: number;
  homeZ: number;
  /** Next `clock.nowMs` at which the mob thinks (staggered per mob). */
  nextThinkMs: number;
  /** Next `clock.nowMs` at which an idle mob may start a stroll. */
  nextWanderMs: number;
  /** Current enemy while engaged. */
  enemy: EntityId | null;
  /** M7: while `fleeing`, the `clock.nowMs` at which the flight ends at the latest (0 otherwise). */
  fleeUntilMs: number;
}
export const Brain = defineComponent<Brain>('ai.brain');

/**
 * M5.1 (docs/milestones/M5.1.md §6.3): march goal of an invasion mob (`setMarchGoal`). Module
 * internal: others use `setMarchGoal` only. Removed when the mob arrives (`MARCH_ARRIVED_M`).
 */
export interface March {
  x: number;
  z: number;
}
export const March = defineComponent<March>('ai.march');

/**
 * M6.2 (docs/milestones/M6.2.md §7.2, `balance.ai.dormancy`): marks an idle mob whose last think
 * was skipped because no living player was near (AOI cells). Module internal: others use
 * `isDormant` / `dormantMobCount`. Removed whenever the Brain is written by a decision or an
 * engagement (`writeBrain`), so a dormant mob never has an auto-attack target or a path.
 */
export interface Dormant {
  /** `clock.nowMs` of the first skipped think of this dormant stretch. */
  sinceMs: number;
}
export const Dormant = defineComponent<Dormant>('ai.dormant');
