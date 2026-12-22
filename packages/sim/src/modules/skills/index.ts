/**
 * `skills` (M7, ADR 0031, docs/modules/skills.md): data-driven active skills of players and mobs -
 * validation (class, level, MP, cooldown + GCD, target, range), cast time with interruption,
 * execution of the skill's effects (damage and heals directly, timed effects through `effects`,
 * taunt through `ai`). Players use `skills.use`, mobs `useSkill` from `ai`. Not persisted (the room
 * carries running cooldowns across a leave and rejoin via `skills.restore_cooldowns`).
 */
import { BalanceSchema, ClassSchema, MobSchema, SkillSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { restoreCooldownsCommand, useSkillCommand } from './commands';
import { Casting, SkillCooldowns } from './components';
import { subscribeSkills } from './subscriptions';
import { castSystem } from './systems';

export { Casting, SkillCooldowns } from './components';
export {
  cancelCast,
  castingOf,
  cooldownsOf,
  isSkillReady,
  knownSkillsOf,
  restoreCooldowns,
  useSkill,
} from './api';
export {
  SKILLS_COMMANDS,
  SKILLS_ERRORS,
  SKILLS_MODULE_ID,
  type CastEndReason,
  type CastState,
  type CooldownSnapshot,
  type RestoreCooldownsPayload,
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
  components: [SkillCooldowns, Casting],
  commands: [useSkillCommand, restoreCooldownsCommand],
  systems: [castSystem],
  subscribe: subscribeSkills,
};
