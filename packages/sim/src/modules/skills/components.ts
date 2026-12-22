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
