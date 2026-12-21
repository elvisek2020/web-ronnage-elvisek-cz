import { defineComponent, type EntityId } from '../../core';

/** Hit points (M3). `hp` is an integer in 0..maxHp; 0 only together with `Dead`. Owned by `vitals`. */
export interface Health {
  hp: number;
  maxHp: number;
}
export const Health = defineComponent<Health>('vitals.health');

/** Mana (M3: players only; spent by skills in M4). Owned by `vitals`. */
export interface Mana {
  mp: number;
  maxMp: number;
}
export const Mana = defineComponent<Mana>('vitals.mana');

/** Present while the entity is dead (hp 0). Owned by `vitals`. */
export interface Dead {
  /** `clock.nowMs` of the death. */
  atMs: number;
  /** Entity that dealt the killing blow (may no longer exist). */
  killer: EntityId | null;
}
export const Dead = defineComponent<Dead>('vitals.dead');

/**
 * Combat numbers the `combat` module reads (M3). Written by `vitals` for players (M4:
 * `derivePlayerStats` from class, attributes and level; rewritten on level-up via `applyStats`)
 * and by `spawn` for mobs (mob `stats`) when the entity is created.
 */
export interface CombatStats {
  patk: number;
  pdef: number;
  /** Attacks per second. */
  atkSpeed: number;
  /** Metres. */
  attackRange: number;
  /**
   * Crit chance 0..1 (M4, players: `derivePlayerStats`). Absent (mobs) = `balance.combat.crit_chance`.
   */
  critChance?: number;
}
export const CombatStats = defineComponent<CombatStats>('vitals.combat_stats');

/** Side of an entity (M3): `combat` only lets different factions attack each other (no PvP yet). */
export type FactionId = 'player' | 'monster';
export interface Faction {
  id: FactionId;
}
export const Faction = defineComponent<Faction>('vitals.faction');

/**
 * Last time the entity dealt or took a hit (`markInCombat`, `applyDamage`); drives regeneration
 * (`balance.regen.out_of_combat_s`). Owned by `vitals`.
 */
export interface CombatClock {
  lastMs: number;
}
export const CombatClock = defineComponent<CombatClock>('vitals.combat_clock');

/** Fractional HP/MP regenerated but not applied yet (integers only in Health/Mana). Private. */
export interface RegenCarry {
  hp: number;
  mp: number;
}
export const RegenCarry = defineComponent<RegenCarry>('vitals.regen_carry');
