/**
 * D1 (docs/milestones/D1.md, ADR 0099): small rules of „Družina“ both sides read the same way. Pure: when it is on, what a member gets of a kill and what a body in step
 * may keep of its gear.
 */
import type { ContentBundle, Item, PartyRules, ProgressionRules } from '@ronnage/content-schema';
import { levelDiffXpFactor } from './formulas';
import { gearBonusOf, type GearBonus } from './inventory';

/** The rules while they are on, undefined for a content without a bond or with a sleeping one. Everybody asks here, nobody reads `balance.party` himself. */
export const activeParty = (balance: { party?: PartyRules | undefined }): PartyRules | undefined =>
  balance.party?.enabled ? balance.party : undefined;

// --- What a kill gives --------------------------------------------------------------------------

type RewardRules = PartyRules['reward'];

/** Experience of an ordinary creature of this level: the ladder of the bible of the world. */
export const ordinaryXp = (
  level: number,
  { ordinary_xp, ordinary_exponent }: Pick<RewardRules, 'ordinary_xp' | 'ordinary_exponent'>,
): number => ordinary_xp * Math.max(1, level) ** ordinary_exponent;

export interface GroupKill {
  /** Of the creature. */
  base: { xp: number; sp: number };
  mobLevel: number;
  /** `stepsWithAHand`: he is in step, and the friend he is in step with had a hand in it. */
  own: { level: number; body: number; stepsWithAHand: boolean };
  /** Levels of the bodies of the OTHER members with a hand. */
  bodies: readonly number[];
  rules: RewardRules;
  levelDiff: ProgressionRules['level_diff_xp'];
  /** The weekend, only for experience. */
  xpFactor: number;
}

/**
 * How much of a kill somebody of this level still learns beside a body like that, 1 = everything. A third stronger than the ground he stands on (his own, or the creature's
 * when that is higher) is company; above it he is carried, and the pay falls as fast as the ladder rises, never below `least`. So a strong creature pays everybody.
 */
export function carriedFactor(
  body: number,
  { level, mobLevel }: { level: number; mobLevel: number },
  rules: Pick<RewardRules, 'carried' | 'ordinary_xp' | 'ordinary_exponent'>,
): number {
  const { above, times, least } = rules.carried;
  const reach = times * Math.max(level + above, mobLevel);
  return Math.min(1, Math.max(least, ordinaryXp(reach, rules) / ordinaryXp(body, rules)));
}

/** Guards `floor` against binary floating point (not a number of the game). */
const EPSILON = 1e-9;

/**
 * What one member with a hand gets of a kill; null = fewer than two had one, so the rules of today (`killReward`). A creature counts by its worth beside an ordinary
 * one of its level and at most as one of the own level and a little more, so nobody is carried upwards, and beside a much stronger body it is worth less (`carriedFactor`).
 * In step with a friend who had a hand: a part of an ordinary creature of the own real level, by what the creature is for a body like that: a frog next to nothing, a
 * strong one more than an ordinary one. Without his hand a member like any other, by the real level (today's tenth far below it). Rounded down once.
 */
export function groupReward(kill: GroupKill): { xp: number; sp: number } | null {
  const { base, mobLevel, own, bodies, rules, levelDiff, xpFactor } = kill;
  const hands = bodies.length + 1;
  if (hands < 2) return null;
  if (!(base.xp > 0)) return { xp: 0, sp: 0 };
  const share = rules.by_hands[Math.min(hands, rules.by_hands.length) - 1] ?? 0;
  const ordinary = (level: number) => ordinaryXp(level, rules);
  /** What it gives to somebody of this level, and the ordinary creature at the end of his reach. */
  const reach = (level: number) => level + rules.above_own_level;
  const worthTo = (level: number) =>
    (base.xp / ordinary(mobLevel)) *
    ordinary(Math.min(mobLevel, reach(level))) *
    levelDiffXpFactor(level, mobLevel, levelDiff);
  const whole =
    own.stepsWithAHand && own.body < own.level
      ? rules.in_step_share *
        ordinary(own.level) *
        Math.min(rules.in_step_worth_max, worthTo(own.body) / ordinary(reach(own.body)))
      : worthTo(own.level) *
        Math.min(
          ...bodies.map((body) => carriedFactor(body, { level: own.level, mobLevel }, rules)),
        );
  const xp = whole * share;
  const boost = Number.isFinite(xpFactor) && xpFactor > 1 ? xpFactor : 1;
  return {
    xp: Math.floor(xp * boost + EPSILON),
    sp: Math.floor((base.sp * xp) / base.xp + EPSILON),
  };
}

// --- The gear of a body in step -----------------------------------------------------------------

/** The best piece of any shop for every place somebody of this class and level may wear, as one bonus. */
export function shopGearOf(
  { items, shops }: Pick<ContentBundle, 'items' | 'shops'>,
  classId: string,
  level: number,
): GearBonus {
  const best = new Map<string, { id: string; price: number }>();
  for (const { stock } of Object.values(shops)) {
    for (const { item: id } of stock) {
      const item = Object.hasOwn(items, id) ? items[id] : undefined;
      if (!item?.slot || item.req_level > level) continue;
      if (item.classes && !item.classes.some((one) => one === classId)) continue;
      const current = best.get(item.slot);
      if (!current || item.price > current.price) best.set(item.slot, item);
    }
  }
  const worn = [...best].map(([slot, { id }]) => ({ slot: `equip:${slot}`, itemId: id }));
  return gearBonusOf(worn, items, undefined, undefined);
}

/** Stat by stat the smaller one: sets and buckles are in the own bonus already. */
export function cappedGear(own: Readonly<GearBonus>, cap: Readonly<GearBonus>): GearBonus {
  return {
    patk: Math.min(own.patk, cap.patk),
    pdef: Math.min(own.pdef, cap.pdef),
    matk: Math.min(own.matk, cap.matk),
    mdef: Math.min(own.mdef, cap.mdef),
    atkSpeedPct: Math.min(own.atkSpeedPct, cap.atkSpeedPct),
    maxHp: Math.min(own.maxHp, cap.maxHp),
    maxMp: Math.min(own.maxMp, cap.maxMp),
  };
}

type Stats = NonNullable<Item['stats']>;

/** Is this piece better than the one he wears there? By attack and defence together, which grow with every step of the gear of the game. */
export function isBetterPiece(piece: Item['stats'], worn: Item['stats']): boolean {
  const power = ({ patk = 0, pdef = 0, matk = 0, mdef = 0 }: Stats) => patk + pdef + matk + mdef;
  return power(piece ?? {}) > power(worn ?? {});
}
