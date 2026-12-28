import { defineComponent, type EntityId } from '../../core';

/**
 * M7: cooldowns of an entity (players and mobs with skills). `gcdUntilMs` / `gcdTotalMs` = the
 * running global cooldown; `bySkill[skillId]` = when that skill is ready again and the full
 * length. Expired entries may stay (readers compare with `clock.nowMs`). Owned by `skills`.
 */
export interface SkillCooldowns {
  gcdUntilMs: number;
  gcdTotalMs: number;
  bySkill: Record<string, { readyAtMs: number; totalMs: number }>;
}
export const SkillCooldowns = defineComponent<SkillCooldowns>('skills.cooldowns');

/**
 * M7: present while the entity casts a skill with `cast_time_s > 0`. `resumeAttack` = the target
 * of the auto-attack that the cast stopped (resumed with `startAutoAttack` after a completed cast
 * when still valid; dropped on `combat.target_cleared`), null when none. Owned by `skills`.
 */
export interface Casting {
  /** What is cast; R3: of a changed button its form. */
  skillId: string;
  /** R3: the button it was pressed at. Its cooldown runs there, whatever lies on it by the time the cast lands. */
  place: string;
  target: EntityId;
  startedMs: number;
  endsMs: number;
  seq: number;
  resumeAttack: EntityId | null;
  /** R2.1: the mark on the ground (`marks`) that fills up with this cast; it lands even without `target`. */
  mark?: EntityId;
}
export const Casting = defineComponent<Casting>('skills.casting');

/**
 * M4.16 (ADR 0031 addendum, docs/milestones/M4.16.md §S): present while a player walks into the range of
 * an `enemy` skill. `repathAtMs` / `goal` plan like `AutoAttack`; `resumeAttack` = the auto-attack the
 * walk stopped: after a refusal it goes on as it was, after the skill the character attacks `target`
 * instead (it stands there now); `untilMs` = the walk gives up. Owned by `skills`.
 */
export interface SkillApproach {
  /** R3: the button (`place`), not what it is now. */
  skillId: string;
  target: EntityId;
  seq: number;
  untilMs: number;
  repathAtMs: number;
  goal: { x: number; z: number } | null;
  resumeAttack: EntityId | null;
}
export const SkillApproach = defineComponent<SkillApproach>('skills.approach');

/**
 * R2.1: a player who attacked `target` and began to walk inside `marks` (`skills.step_aside`): the attack goes on when he stands
 * again outside, not far from `from`. `seq` = the newest number of his walks and skills. Never persisted. Owned by `skills`.
 */
export interface StepAside {
  target: EntityId;
  marks: readonly EntityId[];
  seq: number;
  from: { x: number; z: number };
}
export const StepAside = defineComponent<StepAside>('skills.step_aside');

/**
 * R3 (docs/milestones/R3.md §4.1): what a skill of a branch looks back at. Kept only for a character that has such a skill now; old entries are
 * dropped with the next one. Never persisted. Owned by `skills`.
 */
export interface SkillMemory {
  /** What the own shield took and the character has not given back yet (`per_absorbed`). */
  readonly absorbed: readonly { readonly atMs: number; readonly points: number }[];
  /** The enemy struck last by magic, and when each skill hit it (`per_rune`). */
  readonly runes: {
    readonly target: EntityId;
    readonly atMs: Readonly<Record<string, number>>;
  } | null;
  /** P6 (`held_readies`): what the shield of the last press of this skill has taken from the own body; gone once it was enough. */
  readonly held?: { readonly skillId: string; readonly points: number } | undefined;
}
export const SkillMemory = defineComponent<SkillMemory>('skills.memory');
