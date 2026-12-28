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
  /** M4.18: id of the ground that killed it (`killer` null). */
  hazard?: string;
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
  /**
   * M7 (ADR 0031): magic attack / defence for skills (players: `derivePlayerStats`, mobs: content
   * `stats.matk`/`mdef`). Absent = 0.
   */
  matk?: number;
  mdef?: number;
}
export const CombatStats = defineComponent<CombatStats>('vitals.combat_stats');

/** Side of an entity (M3): `combat` only lets different factions attack each other (no PvP yet). */
export type FactionId = 'player' | 'monster';
export interface Faction {
  id: FactionId;
}
export const Faction = defineComponent<Faction>('vitals.faction');

/** On no side yet, but soon: the creature of a private fight in its prelude. Written only by `joinFaction`. */
export type Rising = Record<string, never>;
export const Rising = defineComponent<Rising>('vitals.rising');

/**
 * Last time the entity dealt or took a hit (`markInCombat`, `applyDamage`); drives regeneration
 * (`balance.regen.out_of_combat_s`). Owned by `vitals`.
 */
export interface CombatClock {
  lastMs: number;
}
export const CombatClock = defineComponent<CombatClock>('vitals.combat_clock');

/**
 * The creatures a player exchanged blows with within `balance.regen.out_of_combat_s`, and when (`markInCombat`). Private:
 * ./fight.ts asks it whether the fight is over.
 */
export interface Foes {
  list: { entity: EntityId; atMs: number }[];
}
export const Foes = defineComponent<Foes>('vitals.foes');

/**
 * M5 (docs/milestones/M5.md §4.2): summed bonuses of the equipped items (`gearBonusOf` of
 * @ronnage/shared). Written by `vitals` on spawn (from `presence.player_entered.inventory`) and by
 * `inventory` through `setGearBonus` when equipment changes; read by every `derivePlayerStats`
 * call (`vitals` spawn, `progression` spawn / level-up / `refreshStats`). Absent = no bonus.
 */
export interface GearBonusComponent {
  patk: number;
  pdef: number;
  matk: number;
  mdef: number;
  atkSpeedPct: number;
  maxHp: number;
  maxMp: number;
}
export const GearBonus = defineComponent<GearBonusComponent>('vitals.gear_bonus');

/**
 * M4.15 (docs/milestones/M4.15.md §6): staff test mode „nezranitelnost“: HP and MP stay at the
 * maximum (`applyDamage` still reports the hit, `spendMana` spends nothing). Written only through
 * `setEndless` (module `gm`), never persisted. Owned by `vitals`.
 */
export interface Endless {
  /** Module id that set it. */
  by: string;
}
export const Endless = defineComponent<Endless>('vitals.endless');

/**
 * M4.15: staff test mode „zabití jednou ranou“: every direct hit of this entity on a mob lands and
 * kills (`lethalHit`). Written only through `setOneHit` (module `gm`), never persisted.
 */
export interface OneHit {
  /** Module id that set it. */
  by: string;
}
export const OneHit = defineComponent<OneHit>('vitals.one_hit');

/** Fractional HP/MP regenerated but not applied yet (integers only in Health/Mana). Private. */
export interface RegenCarry {
  hp: number;
  mp: number;
}
export const RegenCarry = defineComponent<RegenCarry>('vitals.regen_carry');

/**
 * M4.8 (ADR 0025, docs/milestones/M4.8.md §5.3): multiplier of this entity's out-of-combat
 * regeneration (HP and MP). Absent = 1. Written only through `setRegenFactor`; the `rest` module
 * sets `balance.regen.sit_factor` while the character sits and removes it when it stands up.
 * Owned by `vitals`.
 */
export interface RegenFactor {
  factor: number;
}
export const RegenFactor = defineComponent<RegenFactor>('vitals.regen_factor');

/**
 * M7 (ADR 0031 §5): the factor of each source of `RegenFactor` (`rest` = sitting, `effects` =
 * buffs). `RegenFactor.factor` is their product in source-id order. Private to `vitals`; written
 * only through `setRegenFactor`.
 */
export interface RegenSources {
  bySource: Record<string, number>;
}
export const RegenSources = defineComponent<RegenSources>('vitals.regen_sources');

/**
 * M7 (ADR 0031 §4): multiplicative buff/debuff factors of the combat stats (1 = unchanged),
 * written only through `setStatModifiers` (module `effects`). `CombatStats` stays the base (class,
 * level, later equipment); readers that need the fighting numbers use `effectiveCombatStats`.
 * Absent = no modifiers. Owned by `vitals`.
 */
export interface StatModifiers {
  patk: number;
  pdef: number;
  matk: number;
  mdef: number;
  atkSpeed: number;
}
export const StatModifiers = defineComponent<StatModifiers>('vitals.stat_modifiers');

/**
 * M4.18 (docs/milestones/M4.18.md §2): `vitals.regen` skips the entity until then (after a burn). Owned by `vitals`.
 */
export interface RegenPause {
  untilMs: number;
}
export const RegenPause = defineComponent<RegenPause>('vitals.regen_pause');

/** R2.4: every blow takes `factor` times as much from the entity until then (a guardian on his knees). Written by `setExposed`. */
export interface Exposed {
  factor: number;
  untilMs: number;
}
export const Exposed = defineComponent<Exposed>('vitals.exposed');

/** R2.1: damage it still takes before the health does (integer > 0), until then. Written only by ./shield.ts, never persisted. */
export interface Shield {
  points: number;
  untilMs: number;
  /** R3: whoever strikes a whole mark into it staggers (`skills`). */
  holds?: ShieldHold;
  /** P6: who gave it and with what. Only a giver whose rule looks after his shields says so; then the events of the shield tell it on. */
  from?: ShieldFrom;
}
export interface ShieldFrom {
  readonly source: EntityId;
  readonly skillId: string;
}
/** R3 (`shield.holds` of a skill): who gave such a shield, with what, and for how long the marker staggers. */
export interface ShieldHold {
  readonly source: EntityId;
  readonly skillId: string;
  readonly index: number;
  readonly staggerMs: number;
}
export const Shield = defineComponent<Shield>('vitals.shield');
