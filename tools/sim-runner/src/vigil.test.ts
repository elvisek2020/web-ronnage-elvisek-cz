/**
 * P2 (docs/milestones/T2.md §8): the pairs of the Bdělí on Dlouhá kosa, for `quest.who_does_not_sleep`: alone at 22 in the best gear of the shop by both
 * classes, at least half of the health left, and never a second pair. Everybody of the three camps is at home (`campFight`).
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { campFight, pairsOf, VIGIL_BAND, type Pair } from './camps';
import { HANDS } from './duel';

const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);

let content: ContentBundle;
let pairs: Pair[];
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
  pairs = pairsOf(content, VIGIL_BAND);
});

describe('the camps of the Bdělí', () => {
  it('are six pairs of two different people, all four of them in every direction', () => {
    expect(pairs).toHaveLength(6);
    for (const { mobs } of pairs) expect(new Set(mobs).size).toBe(2);
    expect(new Set(pairs.map(({ mobs }) => [...mobs].sort().join())).size).toBe(6);
  });

  it.each(Object.keys(HANDS))('%s of 22 beats every pair alone, one pair at a time', (classId) => {
    for (const pair of pairs) {
      const all = SEEDS.map((seed) =>
        campFight({
          ...{ content, pair, classId, level: 22, gear: 'beacon', seed, band: VIGIL_BAND },
        }),
      );
      const won = all.filter((fight) => fight.won);
      const left = won.reduce((sum, { hpLeft }) => sum + hpLeft, 0) / won.length;
      const line = `${pair.mobs.join(' + ')}: ${won.length} of ${all.length}, ${(100 * left).toFixed(0)} % health left`;
      expect(won.length / all.length, line).toBeGreaterThanOrEqual(0.95);
      expect(left, line).toBeGreaterThanOrEqual(0.5);
      expect(Math.max(...all.map(({ most }) => most)), line).toBeLessThanOrEqual(2);
    }
  });
});
