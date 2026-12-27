/**
 * `progression`: level, experience, skill points and the character sheet of players (M4,
 * docs/modules/progression.md). Kills (`spawn.mob_killed`) give the killer XP/SP with the
 * level-difference modifier; a level-up recomputes the derived stats and refills HP/MP.
 */
import { BalanceSchema, ClassSchema, MobSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { Experience, Level, StatSheet } from './components';
import { Fighters } from './fighters';
import { subscribeProgression } from './subscriptions';

export { Experience, Level, StatSheet } from './components';
export {
  effectiveStatSheetOf,
  grantXp,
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
export { PROGRESSION_MODULE_ID } from './types';

export const progressionModule: GameModule = {
  id: 'progression',
  dependsOn: ['presence', 'vitals', 'spawn'],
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
  components: [Level, Experience, StatSheet, Fighters],
  commands: [],
  systems: [],
  subscribe: subscribeProgression,
};
