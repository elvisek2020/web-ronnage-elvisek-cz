/**
 * M7 (ADR 0031, docs/milestones/M7.md §5): skill formulas and effect modifiers. Pure, all
 * numbers from content/balance.yaml (`combat`, `skills`). Kept out of formulas.ts on purpose:
 * `derivePlayerStats` is NOT changed by M7 (M5 adds equipment there); buffs and debuffs are a
 * separate layer applied on top of the derived stats with `applyModifiers`.
 *
 * FINAL CONTRACT (designer): signatures and the formulas in the comments. Tests: writer W1
 * (`skills.test.ts`).
 */
import {
  MODIFIER_FACTOR_BOUNDS,
  type CombatRules,
  type DamageSchool,
  type ModifierStat,
  type SkillRules,
} from '@ronnage/content-schema';
import type { AttackOutcome, AttackRolls } from './formulas';

/** Composed multiplicative factors of all active modifiers of one entity (1 = unchanged). */
export interface StatFactors {
  patk: number;
  pdef: number;
  matk: number;
  mdef: number;
  atkSpeed: number;
  moveSpeed: number;
  regen: number;
}

export const NEUTRAL_FACTORS: Readonly<StatFactors> = Object.freeze({
  patk: 1,
  pdef: 1,
  matk: 1,
  mdef: 1,
  atkSpeed: 1,
  moveSpeed: 1,
  regen: 1,
});

const FACTOR_KEY: Readonly<Record<ModifierStat, keyof StatFactors>> = {
  patk: 'patk',
  pdef: 'pdef',
  matk: 'matk',
  mdef: 'mdef',
  atk_speed: 'atkSpeed',
  move_speed: 'moveSpeed',
  regen: 'regen',
};

function boundsOf(stat: ModifierStat): { min: number; max: number } {
  if (stat === 'regen') return MODIFIER_FACTOR_BOUNDS.regen;
  if (stat === 'move_speed') return MODIFIER_FACTOR_BOUNDS.move_speed;
  return MODIFIER_FACTOR_BOUNDS;
}

/**
 * Composes modifiers into per-stat factors: the product of every factor of a stat (list order),
 * then clamped to that stat's `MODIFIER_FACTOR_BOUNDS` (so stacking never leaves the range a single
 * content modifier may have). Non-finite or non-positive factors are ignored. Pure.
 */
export function composeModifiers(
  modifiers: readonly { stat: ModifierStat; factor: number }[],
): StatFactors {
  const out: StatFactors = { ...NEUTRAL_FACTORS };
  const touched = new Set<ModifierStat>();
  for (const { stat, factor } of modifiers) {
    if (!Number.isFinite(factor) || factor <= 0 || !Object.hasOwn(FACTOR_KEY, stat)) continue;
    const key = FACTOR_KEY[stat];
    out[key] *= factor;
    touched.add(stat);
  }
  for (const stat of touched) {
    const key = FACTOR_KEY[stat];
    const { min, max } = boundsOf(stat);
    out[key] = Math.min(max, Math.max(min, out[key]));
  }
  return out;
}

/** Stats `applyModifiers` scales (a subset of `CombatStats` / `DerivedStats`). */
export interface ModifiableStats {
  patk: number;
  pdef: number;
  matk?: number;
  mdef?: number;
  atkSpeed: number;
}

const round3 = (value: number): number => Math.round(value * 1000) / 1000;

/**
 * M7 buff/debuff layer on top of the derived stats (never inside `derivePlayerStats`): returns a
 * copy of `stats` with `patk`/`pdef`/`matk`/`mdef` = round(value × factor) and `atkSpeed` =
 * max(minAtkSpeed, round3(atkSpeed × factor)). A factor of exactly 1 leaves the value untouched
 * (no rounding), so neutral factors return equal numbers. Other fields are copied unchanged.
 * `minAtkSpeed` = `balance.stats.min_atk_speed`.
 */
export function applyModifiers<T extends ModifiableStats>(
  stats: T,
  factors: Readonly<StatFactors>,
  minAtkSpeed: number,
): T {
  const scale = (value: number, factor: number) =>
    factor === 1 ? value : Math.round(value * factor);
  const out: T = { ...stats };
  out.patk = scale(stats.patk, factors.patk);
  out.pdef = scale(stats.pdef, factors.pdef);
  if (stats.matk !== undefined) out.matk = scale(stats.matk, factors.matk);
  if (stats.mdef !== undefined) out.mdef = scale(stats.mdef, factors.mdef);
  if (factors.atkSpeed !== 1) {
    out.atkSpeed = Math.max(minAtkSpeed, round3(stats.atkSpeed * factors.atkSpeed));
  }
  return out;
}

/** Attacker numbers a skill damage roll reads (effective stats, after modifiers). */
export interface SkillAttacker {
  patk: number;
  matk: number;
  /** Players' own crit chance (physical skills); absent = `combat.crit_chance`. */
  critChance?: number;
}

/** Defender numbers a skill damage roll reads. */
export interface SkillDefender {
  pdef: number;
  mdef: number;
  /** R2.4: only for a blow with `hp_share`. */
  maxHp?: number;
}

/** The part of a damage / dot effect the formulas read. */
export interface SkillPower {
  school: DamageSchool;
  power: number;
  scaling: number;
  /** R2.4: takes this share of `maxHp` instead (0 to 1). */
  hp_share?: number | undefined;
}

/**
 * Instant skill damage (M7.md §5), same three rolls as an auto-attack (miss, crit, variance):
 * - miss when `rolls.miss < skills.miss_chance`;
 * - atk/def = patk/pdef (physical) or matk/mdef (magic);
 * - base = (power + max(0, atk) × scaling) × K / (K + max(0, def)), K = `combat.defense_constant`;
 * - variance = 1 + combat.damage_variance × (2 × rolls.variance − 1);
 * - crit when `rolls.crit < critChance` (physical: attacker.critChance ?? combat.crit_chance,
 *   magic: skills.magic_crit_chance): × combat.crit_multiplier;
 * - dmg = max(combat.min_damage, round(base × variance × crit)).
 * R2.4 `hp_share`: max(combat.min_damage, round(maxHp × hp_share)), whatever the rolls and the other numbers say.
 */
export function resolveSkillDamage(
  attacker: SkillAttacker,
  defender: SkillDefender,
  effect: SkillPower,
  rolls: AttackRolls,
  rules: { combat: CombatRules; skills: SkillRules },
): AttackOutcome {
  const { combat, skills } = rules;
  if (effect.hp_share !== undefined) {
    const dmg = Math.max(combat.min_damage, Math.round((defender.maxHp ?? 0) * effect.hp_share));
    return { dmg, crit: false, miss: false };
  }
  if (rolls.miss < skills.miss_chance) return { dmg: 0, crit: false, miss: true };
  const physical = effect.school === 'physical';
  const atk = Math.max(0, physical ? attacker.patk : attacker.matk);
  const def = Math.max(0, physical ? defender.pdef : defender.mdef);
  const k = combat.defense_constant;
  const base = ((effect.power + atk * effect.scaling) * k) / (k + def);
  const variance = 1 + combat.damage_variance * (2 * rolls.variance - 1);
  const critChance = physical
    ? (attacker.critChance ?? combat.crit_chance)
    : skills.magic_crit_chance;
  const crit = rolls.crit < critChance;
  const raw = base * variance * (crit ? combat.crit_multiplier : 1);
  return { dmg: Math.max(combat.min_damage, Math.round(raw)), crit, miss: false };
}

/**
 * Instant heal (M7.md §5): round((power + max(0, matk) × scaling) × (1 + heal_variance ×
 * (2 × varianceRoll − 1))), at least 0. One roll. Never crits.
 */
export function skillHealAmount(
  healer: { matk: number },
  effect: { power: number; scaling: number },
  varianceRoll: number,
  rules: { skills: Pick<SkillRules, 'heal_variance'> },
): number {
  const variance = 1 + rules.skills.heal_variance * (2 * varianceRoll - 1);
  const raw = (effect.power + Math.max(0, healer.matk) * effect.scaling) * variance;
  return Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0;
}

/**
 * Amount of one damage-over-time or heal-over-time tick, snapshotted when the effect is applied
 * (M7.md §5). No rolls:
 * - dot: max(combat.min_damage, round((power + atk × scaling) × K / (K + def))) with atk/def by
 *   school (the defender's stats at application time);
 * - hot: max(0, round(power + max(0, matk) × scaling)).
 */
export function periodicAmount(
  kind: 'dot' | 'hot',
  source: SkillAttacker,
  recipient: SkillDefender,
  effect: { school?: DamageSchool; power: number; scaling: number },
  rules: { combat: CombatRules },
): number {
  if (kind === 'hot') {
    return Math.max(0, Math.round(effect.power + Math.max(0, source.matk) * effect.scaling));
  }
  const physical = (effect.school ?? 'physical') === 'physical';
  const atk = Math.max(0, physical ? source.patk : source.matk);
  const def = Math.max(0, physical ? recipient.pdef : recipient.mdef);
  const k = rules.combat.defense_constant;
  const raw = ((effect.power + atk * effect.scaling) * k) / (k + def);
  return Math.max(rules.combat.min_damage, Math.round(raw));
}

/** R2.1: how much damage a shield takes: round(power + max(0, stat) × scaling), at least 0. No rolls. */
export function shieldAmount(
  caster: { pdef: number; matk: number },
  effect: { power: number; scaling: number; stat: 'pdef' | 'matk' },
): number {
  const points = Math.round(effect.power + Math.max(0, caster[effect.stat]) * effect.scaling);
  return Number.isFinite(points) ? Math.max(0, points) : 0;
}
