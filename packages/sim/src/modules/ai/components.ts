import { defineComponent, type EntityId } from '../../core';

/**
 * What a mob is doing (M3.md §5.6). `fleeing` = the short scare of a wounded mob (`ai.flee`, M7);
 * M4.13 (ADR 0046): it then turns back to its enemy (`engaged`), or walks home when it has none.
 */
export type BrainState = 'idle' | 'engaged' | 'returning' | 'fleeing';

/** Somebody who hit a mob, and the `clock.nowMs` of the last hit. */
export interface Attacker {
  entity: EntityId;
  atMs: number;
}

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
  /** Current enemy while engaged; while `fleeing` the last living attacker (M4.13). */
  enemy: EntityId | null;
  /** M7: while `fleeing`, the `clock.nowMs` at which the scare ends at the latest (0 otherwise). */
  fleeUntilMs: number;
  /**
   * M4.13: the one scare of this fight is used up. Cleared when a mob at full health is hit, i.e.
   * when a new fight starts.
   */
  scared: boolean;
  /** M4.13: `clock.nowMs` of the last damage from another living entity (−Infinity at spawn). */
  provokedAtMs: number;
  /**
   * M4.13: `clock.nowMs` of the mob's last own swing, or of the start of the fight (a hit or an aggro
   * at full health); −Infinity at spawn. Tells for how long it could not get at its enemy.
   */
  struckAtMs: number;
  /**
   * M4.13: deaf to hits until home: it gave up on a much weaker enemy it cannot get at (and healed), or it is strong and gave up
   * on a living enemy.
   */
  evading: boolean;
  /**
   * M6.4: who else hit the mob, without its enemy of that moment, and when: newest first, at most `OTHERS_MAX`. Whoever fights
   * beside a fallen player is the next enemy (`nextAttackers`): a strong mob does not go home and heal because one of a group died.
   */
  others: readonly Attacker[];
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

/** R2.2 (`ai.skill_gap_s`): a mob that has just used a skill, or had one broken, begins no other before `untilMs`. */
export interface SkillRest {
  untilMs: number;
}
export const SkillRest = defineComponent<SkillRest>('ai.skill_rest');
