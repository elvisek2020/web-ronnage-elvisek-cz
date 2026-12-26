/**
 * R3 (docs/milestones/R3.md §5): are the two fights at the old lamp good ones? Real content, GAME_MODULES and hands, level 20, nobody else
 * around, only the first button, which the fight itself lends. It is a mirror, not an exam: whoever looks at the ground at all wins with three
 * draughts, in the gear of level 14 too, and in the minute it takes the new button has its moment. When the numbers move out of the bands,
 * change the content, never the bands.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import { encounterSkillsOf, type ContentBundle } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { guardianFight, type GuardianFight, type GuardianOptions } from './guardian';

const GOES = 'encounter.shadow_goes';
const STAYS = 'encounter.shadow_stays';
const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
}, 120_000);

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
const lineOf = (all: GuardianFight[]) =>
  JSON.stringify({
    won: all.filter(({ result }) => result === 'won').length,
    seconds: Math.round(mean(all.map(({ seconds }) => seconds))),
    drunk: mean(all.map(({ drunk }) => drunk)),
    marked: mean(all.map(({ marked }) => marked)),
    marks: mean(all.map(({ marks }) => marks)),
    broken: mean(all.map(({ broken }) => broken)),
    uses: mean(all.map(({ uses }) => uses)),
  });

describe.each([
  { classId: 'class.warden', encounterId: GOES, form: 'skill.brace' },
  { classId: 'class.warden', encounterId: STAYS, form: 'skill.open_wound' },
  { classId: 'class.rune_mage', encounterId: GOES, form: 'skill.light_circle' },
  { classId: 'class.rune_mage', encounterId: STAYS, form: 'skill.lightning' },
])('$classId tries $form ($encounterId)', ({ classId, encounterId, form }) => {
  const fights = (more: Partial<GuardianOptions>): GuardianFight[] =>
    SEEDS.map((seed) =>
      guardianFight({
        ...{ content, encounterId, classId, seed, countsUses: form },
        ...{ level: 20, gear: 'beacon', draughts: 3, dodge: 0.8, ...more },
      }),
    );
  const shareOf = (all: GuardianFight[]) =>
    all.filter(({ result }) => result === 'won').length / all.length;

  it.each(['beacon', 'highland'] as const)('in %s who leaves four of five marks wins', (gear) => {
    const all = fights({ gear });
    expect(shareOf(all), lineOf(all)).toBeGreaterThanOrEqual(0.95);
    const seconds = mean(all.map((one) => one.seconds));
    expect(seconds, lineOf(all)).toBeGreaterThan(45);
    expect(seconds, lineOf(all)).toBeLessThan(150);
  });

  it('nobody is hurt by a mark who answers all of them', () => {
    const all = fights({ dodge: 1 });
    expect(all.map(({ taken }) => taken.marks)).toEqual(all.map(() => 0));
    expect(shareOf(all), lineOf(all)).toBe(1);
  });

  it('the button that is tried has its moment, twice and more in a fight', () => {
    const all = fights({});
    expect(mean(all.map(({ uses }) => uses)), lineOf(all)).toBeGreaterThanOrEqual(2);
  });
});

// Not Lucerna: from the lamp her light, her shield and the healing rune carry her through every mark (100 % of 40).
it.each([
  { classId: 'class.warden', encounterId: GOES },
  { classId: 'class.warden', encounterId: STAYS },
  { classId: 'class.rune_mage', encounterId: STAYS },
])('no walkover: $classId loses most of $encounterId who looks at nothing', (fight) => {
  const all = SEEDS.map((seed) =>
    guardianFight({ ...fight, content, seed, level: 20, gear: 'beacon', draughts: 3, dodge: 0 }),
  );
  const won = all.filter(({ result }) => result === 'won').length;
  expect(won / all.length, lineOf(all)).toBeLessThanOrEqual(0.6);
});

it('nobody falls from full health by two marks in a row, not even in the dark', () => {
  for (const id of [GOES, STAYS]) {
    const shares = encounterSkillsOf(content.encounters![id]!)
      .flatMap((skill) => content.skills[skill]!.effects)
      .flatMap((effect) => (effect.kind === 'damage' ? [effect.hp_share ?? 1] : []))
      .sort((a, b) => b - a);
    expect(shares.length).toBeGreaterThan(1);
    expect(shares[0]! + shares[1]!).toBeLessThan(0.8);
  }
});
