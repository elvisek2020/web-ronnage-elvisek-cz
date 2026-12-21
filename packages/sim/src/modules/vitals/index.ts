/**
 * `vitals`: hit points, mana, death and respawn of players and mobs (docs/modules/vitals.md).
 * Gives players Health/Mana/CombatStats/Faction on `presence.player_entered`; `applyDamage` is the
 * only way to lower HP.
 */
import { BalanceSchema, ClassSchema, ZoneSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { respawnCommand } from './commands';
import { CombatClock, CombatStats, Dead, Faction, Health, Mana, RegenCarry } from './components';
import { subscribeVitals } from './subscriptions';
import { regenSystem } from './systems';

export {
  CombatClock,
  CombatStats,
  Dead,
  Faction,
  Health,
  Mana,
  type FactionId,
} from './components';
export {
  applyDamage,
  applyStats,
  healFull,
  hpPercent,
  isAlive,
  isInCombat,
  markInCombat,
  type DamageResult,
  type StatsUpdate,
} from './api';
export { VITALS_COMMANDS, VITALS_ERRORS, type RespawnPayload, type VitalsError } from './types';

export const vitalsModule: GameModule = {
  id: 'vitals',
  dependsOn: ['spatial', 'movement', 'presence'],
  contentSchemas: {
    zones: z.record(z.string(), ZoneSchema),
    classes: z.record(z.string(), ClassSchema),
    balance: z.looseObject({
      regen: BalanceSchema.shape.regen,
      xp_curve: BalanceSchema.shape.xp_curve,
      stats: BalanceSchema.shape.stats,
      combat: BalanceSchema.shape.combat,
    }),
  },
  components: [Health, Mana, Dead, CombatStats, Faction, CombatClock, RegenCarry],
  commands: [respawnCommand],
  systems: [regenSystem],
  subscribe: subscribeVitals,
};
