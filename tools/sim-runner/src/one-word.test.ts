/**
 * P4 (docs/milestones/T2.md §8): the exam of the shoals, the stone that knows one word. Level 23, five grand draughts, a hundred fights a cell, because the
 * bands are the ones of the guardian and forty other seeds already stood on their edge once. When a cell leaves its band, a number of the
 * content moves, never the band.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import { encounterSkillsOf, type ClassId, type ContentBundle } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { HANDS } from './duel';
import { guardianFight, type GuardianFight } from './guardian';
import { wearOf, type Wear } from './wear';

const ENCOUNTER = 'encounter.one_word';
const SEEDS = Array.from({ length: 100 }, (_, i) => i + 1);

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
});

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
const fights = (classId: string, wear: Wear, dodge: number, seeds = SEEDS): GuardianFight[] =>
  seeds.map((seed) =>
    guardianFight({
      ...{ content, encounterId: ENCOUNTER, classId, level: 23, gear: 'beacon' },
      ...{ wear: wearOf(content, classId as ClassId, wear), seed, draughts: 5, dodge },
    }),
  );
const wonOf = (all: GuardianFight[]) => all.filter(({ result }) => result === 'won').length;
const lineOf = (all: GuardianFight[]) =>
  `${wonOf(all)} of ${all.length} won, ${mean(all.map(({ seconds }) => seconds)).toFixed(0)} s, ` +
  `${mean(all.map(({ marked }) => marked)).toFixed(1)} of ${mean(all.map(({ marks }) => marks)).toFixed(1)} marks`;

describe.each(Object.keys(HANDS))('the stone against %s', (classId) => {
  it.each([
    { wear: 'keeper', dodge: 0.8, atLeast: 0.8, atMost: 1 },
    { wear: 'keeper', dodge: 0.65, atLeast: 0, atMost: 0.7 },
    { wear: 'keeper', dodge: 0.4, atLeast: 0, atMost: 0.15 },
    { wear: 'beacon', dodge: 0.8, atLeast: 0.75, atMost: 1 },
  ] as const)('$wear, leaves $dodge: wins $atLeast to $atMost', (band) => {
    const all = fights(classId, band.wear, band.dodge);
    const share = wonOf(all) / all.length;
    expect(share, lineOf(all)).toBeGreaterThanOrEqual(band.atLeast);
    expect(share, lineOf(all)).toBeLessThanOrEqual(band.atMost);
  });

  it('nothing hits whoever leaves every mark, and he sees all three phases before the hurry', () => {
    const all = fights(classId, 'keeper', 1, SEEDS.slice(0, 40));
    expect(wonOf(all), lineOf(all)).toBe(all.length);
    for (const { marked, phase, seconds, stokes } of all) {
      expect(marked).toBe(0);
      expect(phase).toBe(3);
      expect(stokes).toBeGreaterThan(0);
      expect(seconds).toBeGreaterThan(90);
      expect(seconds).toBeLessThan(330);
    }
  });
});

it('nobody falls from full health by two marks in a row', () => {
  const [first, second] = encounterSkillsOf(content.encounters![ENCOUNTER]!)
    .flatMap((id) => content.skills[id]!.effects)
    .flatMap((effect) => (effect.kind === 'damage' ? [effect.hp_share ?? 1] : []))
    .sort((a, b) => b - a);
  expect(first! + second!).toBeLessThan(0.8);
});
