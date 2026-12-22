/**
 * `ai`: mob behaviour - wandering, aggro, fighting back, leash and reset (docs/modules/ai.md).
 * Moves mobs with `planMove` (movement) and fights with `startAutoAttack` (combat). M7: taunts,
 * pack calls, debuffs that engage, mob skills (`useSkill`) and fleeing at low HP.
 */
import { BalanceSchema, MobSchema, SkillSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import { Brain, March } from './components';
import { subscribeAi } from './subscriptions';
import { thinkSystem } from './systems';

export { Brain, type BrainState } from './components';
export { AI_THINK_SECTION, MARCH_ARRIVED_M } from './constants';
export { setMarchGoal } from './api';

export const aiModule: GameModule = {
  id: 'ai',
  // M7 (ADR 0031 §15): `effects` (debuffs engage idle mobs) and `skills` (taunt, mob skills).
  dependsOn: ['spatial', 'movement', 'vitals', 'combat', 'spawn', 'effects', 'skills'],
  contentSchemas: {
    mobs: z.record(z.string(), MobSchema),
    skills: z.record(z.string(), SkillSchema),
    balance: z.looseObject({ ai: BalanceSchema.shape.ai, skills: BalanceSchema.shape.skills }),
  },
  components: [Brain, March],
  systems: [thinkSystem],
  subscribe: subscribeAi,
};
