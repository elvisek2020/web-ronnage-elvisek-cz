/**
 * Game formulas. Pure functions parameterised by balance constants from content/balance.yaml —
 * never hard-code tuning numbers here (PRD §6).
 */
import type {
  BaseAttributes,
  CharacterClass,
  CombatRules,
  ConBand,
  ConBandRules,
  ProgressionRules,
  StatRules,
  XpCurve,
} from '@ronnage/content-schema';

function assertLevel(level: number, min: number, max: number): void {
  if (!Number.isInteger(level) || level < min || level > max) {
    throw new RangeError(`level must be an integer in ${min}..${max}, got ${level}`);
  }
}

/** XP needed to advance from `level` to `level + 1`: round(base * level^exponent). Throws outside 1..max_level-1. */
export function xpToNext(level: number, curve: XpCurve): number {
  assertLevel(level, 1, curve.max_level - 1);
  return Math.round(curve.base * level ** curve.exponent);
}

/** Table indexed by level (index 0 unused): `table[L] = xpToNext(L)` for L in 1..max_level-1. */
export function buildXpTable(curve: XpCurve): readonly number[] {
  const table = [0];
  for (let level = 1; level < curve.max_level; level++) table.push(xpToNext(level, curve));
  return table;
}

/** Total XP accumulated from level 1 needed to reach `level` (0 for level 1). Throws outside 1..max_level. */
export function totalXpForLevel(level: number, curve: XpCurve): number {
  assertLevel(level, 1, curve.max_level);
  let total = 0;
  for (let l = 1; l < level; l++) total += xpToNext(l, curve);
  return total;
}

/** Level reached with `totalXp` accumulated from level 1, capped at max_level. Throws on negative/non-finite XP. */
export function levelForTotalXp(totalXp: number, curve: XpCurve): number {
  if (!Number.isFinite(totalXp) || totalXp < 0) {
    throw new RangeError(`totalXp must be a finite number >= 0, got ${totalXp}`);
  }
  let level = 1;
  let remaining = totalXp;
  while (level < curve.max_level) {
    const needed = xpToNext(level, curve);
    if (remaining < needed) break;
    remaining -= needed;
    level++;
  }
  return level;
}

/** Uniform random numbers in [0, 1) for one swing, drawn by the sim in this order (M3). */
export interface AttackRolls {
  miss: number;
  crit: number;
  variance: number;
}

/** Outcome of one swing. `dmg` is 0 for a miss, otherwise an integer >= `min_damage`. */
export interface AttackOutcome {
  dmg: number;
  crit: boolean;
  miss: boolean;
}

/**
 * Physical auto-attack damage (M3, docs/milestones/M3.md §5.6):
 * - miss when `rolls.miss < miss_chance` (no damage, no crit);
 * - base = patk * K / (K + pdef) with K = `defense_constant`;
 * - variance factor = 1 + damage_variance * (2 * rolls.variance - 1);
 * - crit when `rolls.crit < crit_chance`: x `crit_multiplier`;
 * - dmg = max(min_damage, round(base * variance * crit)).
 */
export function resolveAttack(
  attacker: { patk: number },
  defender: { pdef: number },
  rolls: AttackRolls,
  rules: CombatRules,
): AttackOutcome {
  if (rolls.miss < rules.miss_chance) return { dmg: 0, crit: false, miss: true };
  const k = rules.defense_constant;
  const base = (Math.max(0, attacker.patk) * k) / (k + Math.max(0, defender.pdef));
  const variance = 1 + rules.damage_variance * (2 * rolls.variance - 1);
  const crit = rolls.crit < rules.crit_chance;
  const raw = base * variance * (crit ? rules.crit_multiplier : 1);
  return { dmg: Math.max(rules.min_damage, Math.round(raw)), crit, miss: false };
}

// ---------------------------------------------------------------------------------------------
// M4: levels, XP and derived player stats (docs/milestones/M4.md §4). Tests: W1.
// ---------------------------------------------------------------------------------------------

/** Saved/sent level made safe (M4): truncated, non-finite → 1, clamped to 1..maxLevel. */
export function clampLevel(level: number, maxLevel: number): number {
  if (!Number.isFinite(level)) return 1;
  return Math.min(maxLevel, Math.max(1, Math.trunc(level)));
}

/**
 * XP needed to advance from `level` to `level + 1` read from the stored table
 * (`balance.progression.xp_to_next[level - 1]`); 0 at or above `maxLevel` (the cap). Throws for a
 * level below 1, a non-integer level or a table shorter than `maxLevel - 1`.
 */
export function xpRequired(level: number, table: readonly number[], maxLevel: number): number {
  if (!Number.isInteger(level) || level < 1) {
    throw new RangeError(`level must be an integer >= 1, got ${level}`);
  }
  if (level >= maxLevel) return 0;
  const needed = table[level - 1];
  if (needed === undefined) throw new RangeError(`xp table has no entry for level ${level}`);
  return needed;
}

/**
 * XP/SP multiplier for a kill (M4): 1 while `playerLevel - mobLevel <= free_levels` (also for
 * higher mobs: no bonus), then `1 - penalty_per_level * (diff - free_levels)`, at least
 * `min_factor`.
 */
export function levelDiffXpFactor(
  playerLevel: number,
  mobLevel: number,
  rules: ProgressionRules['level_diff_xp'],
): number {
  const over = playerLevel - mobLevel - rules.free_levels;
  if (over <= 0) return 1;
  return Math.max(rules.min_factor, 1 - rules.penalty_per_level * over);
}

/** Reward of one kill after the level modifier: `floor(base * factor)` for XP and SP. */
export function killReward(
  base: { xp: number; sp: number },
  playerLevel: number,
  mobLevel: number,
  rules: ProgressionRules['level_diff_xp'],
): { xp: number; sp: number } {
  const factor = levelDiffXpFactor(playerLevel, mobLevel, rules);
  return { xp: Math.floor(base.xp * factor), sp: Math.floor(base.sp * factor) };
}

/** Result of adding XP within the level/xp model (xp = progress inside the current level). */
export interface XpAdvance {
  level: number;
  /** XP inside the new level: 0 <= xp < xpRequired(level); always 0 at the cap. */
  xp: number;
  /** Levels gained (0 when none). */
  gained: number;
}

/**
 * Adds `amount` XP (integer >= 0) to `level`/`xp` (M4): every time `xp >= xpRequired(level)` the
 * requirement is subtracted and the level rises (several levels at once possible); at `maxLevel`
 * the XP is dropped and `xp` is 0. Input level is clamped to 1..maxLevel.
 */
export function addXp(
  level: number,
  xp: number,
  amount: number,
  table: readonly number[],
  maxLevel: number,
): XpAdvance {
  const start = clampLevel(level, maxLevel);
  let current = start;
  let progress = Math.max(0, Math.floor(xp)) + Math.max(0, Math.floor(amount));
  while (current < maxLevel) {
    const needed = xpRequired(current, table, maxLevel);
    if (progress < needed) break;
    progress -= needed;
    current++;
  }
  if (current >= maxLevel) progress = 0;
  return { level: current, xp: progress, gained: current - start };
}

/** Every number the stats panel shows and the sim uses for a player (M4). */
export interface DerivedStats {
  maxHp: number;
  maxMp: number;
  patk: number;
  pdef: number;
  matk: number;
  mdef: number;
  /** Attacks per second (3 decimals). */
  atkSpeed: number;
  /** Metres (class value, unchanged by level). */
  attackRange: number;
  /** 0..1 (4 decimals). */
  critChance: number;
}

/** Class fields `derivePlayerStats` reads. */
export type StatClass = Pick<
  CharacterClass,
  'attributes' | 'base_hp' | 'base_mp' | 'hp_per_level' | 'mp_per_level' | 'combat' | 'growth'
>;

const round3 = (value: number): number => Math.round(value * 1000) / 1000;
const round4 = (value: number): number => Math.round(value * 10_000) / 10_000;

/**
 * Derived stats of a player of class `cls` at `level` (M4, M4.md §4.3). With L = level - 1 and
 * `f(attr, k) = max(0, 1 + (attr - attribute_base) * k)`:
 * - maxHp = max(1, round((base_hp + hp_per_level * L) * f(con, hp_per_con)))
 * - maxMp = round((base_mp + mp_per_level * L) * f(will, mp_per_will))
 * - patk/pdef/matk/mdef = round((combat.X + growth.X * L) * f(str|con|int|will, X_per_*))
 * - atkSpeed = round3(combat.atk_speed * f(dex, atk_speed_per_dex)), at least min_atk_speed
 * - critChance = round4(clamp(combat.crit_chance + (dex - attribute_base) * crit_per_dex, 0, crit_max))
 * - attackRange = combat.attack_range
 * With every attribute at `attribute_base` and level 1 the result equals the class base numbers
 * (M3 behaviour). `level` is truncated and clamped to >= 1.
 */
export function derivePlayerStats(
  cls: StatClass,
  level: number,
  rules: { stats: StatRules; combat: Pick<CombatRules, 'crit_chance'> },
): DerivedStats {
  const k = rules.stats;
  const a: BaseAttributes = cls.attributes;
  const steps = Math.max(1, Math.trunc(level)) - 1;
  const f = (attr: number, perPoint: number) =>
    Math.max(0, 1 + (attr - k.attribute_base) * perPoint);
  const grow = (base: number, perLevel: number, factor: number) =>
    Math.round((base + perLevel * steps) * factor);
  const crit = rules.combat.crit_chance + (a.dex - k.attribute_base) * k.crit_per_dex;
  return {
    maxHp: Math.max(1, grow(cls.base_hp, cls.hp_per_level, f(a.con, k.hp_per_con))),
    maxMp: grow(cls.base_mp, cls.mp_per_level, f(a.will, k.mp_per_will)),
    patk: grow(cls.combat.patk, cls.growth.patk, f(a.str, k.patk_per_str)),
    pdef: grow(cls.combat.pdef, cls.growth.pdef, f(a.con, k.pdef_per_con)),
    matk: grow(cls.combat.matk, cls.growth.matk, f(a.int, k.matk_per_int)),
    mdef: grow(cls.combat.mdef, cls.growth.mdef, f(a.will, k.mdef_per_will)),
    atkSpeed: Math.max(
      k.min_atk_speed,
      round3(cls.combat.atk_speed * f(a.dex, k.atk_speed_per_dex)),
    ),
    attackRange: cls.combat.attack_range,
    critChance: round4(Math.min(k.crit_max, Math.max(0, crit))),
  };
}

// --- M4.5: difficulty colour bands and named areas (docs/milestones/M4.5.md §5.5) -------------

/**
 * Difficulty band ("con colour") of a mob of level `mobLevel` seen by a player of level
 * `playerLevel`: by `mobLevel - playerLevel` against `balance.ui.con_bands` (`<= trivial_max`
 * trivial, `<= easy_max` easy, `<= even_max` even, `<= hard_max` hard, else deadly). Non-finite
 * levels count as equal levels (even). Pure.
 */
export function conBand(playerLevel: number, mobLevel: number, bands: ConBandRules): ConBand {
  const diff =
    Number.isFinite(playerLevel) && Number.isFinite(mobLevel)
      ? Math.round(mobLevel) - Math.round(playerLevel)
      : 0;
  if (diff <= bands.trivial_max) return 'trivial';
  if (diff <= bands.easy_max) return 'easy';
  if (diff <= bands.even_max) return 'even';
  if (diff <= bands.hard_max) return 'hard';
  return 'deadly';
}

/** Anything with an axis-aligned `rect` (zone areas from content or the client's world guide). */
export interface RectArea {
  rect: { x: number; z: number; width: number; depth: number };
}

/**
 * The first area in list order whose rectangle contains (x, z) (west/north edges inclusive,
 * east/south edges exclusive), or null. Content lists landmarks before the areas around them.
 */
export function areaAt<A extends RectArea>(areas: readonly A[], x: number, z: number): A | null {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  for (const area of areas) {
    const r = area.rect;
    if (x >= r.x && x < r.x + r.width && z >= r.z && z < r.z + r.depth) return area;
  }
  return null;
}
