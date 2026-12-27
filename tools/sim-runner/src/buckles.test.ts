/**
 * V3 (docs/milestones/V3.md, ADR 0097): what the seven buckles are worth, over the real content and in the real simulation. The table of the design: kills an hour
 * against the same character without a buckle, level 20 in the gear of the beacon, boars of 18, one, two and three at once. Two points off at most: whoever changes
 * the numbers of the buckles, of the boar or of a skill sees here what it does to the 140 000 gold (what they cost: quest-economy.test.ts). The content keeps
 * buckles asleep; here they are awake.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import { EQUIP_SLOTS, type BuckleRules, type ContentBundle } from '@ronnage/content-schema';
import { activeBuckles, derivePlayerStats, gearBonusOf, type BuckleSteps } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { duel } from './duel';
import { BETWEEN_FIGHTS_S, boughtSet } from './economy';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');
const WARDEN = 'class.warden';
const MAGE = 'class.rune_mage';
const FIGHTS = 60;
/** The part of the health and the mana that comes back while somebody loots and walks (as the measurement of the design). */
const BACK_ON_THE_WAY = 0.16;

/** Percent of kills an hour more, with all seven buckles at step I, II, III. */
const TABLE: ReadonlyArray<[string, number, readonly [number, number, number]]> = [
  [WARDEN, 1, [2, 3, 6]],
  [WARDEN, 2, [4, 7, 11]],
  [WARDEN, 3, [2, 6, 10]],
  [MAGE, 1, [2, 6, 10]],
  [MAGE, 2, [4, 7, 11]],
  [MAGE, 3, [4, 7, 11]],
];

let content: ContentBundle;
let rules: BuckleRules;
beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  const { balance } = result.bundle;
  // Whoever wakes them up turns this line round (docs/milestones/V3.md).
  expect(activeBuckles(balance)).toBeUndefined();
  rules = { ...balance.buckles!, enabled: true };
  content = { ...result.bundle, balance: { ...balance, buckles: rules } };
});

const all = (step: number): BuckleSteps | undefined =>
  step === 0 ? undefined : Object.fromEntries(EQUIP_SLOTS.map((slot) => [slot, step]));

function killsPerHour(classId: string, count: number, step: number) {
  const fights = Array.from({ length: FIGHTS }, (_, i) =>
    duel({
      ...{ content, classId, mob: content.mobs['mob.slag_boar']!, level: 20, gear: 'beacon' },
      ...{ seed: i + 1, count, draughts: 0, anySide: true, pulled: true },
      buckles: all(step),
    }),
  );
  const mean = (of: (fight: (typeof fights)[number]) => number) =>
    fights.reduce((sum, fight) => sum + of(fight), 0) / FIGHTS;
  const { player_hp_pct_per_s: perS, sit_factor: sitting } = content.balance.regen;
  const lost = Math.max(
    mean((fight) => 1 - fight.hpLeft),
    mean((fight) => 1 - fight.mpLeft),
  );
  const restS = Math.max(0, lost - BACK_ON_THE_WAY) / (perS * sitting);
  return {
    won: mean((fight) => Number(fight.won)),
    kills: (3600 * count) / (mean((fight) => fight.seconds) + BETWEEN_FIGHTS_S + restS),
  };
}

describe('what they are worth', () => {
  it.each(TABLE)(
    '%s against %i at once: the table of the design',
    (classId, count, wanted) => {
      const none = killsPerHour(classId, count, 0);
      const got = [1, 2, 3].map((step) => {
        const { won, kills } = killsPerHour(classId, count, step);
        expect(won, `step ${step}`).toBeGreaterThan(0.95);
        return 100 * (kills / none.kills - 1);
      });
      const line = `${classId} ${count}x: ${got.map((value) => value.toFixed(1)).join(' / ')} %, wanted ${wanted.join(' / ')} %`;
      got.forEach((value, i) => expect(Math.abs(value - wanted[i]!), line).toBeLessThanOrEqual(2));
      // Each step is felt on top of the one before.
      expect(got[0], line).toBeGreaterThan(1);
      expect(got[1], line).toBeGreaterThan(got[0]!);
      expect(got[2], line).toBeGreaterThan(got[1]!);
    },
    120_000,
  );

  it('asleep they are worth nothing, whatever somebody has', () => {
    const cls = content.classes[WARDEN]!;
    const worn = boughtSet(content, WARDEN, 20).map((item) => ({
      slot: `equip:${item.slot!}`,
      itemId: item.id,
    }));
    const stats = (enabled: boolean, step: number) =>
      derivePlayerStats(
        cls,
        20,
        content.balance,
        gearBonusOf(worn, content.items, content.sets, {
          ...{ rules: { ...rules, enabled }, classId: WARDEN, steps: all(step) },
        }),
      );
    expect(stats(false, 3)).toEqual(stats(true, 0));
    expect(stats(true, 3).patk).toBe(stats(true, 0).patk + 10);
  });
});
