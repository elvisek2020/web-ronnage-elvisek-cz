/**
 * D2 (docs/milestones/D2.md §8, design §6) and K1 (ADR 0104, his buns): what a companion is worth to whoever hunts alone. Hours on the real grounds of 6 to 23 in the best gear of the
 * shops, with resting, with the way to every drop; beside him the player either goes for his drops as ever or stands and lets him bring them, whichever pays more. A
 * whole branch of a class at 20 is worth 15 %, so that is the most somebody may give who does not strike.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ClassId, ContentBundle } from '@ronnage/content-schema';
import { withCompanionsAwake } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { groundsOf, hunt, type Hunt } from './hunter';

const MOST = 0.15;
const LEVELS = [6, 10, 14, 18, 20, 23] as const;
const CLASSES: readonly ClassId[] = ['class.warden', 'class.rune_mage'];
const SEEDS = [101, 102] as const;
const HOURS = 1;

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = withCompanionsAwake(result.bundle);
}, 120_000);

const mean = (hunts: readonly Hunt[], of: (one: Hunt) => number): number =>
  hunts.reduce((sum, one) => sum + of(one), 0) / hunts.length;

describe.each(LEVELS)('a companion at level %i', (level) => {
  it.each(CLASSES)(
    `gives %s at most ${MOST * 100} % more kills an hour, and never a drop less`,
    (classId) => {
      const grounds = groundsOf(content, level, 2);
      expect(grounds).toHaveLength(2);
      for (const ground of grounds) {
        const hours = (options: { companion?: boolean; lets?: boolean }) =>
          SEEDS.map((seed) =>
            hunt({ content, classId, level, ground, seed, hours: HOURS, ...options }),
          );
        const alone = hours({});
        const beside = [hours({ companion: true }), hours({ companion: true, lets: true })];
        const kills = (hunts: readonly Hunt[]) => mean(hunts, ({ killsPerHour }) => killsPerHour);
        // The player of the test hunts at all, or the share says nothing.
        expect(kills(alone), ground.mob.id).toBeGreaterThan(50);
        for (const hunts of beside) {
          const gain = kills(hunts) / kills(alone) - 1;
          expect(gain, `${ground.mob.id}: ${(gain * 100).toFixed(1)} %`).toBeLessThanOrEqual(MOST);
          expect(mean(hunts, ({ picked }) => picked)).toBeGreaterThan(0.97);
        }
      }
    },
    900_000,
  );
});
