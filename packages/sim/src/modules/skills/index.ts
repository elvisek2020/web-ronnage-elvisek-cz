/**
 * `skills` (M7, ADR 0031, docs/modules/skills.md): data-driven active skills of players and mobs -
 * validation (class, level, MP, cooldown + GCD, target, range), cast time with interruption,
 * execution of the skill's effects (damage and heals directly, timed effects through `effects`,
 * taunt through `ai`); M4.16: a player walks into the range of an `enemy` skill first. Players use `skills.use`, mobs `useSkill` from `ai`. Not persisted (the room
 * carries running cooldowns across a leave and rejoin via `skills.restore_cooldowns`).
 */
import { BalanceSchema, ClassSchema, MobSchema, SkillSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { restoreCooldownsCommand, useSkillCommand } from './commands';
import { Casting, SkillApproach, SkillCooldowns, SkillMemory, StepAside } from './components';
import { stepAsideSystem } from './step-aside';
import { subscribeSkills } from './subscriptions';
import { approachSystem, castSystem, trapsSystem } from './systems';

export { Casting, SkillApproach, SkillCooldowns, SkillMemory, StepAside } from './components';
/** R3, for scripts and tests: how many runes a blow with `per_rune` would find on somebody. */
export { runesOn } from './memory';
export { attackAfterCast, cancelCast, castingOf } from './casts';
export {
  cooldownsOf,
  isSkillReady,
  knownSkillsOf,
  restoreCooldowns,
  strikeFrom,
  targetRefusal,
  useSkill,
} from './api';
/** HN, PV1: a blow nobody casts (a thing that falls, the wave after a noise); for whoever leads a creature. */
export { applySkill } from './execute';
export { skillApproachOf } from './approach';
export { attackOnceClear } from './step-aside';
export {
  SKILLS_COMMANDS,
  SKILLS_ERRORS,
  SKILLS_MODULE_ID,
  type CastEndReason,
  type CastState,
  type CooldownSnapshot,
  type RestoreCooldownsPayload,
  type SkillApproachEnd,
  type SkillApproachState,
  type SkillsError,
  type UseSkillOptions,
  type UseSkillPayload,
} from './types';

export const skillsModule: GameModule = {
  id: 'skills',
  dependsOn: [
    'spatial',
    'movement',
    'presence',
    'vitals',
    'combat',
    'effects',
    'spawn',
    'progression',
    'marks',
    'branches', // R3
  ],
  contentSchemas: {
    skills: z.record(z.string(), SkillSchema),
    classes: z.record(z.string(), ClassSchema),
    mobs: z.record(z.string(), MobSchema),
    balance: z.looseObject({
      skills: BalanceSchema.shape.skills,
      combat: BalanceSchema.shape.combat,
      stats: BalanceSchema.shape.stats,
    }),
  },
  components: [SkillCooldowns, Casting, SkillApproach, StepAside, SkillMemory],
  commands: [useSkillCommand, restoreCooldownsCommand],
  systems: [approachSystem, castSystem, trapsSystem, stepAsideSystem],
  subscribe: subscribeSkills,
};
