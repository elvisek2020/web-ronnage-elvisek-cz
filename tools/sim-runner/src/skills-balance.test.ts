/**
 * R2.1, R2.2 (docs/milestones/R2.md §3, §14.1): what the skills of the levels 10 to 20 do to a fight. Real content, real simulation, real
 * places; a careful player in the gear of the level, no draughts, with the five old skills and with all he knows. One
 * creature at a time must stay the same work (the tempo and the income of the game hang on it), several at once may become
 * possible: that is what the skills are for.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import { derivePlayerStats, gearBonusOf, shieldAmount } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { buttonsOf, duel, HANDS, OLD_KIT } from './duel';
import { BETWEEN_FIGHTS_S, GEAR_TIERS, tierSet, type GearTier } from './economy';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');
const WARDEN = 'class.warden';
const MAGE = 'class.rune_mage';
const SEEDS = Array.from({ length: 30 }, (_, i) => i + 1);

/** Level, gear of the level, creature of the level. */
type Place = readonly [level: number, gear: GearTier['name'], mob: string];
const PLACES: readonly Place[] = [
  [10, 'lakeside', 'mob.shore_shellback'],
  [12, 'ridge', 'mob.grove_weaver'],
  [14, 'highland', 'mob.barrow_viper'],
  [16, 'ashen', 'mob.barrow_fox'],
  [18, 'beacon', 'mob.ash_crawler'],
  [20, 'beacon', 'mob.slag_boar'],
];

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
});

function fights(classId: string, place: Place, count: number) {
  const [level, gear, mobId] = place;
  const mob = content.mobs[mobId]!;
  const run = (kit?: number) => {
    const all = SEEDS.map((seed) =>
      duel({
        content,
        classId,
        mob,
        level,
        gear,
        seed,
        count,
        ...(kit === undefined ? {} : { kit }),
        draughts: 0,
        anySide: true,
        pulled: true,
      }),
    );
    const mean = (of: (d: (typeof all)[number]) => number) =>
      all.reduce((sum, d) => sum + of(d), 0) / all.length;
    return {
      won: mean((d) => Number(d.won)),
      seconds: mean((d) => d.seconds),
      hpLeft: mean((d) => d.hpLeft),
      mpLeft: mean((d) => d.mpLeft),
    };
  };
  const [old, now] = [run(OLD_KIT), run()];
  const show = (r: typeof old) =>
    `${(100 * r.won).toFixed(0)} % won, ${r.seconds.toFixed(1)} s, ${(100 * r.hpLeft).toFixed(0)} % HP, ${(100 * r.mpLeft).toFixed(0)} % MP`;
  const line = `${classId} L${level} ${count}x ${mobId}: old ${show(old)} | new ${show(now)}`;
  return { old, now, line };
}

const LEARNED = [10, 12, 14, 16, 18, 20];

it('a careful player presses every skill of the classes from its level on', () => {
  for (const classId of Object.keys(HANDS)) {
    const at = (level: number) => buttonsOf(content, classId, level).map(({ skill }) => skill);
    expect([...at(20)].sort()).toEqual([...content.classes[classId]!.skills].sort());
    const levels = content.classes[classId]!.skills.slice(5).map(
      (id) => content.skills[id]!.level_required,
    );
    expect(levels).toEqual(LEARNED);
    expect(at(9)).toHaveLength(5);
    expect(buttonsOf(content, classId, 20, OLD_KIT)).toHaveLength(5);
  }
});

describe.each([WARDEN, MAGE])('%s', (classId) => {
  it.each(PLACES)('level %i in %s against one %s: the same work as before', (...place) => {
    const { old, now, line } = fights(classId, place, 1);
    expect(now.won, line).toBe(1);
    // 0.8 before R2.2: the finisher ends the fight of a warden of level 18 a swing or two sooner (9.0 s, now 6.9 s), as designed.
    // What it brings in an hour is the next test.
    expect(now.seconds / old.seconds, line).toBeGreaterThan(0.72);
    expect(now.seconds / old.seconds, line).toBeLessThan(1.1);
    expect(now.hpLeft, line).toBeGreaterThan(old.hpLeft - 0.08);
  });

  it('an hour of hunting one by one brings hardly more than with the five old skills', () => {
    const { regen } = content.balance;
    // Fight, walk and pick up, sit until the lost health is back (as `goldPerHour` of ./economy).
    const cycleS = ({ seconds, hpLeft }: { seconds: number; hpLeft: number }) =>
      seconds + BETWEEN_FIGHTS_S + (1 - hpLeft) / (regen.player_hp_pct_per_s * regen.sit_factor);
    const more = PLACES.map((place) => {
      const { old, now, line } = fights(classId, place, 1);
      const gain = cycleS(old) / cycleS(now) - 1;
      // Measured over 240 other seeds: a mage of 18 gains 15 %, a warden of 18 14 %, nobody else more than 8 %.
      expect(gain, line).toBeLessThan(0.18);
      return gain;
    });
    expect(more.reduce((sum, gain) => sum + gain, 0) / more.length).toBeLessThan(0.08);
  });

  // The mage never stood against three, and at level 10 there is nothing for a group yet.
  const crowds = PLACES.slice(1).map((place) => [classId === WARDEN ? 3 : 2, ...place] as const);
  it.each(crowds)('against %i at once at level %i in %s, %s: never worse', (count, ...place) => {
    const { old, now, line } = fights(classId, place, count);
    expect(now.won, line).toBeGreaterThanOrEqual(Math.max(0.9, old.won - 0.04));
    expect(now.hpLeft, line).toBeGreaterThan(old.hpLeft - 0.05);
    // No walkover either. At level 20 the mage has his big moment, once in a minute and a half (62 s, now 36 s against two).
    const isBigMoment = classId === MAGE && place[0] === 20;
    expect(now.seconds / old.seconds, line).toBeGreaterThan(isBigMoment ? 0.5 : 0.7);
  });
});

it('three at once: a wall for the mage until the stones of level 20 sing around him', () => {
  const [at16, at18, at20] = PLACES.slice(3).map((place) => fights(MAGE, place, 3));
  expect(at16!.now.won, at16!.line).toBeLessThan(0.6);
  expect(at18!.now.won, at18!.line).toBeLessThan(0.2);
  expect(at20!.old.won, at20!.line).toBeLessThan(0.2);
  expect(at20!.now.won, at20!.line).toBeGreaterThan(0.85);
  // It costs him nearly all he has.
  expect(at20!.now.mpLeft, at20!.line).toBeLessThan(0.35);
});

it('a shield is worth a fifth of the health of a warden and two fifths of that of a mage', () => {
  const worth = (classId: typeof WARDEN | typeof MAGE, level: number, gear: GearTier['name']) => {
    const tier = GEAR_TIERS.find(({ name }) => name === gear)!;
    const worn = tierSet(content, tier, classId).map((item) => ({
      slot: `equip:${item.slot!}`,
      itemId: item.id,
    }));
    const bonus = gearBonusOf(worn, content.items, content.sets, undefined);
    const stats = derivePlayerStats(content.classes[classId]!, level, content.balance, bonus);
    const effects = content.classes[classId]!.skills.flatMap((id) => content.skills[id]!.effects);
    const effect = effects.find((one) => one.kind === 'shield')!;
    return shieldAmount(stats, effect) / stats.maxHp;
  };
  for (const [level, gear] of [
    [14, 'highland'],
    [16, 'ashen'],
    [18, 'beacon'],
    [20, 'beacon'],
  ] as const) {
    const [warden, mage] = [worth(WARDEN, level, gear), worth(MAGE, level, gear)];
    expect(warden).toBeGreaterThan(0.16);
    expect(warden).toBeLessThan(0.2);
    expect(mage).toBeGreaterThan(0.36);
    expect(mage).toBeLessThan(0.42);
  }
});
