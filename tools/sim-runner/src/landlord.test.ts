/**
 * P3 (docs/milestones/T2.md §8): is Pan domácí a good fight for one, two and three, and does nobody spoil it by bringing a friend? Real content,
 * GAME_MODULES and hands on Dvorek; everybody leaves four marks of five and carries five grand draughts. When the numbers move out of
 * the bands, change the content, never the bands (times: the band of the design and a tenth of it, the engine is not the trial).
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { guardianFight } from './guardian';
import { landlordFights, mage, warden, type Fighter } from './landlord';
import { MAGE, WARDEN } from './party';
import { wearOf, type Wear } from './wear';

const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
});

const fight = (...party: Fighter[]) => landlordFights(content, party, SEEDS);

/** `won` = at least this share of the fights, `seconds` = mean length. */
const BANDS: readonly {
  party: readonly Fighter[];
  won: number;
  seconds: readonly [number, number];
}[] = [
  { party: [warden(20, 'beacon')], won: 0.65, seconds: [130, 200] },
  { party: [mage(20, 'beacon')], won: 0.9, seconds: [130, 320] },
  { party: [warden(21, 'shoal')], won: 0.85, seconds: [120, 200] },
  ...[20, 21, 22, 23].flatMap((level) =>
    [warden(level, 'keeper'), mage(level, 'keeper')].map((one) => ({
      ...{ party: [one], won: 0.9, seconds: [118, 209] as const },
    })),
  ),
  ...[
    [warden(22, 'keeper'), warden(22, 'keeper')],
    [warden(22, 'keeper'), mage(22, 'keeper')],
    [mage(22, 'keeper'), mage(22, 'keeper')],
  ].map((party) => ({ party, won: 1, seconds: [90, 143] as const })),
  ...[
    [warden(22, 'keeper'), warden(22, 'keeper'), mage(22, 'keeper')],
    [warden(22, 'keeper'), mage(22, 'keeper'), mage(22, 'keeper')],
  ].map((party) => ({ party, won: 1, seconds: [85, 121] as const })),
];
const nameOf = (party: readonly Fighter[]) =>
  party.map(({ classId, level, wear }) => `${classId.slice(6)} ${level} ${wear}`).join(' + ');

describe('Pan domácí on Dvorek', () => {
  it.each(BANDS.map((band) => ({ ...band, who: nameOf(band.party) })))(
    '$who',
    ({ party, seconds, won }) => {
      const result = fight(...party);
      expect(result.won, result.line).toBeGreaterThanOrEqual(won);
      expect(result.seconds, result.line).toBeGreaterThanOrEqual(seconds[0]);
      expect(result.seconds, result.line).toBeLessThanOrEqual(seconds[1]);
      // Two and three of them: nobody lies there at the end.
      if (party.length > 1) expect(Math.min(...result.standing), result.line).toBeGreaterThan(0.9);
    },
  );

  it('a friend of any level and class never makes it longer than alone', () => {
    const wearAt = (level: number): Wear =>
      level < 14 ? 'lakeside' : level < 18 ? 'highland' : 'beacon';
    for (const own of [warden(21, 'keeper'), mage(21, 'keeper')]) {
      const alone = fight(own);
      for (const level of [12, 17, 18, 19, 20, 21, 23]) {
        for (const friend of [warden(level, wearAt(level)), mage(level, wearAt(level))]) {
          const both = fight(own, friend);
          expect(both.won, both.line).toBe(1);
          expect(both.seconds, `${both.line}\n${alone.line}`).toBeLessThanOrEqual(alone.seconds);
          // He who came to help still stands; only a warden of 12 beside a mage falls (agreed, design §7.2).
          expect(both.standing[0], both.line).toBeGreaterThan(0.9);
          if (level >= 17 || friend.classId === MAGE)
            expect(both.standing[1], both.line).toBeGreaterThan(0.9);
        }
      }
    }
  });

  it('takes a level 4 along: the fight is won, and in most of them he stands', () => {
    const three = fight(warden(21, 'keeper'), mage(12, 'lakeside'), mage(4, 'none'));
    expect(three.won, three.line).toBe(1);
    expect(three.standing[2], three.line).toBeGreaterThanOrEqual(0.3);
  });
});

describe('Pan domácí at home (`encounter.landlord`)', () => {
  it.each(
    [WARDEN, MAGE].flatMap((classId) =>
      (['beacon', 'keeper'] as const).map((wear) => ({ classId, wear })),
    ),
  )('is won alone at 21 by $classId in $wear, in 95 to 125 s', ({ classId, wear }) => {
    const all = SEEDS.map((seed) =>
      guardianFight({
        ...{ content, encounterId: 'encounter.landlord', classId, level: 21, gear: 'beacon' },
        ...{ wear: wearOf(content, classId as 'class.warden', wear), seed },
        ...{ draughts: 5, dodge: 0.8 },
      }),
    );
    const seconds = all.reduce((sum, one) => sum + one.seconds, 0) / all.length;
    expect(all.filter(({ result }) => result === 'won').length / all.length).toBeGreaterThanOrEqual(
      0.95,
    );
    expect(seconds).toBeGreaterThanOrEqual(90);
    expect(seconds).toBeLessThanOrEqual(125);
  });
});
