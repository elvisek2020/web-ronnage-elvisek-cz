/** D1 (docs/milestones/D1.md §4.4): given a kill several had a hand in, then what each of them gets. Numbers as in content/balance.yaml. */
import type { Item, PartyRules } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { killReward } from './formulas';
import {
  cappedGear,
  carriedFactor,
  groupReward,
  ordinaryXp,
  shopGearOf,
  type GroupKill,
} from './party';

const rules: PartyRules['reward'] = {
  ...{ ordinary_xp: 18, ordinary_exponent: 1.45, above_own_level: 2, by_hands: [1, 0.8, 0.7] },
  ...{ carried: { above: 1, times: 1.34, least: 0.4 }, in_step_share: 0.25, in_step_worth_max: 3 },
};
const levelDiff = { free_levels: 2, penalty_per_level: 0.25, min_factor: 0.1 };
const plain = (level: number) => ({ level, body: level, stepsWithAHand: false });
const kill = (change: Partial<GroupKill>): GroupKill => ({
  ...{ base: { xp: 242, sp: 20 }, mobLevel: 6, own: plain(4), bodies: [4], rules, levelDiff },
  ...{ xpFactor: 1, ...change },
});
const xpOf = (change: Partial<GroupKill>) => groupReward(kill(change))!.xp;

describe('groupReward', () => {
  it('is no question for one alone', () => {
    expect(groupReward(kill({ bodies: [] }))).toBeNull();
  });

  it('gives an ordinary creature of the own reach to two and three', () => {
    expect(xpOf({})).toBe(Math.floor(242 * 0.8));
    expect(xpOf({ bodies: [4, 4] })).toBe(Math.floor(242 * 0.7));
    expect(groupReward(kill({}))!.sp).toBe(16);
  });

  it('carries nobody upwards, but keeps what a strong creature is worth', () => {
    const boar = { base: { xp: 1190, sp: 99 }, mobLevel: 18, bodies: [20] };
    expect(xpOf(boar) / ordinaryXp(6, rules) / 0.8).toBeCloseTo(1190 / ordinaryXp(18, rules), 1);
    // Bouřný tur, twelve ordinary creatures of his level: 9 629 for a warden of 14 (design §3.4).
    const bull = { base: { xp: 16_632, sp: 1386 }, mobLevel: 20, own: plain(14), bodies: [20] };
    expect(xpOf(bull)).toBeGreaterThan(9629 * 0.95);
    expect(xpOf(bull)).toBeLessThan(9629 * 1.05);
  });

  it('carries nobody at home, beside a body more than a third above him and the creature', () => {
    const full = Math.floor(242 * 0.8);
    // A fox of 6 beside a friend of 4: up to 8 is company, then the pay falls with every level, and no lower than two fifths.
    expect([4, 6, 8].map((body) => xpOf({ bodies: [body] }))).toEqual([full, full, full]);
    const paid = Array.from({ length: 16 }, (_, i) => xpOf({ bodies: [8 + i] }));
    for (let i = 1; i < paid.length; i++) expect(paid[i]).toBeLessThanOrEqual(paid[i - 1]!);
    expect(xpOf({ bodies: [10] })).toBeLessThan(0.75 * full);
    expect(xpOf({ bodies: [13] })).toBeLessThan(0.52 * full);
    expect(xpOf({ bodies: [23] })).toBe(Math.floor(242 * 0.8 * 0.4));
    // The strongest counts, whoever else is there.
    expect(xpOf({ bodies: [4, 20] })).toBe(Math.floor(242 * 0.7 * 0.4));
  });

  it('is company for 20 beside 14, for the small ones among themselves and at a strong creature', () => {
    const factor = (body: number, level: number, mobLevel = level) =>
      carriedFactor(body, { level, mobLevel }, rules);
    expect([factor(20, 14), factor(4, 2), factor(3, 2), factor(2, 1), factor(23, 17)]).toEqual([
      ...[1, 1, 1, 1, 1],
    ]);
    expect(factor(20, 4, 20)).toBe(1);
    expect(factor(20, 4, 6)).toBe(0.4);
  });

  it('pays a step with a quarter of an ordinary creature of the own level, by what the creature is for the body', () => {
    const own = { level: 20, body: 4, stepsWithAHand: true };
    const quarter = 0.25 * ordinaryXp(20, rules) * 0.8;
    // A fox is an ordinary creature at the end of the reach of 4, a buck less, a frog next to nothing.
    expect(xpOf({ own }) / quarter).toBeCloseTo(1, 2);
    expect(xpOf({ own, base: { xp: 72, sp: 6 }, mobLevel: 4 }) / quarter).toBeCloseTo(0.3, 1);
    expect(xpOf({ own, base: { xp: 16, sp: 1 }, mobLevel: 1 }) / quarter).toBeLessThan(0.06);
    // Strong ones more, up to three ordinary ones; what stands above the reach counts as if it stood at its end.
    expect(xpOf({ own, base: { xp: 411, sp: 34 } }) / quarter).toBeCloseTo(1.7, 1);
    expect(xpOf({ own, base: { xp: 16_632, sp: 1386 }, mobLevel: 20 }) / quarter).toBeCloseTo(3, 1);
    const boar = { base: { xp: 1190, sp: 99 }, mobLevel: 18 };
    expect(xpOf({ own, ...boar }) / quarter).toBeCloseTo(1, 1);
  });

  it('is no trade: beside a friend of nearly the own level a small creature pays nothing', () => {
    const buck = { base: { xp: 72, sp: 6 }, mobLevel: 4 };
    for (const [level, body] of [
      [20, 19],
      [23, 22],
      [20, 12],
    ] as const)
      expect(xpOf({ ...buck, own: { level, body, stepsWithAHand: true } })).toBeLessThan(5);
  });

  it('counts a step without the hand of the friend by the real level, shared like everybody', () => {
    const own = { level: 20, body: 4, stepsWithAHand: false };
    expect(xpOf({ own })).toBe(Math.floor(242 * 0.1 * 0.8));
    // Beside a friend who only stands there nobody gets more than without a step.
    const boar = { base: { xp: 1190, sp: 99 }, mobLevel: 18, bodies: [20] };
    expect(xpOf({ ...boar, own: { level: 20, body: 19, stepsWithAHand: false } })).toBe(
      xpOf({ ...boar, own: plain(20) }),
    );
  });

  it('gives nothing for a creature without experience, in step neither', () => {
    const base = { xp: 0, sp: 3 };
    expect(groupReward(kill({ base }))).toEqual({ xp: 0, sp: 0 });
    const own = { level: 20, body: 4, stepsWithAHand: true };
    expect(groupReward(kill({ base, own }))).toEqual({ xp: 0, sp: 0 });
  });

  it('puts the weekend on the experience only and rounds once', () => {
    const once = groupReward(kill({}))!;
    const weekend = groupReward(kill({ xpFactor: 1.5 }))!;
    expect(weekend).toEqual({ xp: Math.floor(242 * 0.8 * 1.5), sp: once.sp });
  });

  it('never gives a member more than the same kill alone would, but for a brave one', () => {
    for (let mobLevel = 5; mobLevel <= 20; mobLevel++) {
      const xp = Math.round(ordinaryXp(mobLevel, rules));
      for (let level = mobLevel; level <= 23; level++) {
        const base = { xp, sp: 10 };
        const alone = killReward(base, level, mobLevel, levelDiff);
        const shared = groupReward(kill({ base, mobLevel, own: plain(level), bodies: [level] }))!;
        expect(shared.xp).toBeLessThanOrEqual(alone.xp);
        expect(shared.sp).toBeLessThanOrEqual(alone.sp);
      }
    }
  });
});

describe('the gear of a body in step', () => {
  const piece = (id: string, rest: Partial<Item>) =>
    ({ id, req_level: 1, price: 10, slot: 'head', stats: {}, ...rest }) as unknown as Item;
  const items = Object.fromEntries(
    [
      piece('item.cap', { stats: { pdef: 1 } }),
      piece('item.helm', { price: 50, req_level: 5, stats: { pdef: 9, max_hp: 30 } }),
      piece('item.hood', { price: 90, classes: ['class.mage'] as never, stats: { mdef: 7 } }),
      piece('item.crown', { price: 900, stats: { pdef: 99 } }),
    ].map((item) => [item.id, item]),
  );
  const shops = {
    'shop.a': { stock: [{ item: 'item.cap' }, { item: 'item.helm' }, { item: 'item.hood' }] },
  } as never;

  it('is the dearest piece of any shop for the class and the level, never one nobody sells', () => {
    expect(shopGearOf({ items, shops }, 'class.warden', 4)).toMatchObject({ pdef: 1, maxHp: 0 });
    expect(shopGearOf({ items, shops }, 'class.warden', 5)).toMatchObject({ pdef: 9, maxHp: 30 });
    expect(shopGearOf({ items, shops }, 'class.mage', 5)).toMatchObject({ pdef: 0, mdef: 7 });
  });

  it('takes the smaller of the two, stat by stat', () => {
    const zero = { patk: 0, pdef: 0, matk: 0, mdef: 0, atkSpeedPct: 0, maxHp: 0, maxMp: 0 };
    expect(
      cappedGear({ ...zero, patk: 50, pdef: 2, maxHp: 900 }, { ...zero, patk: 9, pdef: 9 }),
    ).toEqual({ ...zero, patk: 9, pdef: 2 });
  });
});
