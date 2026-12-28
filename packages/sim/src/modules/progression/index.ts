/**
 * `progression`: level, experience, skill points and the character sheet of players (M4,
 * docs/modules/progression.md). Kills (`spawn.mob_killed`) give the killer XP/SP with the
 * level-difference modifier; a level-up recomputes the derived stats and refills HP/MP.
 */
import { BalanceSchema, ClassSchema, MobSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { Body, Experience, Level, StatSheet } from './components';
import { Fighters } from './fighters';
import { stepCommand } from './step';
import { subscribeProgression } from './subscriptions';

export { Experience, Level, StatSheet } from './components';
export {
  bodyLevelOf,
  effectiveStatSheetOf,
  grantXp,
  ownVitalsOf,
  progressOf,
  spendSp,
  refreshStats,
  setXpFactor,
  statSheetOf,
  xpFactorOf,
  type GrantResult,
  type ProgressSnapshot,
} from './api';
export { fightersOf } from './fighters'; // P3
export { PROGRESSION_COMMANDS, PROGRESSION_MODULE_ID, type StepPayload } from './types';

export const progressionModule: GameModule = {
  id: 'progression',
  dependsOn: ['spatial', 'presence', 'vitals', 'spawn', 'party'],
  contentSchemas: {
    classes: z.record(z.string(), ClassSchema),
    mobs: z.record(z.string(), MobSchema),
    balance: z.looseObject({
      xp_curve: BalanceSchema.shape.xp_curve,
      progression: BalanceSchema.shape.progression,
      stats: BalanceSchema.shape.stats,
      combat: BalanceSchema.shape.combat,
    }),
  },
  components: [Level, Experience, StatSheet, Fighters, Body],
  commands: [stepCommand],
  systems: [],
  subscribe: subscribeProgression,
};
