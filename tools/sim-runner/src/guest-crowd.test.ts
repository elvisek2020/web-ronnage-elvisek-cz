/**
 * G1 (docs/modules/guests.md „Místo pro začátečníky“): as many guests as may be in the world at once (GUESTS_MAX, default 10) begin in the same
 * moment beside the eight bots that may hunt there, and nobody is left without a creature. The numbers behind the default come from `runCrowd`
 * as well: with twenty a beginner looks four times as long as alone.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import { expect, it } from 'vitest';
import { mean, median, runCrowd } from './crowd';

const GUESTS = 10;
const SEEDS = [1, 2];
const MINUTES = 5;

it('ten beginners at once around Lipovec find the next creature in seconds', async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  const content = result.bundle;
  const bots = content.bots!.life.beginners!.hunters;
  const reports = SEEDS.map((seed) =>
    runCrowd({ content, people: GUESTS, bots, minutes: MINUTES, seed }),
  );
  const waits = reports.flatMap((report) => report.waits);
  const kills = reports.reduce((sum, report) => sum + report.kills, 0);
  const minutes = reports.reduce((sum, report) => sum + report.minutes, 0);
  // Measured 3.7 s, 2.3 s and 10 kills a minute, by hunters without a moment of rest: people are slower and leave more for the others.
  expect(mean(waits)).toBeLessThan(6);
  expect(median(waits)).toBeLessThan(4);
  expect(kills / minutes).toBeGreaterThan(5);
});
