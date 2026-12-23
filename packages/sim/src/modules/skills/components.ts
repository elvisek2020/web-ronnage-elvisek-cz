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
  skillId: string;
  target: EntityId;
  startedMs: number;
  endsMs: number;
  seq: number;
  resumeAttack: EntityId | null;
}
export const Casting = defineComponent<Casting>('skills.casting');

/**
 * M4.16 (ADR 0031 addendum, docs/milestones/M4.16.md §S): present while a player walks into the range of
 * an `enemy` skill. `repathAtMs` / `goal` plan like `AutoAttack`; `resumeAttack` = the auto-attack the
 * walk stopped: after a refusal it goes on as it was, after the skill the character attacks `target`
 * instead (it stands there now); `untilMs` = the walk gives up. Owned by `skills`.
 */
export interface SkillApproach {
  skillId: string;
  target: EntityId;
  seq: number;
  untilMs: number;
  repathAtMs: number;
  goal: { x: number; z: number } | null;
  resumeAttack: EntityId | null;
}
export const SkillApproach = defineComponent<SkillApproach>('skills.approach');
