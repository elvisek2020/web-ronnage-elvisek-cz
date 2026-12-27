/**
 * M6 economy (ADR 0050, docs/milestones/M6.md §6.4–§6.6) over the real content: income per level and
 * per hour stay near the published tables, crafted gear costs a bearable share of it, the tiers form a
 * ladder in which a shop never beats the best drops, and no shop lets anybody earn by trading.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import { EQUIP_SLOTS, type ClassId, type ContentBundle } from '@ronnage/content-schema';
import { buyUnitPrice, sellUnitPrice } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  GEAR_TIERS,
  goldPerHour,
  goldPerLevel,
  meanKillValue,
  statsWith,
  tierSet,
  wearable,
  type GearTier,
} from './economy';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');
const WARDEN = 'class.warden';
const MAGE = 'class.rune_mage';
const CLASSES = [WARDEN, MAGE] as const;
const CRAFTED = GEAR_TIERS.filter((tier) => tier.crafted);

/** M6.md §6.4 (levels 1–19), T2.md §8 (20–22). M6.1 pays its rewards from it, so a content change must not move it far. */
const GOLD_PER_LEVEL = [
  20, 95, 241, 382, 540, 724, 956, 1189, 1479, 1868, 2367, 2908, 3440, 3929, 4550, 5607, 6944, 7965,
  8780, 9190, 9690, 10500,
];
const INCOME_TOLERANCE = 0.1;
/** M6.md §6.4: gold per hour of the model, [warden, mage]. */
const GOLD_PER_HOUR: Readonly<Record<number, readonly [number, number]>> = {
  3: [2430, 1990],
  6: [5450, 3600],
  10: [7080, 4300],
  14: [9630, 5610],
  18: [12620, 7250],
  22: [14050, 7180],
};
const HOURLY_TOLERANCE = 0.15;
/** M6.md §6.6: price of a crafted weapon and of a full set in level incomes of its tier. */
const WEAPON_BAND = [0.4, 0.9] as const;
const SET_BAND = [2.0, 3.8] as const;

let content: ContentBundle;

beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
});

const setPrice = (tier: GearTier, classId: ClassId) =>
  tierSet(content, tier, classId).reduce((sum, item) => sum + item.price, 0);

describe('income (M6.md §6.4)', () => {
  it('gold per level stays near the published table and grows', () => {
    const gold = GOLD_PER_LEVEL.map((_, i) => goldPerLevel(content, i + 1));
    gold.forEach((value, i) => {
      const target = GOLD_PER_LEVEL[i] as number;
      expect(Math.abs(value - target) / target, `level ${i + 1}: ${value.toFixed(0)}`).toBeLessThan(
        INCOME_TOLERANCE,
      );
      if (i > 0) expect(value).toBeGreaterThan(gold[i - 1] as number);
    });
    expect(GOLD_PER_LEVEL).toHaveLength(content.balance.xp_curve.max_level - 1);
    expect(goldPerLevel(content, content.balance.xp_curve.max_level)).toBe(0);
  });

  it('gold per hour stays near the published table', () => {
    for (const [level, targets] of Object.entries(GOLD_PER_HOUR)) {
      CLASSES.forEach((classId, i) => {
        const target = targets[i] as number;
        const value = goldPerHour(content, classId, Number(level));
        expect(
          Math.abs(value - target) / target,
          `${classId} level ${level}: ${value.toFixed(0)}`,
        ).toBeLessThan(HOURLY_TOLERANCE);
      });
    }
  });

  it('every source of a kill grows with the level', () => {
    const levels = [3, 6, 10, 14, 18, 22].map((level) => meanKillValue(content, level));
    for (let i = 1; i < levels.length; i++) {
      for (const source of ['money', 'materials', 'potions', 'gear'] as const) {
        expect(levels[i]![source]).toBeGreaterThanOrEqual(levels[i - 1]![source] * 0.99);
      }
    }
  });
});

describe('prices (M6.md §6.5, §6.6)', () => {
  it('a crafted weapon and a full set cost a bearable share of a level', () => {
    for (const tier of CRAFTED) {
      const income = goldPerLevel(content, tier.level);
      for (const classId of CLASSES) {
        const set = tierSet(content, tier, classId);
        expect(set.map((item) => item.slot).sort()).toEqual([...EQUIP_SLOTS].sort());
        const weapon = set.find((item) => item.type === 'weapon')!.price / income;
        const full = setPrice(tier, classId) / income;
        const label = `${tier.name} ${classId}: weapon ${weapon.toFixed(2)}, set ${full.toFixed(2)}`;
        expect(weapon, label).toBeGreaterThanOrEqual(WEAPON_BAND[0]);
        expect(weapon, label).toBeLessThanOrEqual(WEAPON_BAND[1]);
        expect(full, label).toBeGreaterThanOrEqual(SET_BAND[0]);
        expect(full, label).toBeLessThanOrEqual(SET_BAND[1]);
      }
    }
  });

  it('the income up to a tier pays every crafted set before it', () => {
    for (const classId of CLASSES) {
      let earned = 0;
      let spent = 0;
      let level = 1;
      for (const tier of CRAFTED) {
        // One level of the tier itself passes before the next set matters.
        for (; level < tier.level; level++) earned += goldPerLevel(content, level);
        expect(earned, `${classId} before ${tier.name}`).toBeGreaterThan(spent);
        spent += setPrice(tier, classId);
      }
    }
  });

  it('nobody earns by buying and selling', () => {
    for (const shop of Object.values(content.shops)) {
      for (const { item: id } of shop.stock) {
        const item = content.items[id]!;
        const buy = buyUnitPrice(item, shop);
        const sell = sellUnitPrice(item, content.balance.shop);
        expect(buy, `${id} in ${shop.id}`).toBeGreaterThan(2 * sell);
      }
    }
  });
});

describe('the gear ladder (M6.md §6.1)', () => {
  it('every slot has a piece at every step for both classes', () => {
    const steps: readonly (readonly [min: number, max: number])[] = [
      [1, 1],
      [2, 3],
      ...GEAR_TIERS.map((tier) => [tier.level, tier.level] as const),
    ];
    for (const classId of CLASSES) {
      for (const slot of EQUIP_SLOTS) {
        for (const [min, max] of steps) {
          const pieces = Object.values(content.items).filter(
            (item) =>
              item.slot === slot &&
              wearable(item, classId) &&
              item.req_level >= min &&
              item.req_level <= max,
          );
          expect(pieces.length, `${classId} ${slot} level ${min}–${max}`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('crafted and dropped tiers get strictly better', () => {
    for (const classId of CLASSES) {
      const steps = GEAR_TIERS.map((tier) => {
        const stats = statsWith(content, classId, tier.level, tierSet(content, tier, classId));
        return {
          attack: classId === WARDEN ? stats.patk : stats.matk,
          toughness: stats.maxHp * (50 + stats.pdef),
        };
      });
      for (let i = 1; i < steps.length; i++) {
        const label = `${classId}: ${GEAR_TIERS[i - 1]!.name} -> ${GEAR_TIERS[i]!.name}`;
        expect(steps[i]!.attack, label).toBeGreaterThan(steps[i - 1]!.attack);
        expect(steps[i]!.toughness, label).toBeGreaterThan(steps[i - 1]!.toughness);
      }
    }
  });

  it('the shop never beats the best drops: ashen keeps up with beacon and attacks faster', () => {
    const [ashen, beacon] = ['ashen', 'beacon'].map((name) =>
      GEAR_TIERS.find((tier) => tier.name === name),
    );
    for (const classId of CLASSES) {
      const dropped = statsWith(content, classId, 18, tierSet(content, ashen!, classId));
      const bought = statsWith(content, classId, 18, tierSet(content, beacon!, classId));
      expect(dropped.patk).toBeGreaterThanOrEqual(bought.patk);
      expect(dropped.matk).toBeGreaterThanOrEqual(bought.matk);
      expect(dropped.atkSpeed).toBeGreaterThan(bought.atkSpeed);
    }
  });

  it('the beacon tier is sold by one shop only', () => {
    const sellers = Object.values(content.shops).filter((shop) =>
      shop.stock.some((entry) => entry.item.startsWith('item.beacon_')),
    );
    expect(sellers.map((shop) => shop.id)).toEqual(['shop.beacon_arms']);
  });

  // T2.md §3.2: for whoever has no keeper set at 21. It is one step of the ladder, and nobody throws a reward away for it.
  it('the set of the shoals is sold by Háta only and beats no piece of the last keeper and of the ninth voice', () => {
    const all = Object.values(content.items);
    const shoal = all.filter(({ id }) => id.startsWith('item.shoal_'));
    expect(shoal).toHaveLength(11);
    for (const { id } of shoal) {
      const sellers = Object.values(content.shops).filter(({ stock }) =>
        stock.some(({ item }) => item === id),
      );
      expect(
        sellers.map((shop) => shop.id),
        id,
      ).toEqual(['shop.ferry_chest']);
    }
    const rewards = all.filter(({ id }) => /^item\.(keeper|ninth_voice)_/.test(id));
    for (const classId of CLASSES) {
      const [own, best] = [shoal, rewards].map((pieces) =>
        pieces.filter((item) => wearable(item, classId)),
      ) as [typeof all, typeof all];
      expect(best.map(({ slot }) => slot).sort()).toEqual(own.map(({ slot }) => slot).sort());
      const whole = (pieces: typeof all) => statsWith(content, classId, 23, pieces);
      const [sold, earned] = [whole(own), whole(best)];
      for (const stat of ['maxHp', 'maxMp', 'pdef', 'mdef', 'matk', 'atkSpeed'] as const)
        expect(sold[stat], `${classId} ${stat}`).toBeLessThanOrEqual(earned[stat]);
      // A mage does not strike with the staff.
      if (classId === WARDEN)
        expect(sold.patk * sold.atkSpeed).toBeLessThanOrEqual(earned.patk * earned.atkSpeed);
      // The clothes one by one: nothing of them is worth a change.
      for (const piece of own) {
        const { slot, stats } = piece;
        if (slot === 'left_hand' || slot === 'right_hand') continue;
        const other = best.find((item) => item.slot === slot)!;
        for (const [stat, value] of Object.entries(stats ?? {}))
          expect(value, `${piece.id} ${stat}`).toBeLessThanOrEqual(
            other.stats?.[stat as 'pdef'] ?? 0,
          );
      }
    }
  });
});
