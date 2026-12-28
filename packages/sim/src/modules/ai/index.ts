/**
 * `ai`: mob behaviour - wandering, aggro, fighting back, leash and reset (docs/modules/ai.md).
 * Moves mobs with `planMove` (movement) and fights with `startAutoAttack` (combat). M7: taunts,
 * pack calls, debuffs that engage, mob skills (`useSkill`) and fleeing at low HP. M6.2: idle mobs
 * far from every player sleep (`balance.ai.dormancy`).
 */
import { BalanceSchema, MobSchema, SkillSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import { Brain, Dormant, March, SkillRest } from './components';
import { subscribeAi } from './subscriptions';
import { thinkSystem } from './systems';

export { Brain, type BrainState } from './components';
export { AI_THINK_SECTION, MARCH_ARRIVED_M } from './constants';
export { dormantMobCount, isDormant, letGoOf, setMarchGoal } from './api';

export const aiModule: GameModule = {
  id: 'ai',
  // M7 (ADR 0031 §15): `effects` (debuffs engage idle mobs) and `skills` (taunt, mob skills).
  // M4.13: `progression` (the level of the enemy decides whether a mob evades).
  dependsOn: [
    'spatial',
    'presence',
    'movement',
    'vitals',
    'combat',
    'spawn',
    'effects',
    'progression',
    'skills',
    'lamps', // P3: a creature leaves out a skill they quiet
  ],
  contentSchemas: {
    mobs: z.record(z.string(), MobSchema),
    skills: z.record(z.string(), SkillSchema),
    balance: z.looseObject({
      ai: BalanceSchema.shape.ai,
      skills: BalanceSchema.shape.skills,
      // M6.2: dormancy works in AOI cells.
      aoi: BalanceSchema.shape.aoi,
    }),
  },
  components: [Brain, March, Dormant, SkillRest],
  systems: [thinkSystem],
  subscribe: subscribeAi,
};
