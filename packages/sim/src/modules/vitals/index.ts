/**
 * `vitals`: hit points, mana, death and respawn of players and mobs (docs/modules/vitals.md).
 * Gives players Health/Mana/CombatStats/Faction on `presence.player_entered`; `applyDamage` is the
 * only way to lower HP.
 */
import { BalanceSchema, ClassSchema, ItemSchema, ZoneSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { respawnCommand } from './commands';
import {
  CombatClock,
  CombatStats,
  Dead,
  Endless,
  Exposed,
  Faction,
  Foes,
  GearBonus,
  Health,
  Mana,
  OneHit,
  RegenCarry,
  RegenFactor,
  RegenPause,
  RegenSources,
  Rising,
  Shield,
  StatModifiers,
} from './components';
import { subscribeVitals } from './subscriptions';
import { shieldSystem } from './shield';
import { regenSystem } from './systems';

export { mayHelp, registerLoneGate, type LoneGate } from './aid';
export {
  CombatClock,
  CombatStats,
  Dead,
  Endless,
  Faction,
  GearBonus,
  Health,
  Mana,
  OneHit,
  RegenFactor,
  Rising,
  Shield,
  StatModifiers,
  type FactionId,
  type GearBonusComponent,
  type ShieldFrom,
  type ShieldHold,
} from './components';
export {
  applyDamage,
  applyHeal,
  applyStats,
  applyStatsInShare,
  effectiveCombatStats,
  exposedDamage,
  gearBonusOfEntity,
  hasOneHit,
  healFull,
  holdRegen,
  hpPercent,
  isAlive,
  isEndless,
  joinFaction,
  lethalHit,
  REGEN_FACTOR_RANGE,
  regenFactorOf,
  restoreVitals,
  sameShare,
  setEndless,
  setExposed,
  setGearBonus,
  setOneHit,
  setRegenFactor,
  setStatModifiers,
  spendMana,
  swallowDamage,
  takenDamage,
  withStatModifiers,
  type DamageResult,
  type HitOutcome,
  type RestoreResult,
  type StatsUpdate,
} from './api';
export {
  foesOf,
  hasFought,
  isFightOver,
  isFoughtOver,
  isInCombat,
  markInCombat,
  registerFightSource,
  type FightSource,
} from './fight';
export { registerDamageFactor, type DamageFactor } from './factor'; // P3
export { isBlowSwallowed, registerBlowSwallower, type BlowSwallower } from './swallow'; // P6
export { setShield, shieldHoldOf, shieldOf, soakOf, type ShieldMarks } from './shield';
export { VITALS_COMMANDS, VITALS_ERRORS, type RespawnPayload, type VitalsError } from './types';

export const vitalsModule: GameModule = {
  id: 'vitals',
  dependsOn: ['spatial', 'movement', 'presence'],
  contentSchemas: {
    zones: z.record(z.string(), ZoneSchema),
    classes: z.record(z.string(), ClassSchema),
    // M5: equipped item stats feed the derived stats at spawn (`gearBonusOf`).
    items: z.record(z.string(), ItemSchema),
    balance: z.looseObject({
      regen: BalanceSchema.shape.regen,
      xp_curve: BalanceSchema.shape.xp_curve,
      stats: BalanceSchema.shape.stats,
      combat: BalanceSchema.shape.combat,
    }),
  },
  components: [
    Health,
    Mana,
    Dead,
    CombatStats,
    Faction,
    Rising,
    CombatClock,
    RegenCarry,
    RegenFactor,
    Foes,
    RegenPause,
    GearBonus,
    RegenSources,
    StatModifiers,
    Endless,
    OneHit,
    Shield,
    Exposed,
  ],
  commands: [respawnCommand],
  systems: [shieldSystem, regenSystem],
  subscribe: subscribeVitals,
};
