import { defineComponent, type EntityId } from '../../core';

/** What a mob is doing (M3.md §5.6). */
export type BrainState = 'idle' | 'engaged' | 'returning';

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
}
export const Brain = defineComponent<Brain>('ai.brain');
