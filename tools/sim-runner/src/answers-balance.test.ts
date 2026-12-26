/**
 * R3 (docs/milestones/R3.md §7.1): what the two answers of each class do to the fights of an evening. Real content, GAME_MODULES and hands,
 * level 20 in the best gear of the shops. Whoever stays wins against a crowd that is the end of the class today and hunts hardly faster;
 * whoever goes hunts about a tenth faster and pays for it in a crowd. When the numbers move out of the bands, look for the rule, then change
 * the content, never the bands. The private guardian is asked in guardian.test.ts.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { BranchAnswer, ContentBundle } from '@ronnage/content-schema';
import { changedPlaces } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  answerFights,
  type AnswerFight,
  type AnswerFights,
  type Fighter,
  TURN_S,
} from './answers-fight';
import { buttonsOf, HANDS, pressedOf } from './duel';

const WARDEN = 'class.warden';
const MAGE = 'class.rune_mage';
const BOAR = 'mob.slag_boar';
/** A strong one somebody of level 20 beats alone. */
const LORD = 'mob.ash_lord';
const FIGHTS = 40;
const RANKS = [1, 2, 3] as const;

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
}, 120_000);

const memo = new Map<string, AnswerFights>();
/** The same fights are asked for by more than one test. */
function fights(options: Omit<AnswerFight, 'seed' | 'content'>, count = FIGHTS): AnswerFights {
  const key = JSON.stringify([options, count]);
  const known = memo.get(key) ?? answerFights({ content, ...options }, count);
  memo.set(key, known);
  return known;
}
const fighter = (classId: string, answer?: BranchAnswer, rank = 0): Fighter =>
  answer === undefined ? { classId } : { classId, answer: { answer, rank } };
/** So many boars at once in the middle of an evening. */
const boars = (one: Fighter, count: number) =>
  fights({
    ...{ mob: BOAR, count, party: [one] },
    ...(TURN_S[count] === undefined ? {} : { turnS: TURN_S[count] }),
  });
const lord = (one: Fighter) => fights({ mob: LORD, party: [one], draughts: 5, dodge: 0.8 });
const lineOf = ({ won, seconds, perHour, hpLeft }: AnswerFights) =>
  `${(100 * won).toFixed(0)} % won, ${seconds.toFixed(1)} s, ${perHour.toFixed(0)}/h, ${(100 * hpLeft).toFixed(0)} % HP`;
const best = (one: Fighter) => Math.max(...[1, 2, 3].map((count) => boars(one, count).perHour));

it('a careful player presses every button of every answer, and at the place of the old one', () => {
  for (const classId of Object.keys(HANDS)) {
    const places = buttonsOf(content, classId, 20).map(pressedOf).sort();
    for (const answer of ['stay', 'go'] as const) {
      for (const rank of RANKS) {
        const now = { answer, rank };
        const buttons = buttonsOf(content, classId, 20, undefined, now);
        expect(buttons.map(pressedOf).sort()).toEqual(places);
        const forms = changedPlaces(content.branches, classId, now).map(({ form }) => form);
        expect(forms).toHaveLength(rank);
        expect(buttons.map(({ skill }) => skill)).toEqual(expect.arrayContaining(forms));
      }
    }
  }
});

const ANSWERS = [WARDEN, MAGE].flatMap((classId) =>
  (['stay', 'go'] as const).map((answer) => ({ classId, answer })),
);

describe.each(ANSWERS)('$classId who answers $answer', ({ classId, answer }) => {
  it.each(RANKS)(
    'rank %i: three at once are still a fight he wins, and nobody gets rich',
    (rank) => {
      const own = fighter(classId, answer, rank);
      const three = boars(own, 3);
      expect(three.won, lineOf(three)).toBeGreaterThanOrEqual(0.8);
      const [today, now] = [best(fighter(classId)), best(own)];
      expect(now / today, `${now.toFixed(0)} of ${today.toFixed(0)} an hour`).toBeLessThanOrEqual(
        1.25,
      );
    },
  );
});

describe.each([WARDEN, MAGE])('%s', (classId) => {
  it('who stays: hardly faster with one creature, and four at once are his', () => {
    const today = boars(fighter(classId), 1);
    for (const rank of RANKS) {
      const one = boars(fighter(classId, 'stay', rank), 1);
      expect(one.perHour / today.perHour, `${rank}: ${lineOf(one)}`).toBeLessThanOrEqual(1.08);
    }
    const four = boars(fighter(classId, 'stay', 3), 4);
    expect(four.won, lineOf(four)).toBeGreaterThanOrEqual(0.85);
    const before = boars(fighter(classId), 4);
    expect(before.won, lineOf(before)).toBeLessThanOrEqual(0.65);
  });

  it('who goes: a little faster with one creature, much with a strong one, and four are his end', () => {
    const today = boars(fighter(classId), 1);
    for (const rank of RANKS) {
      const one = boars(fighter(classId, 'go', rank), 1);
      const gain = one.perHour / today.perHour;
      expect(gain, `${rank}: ${lineOf(one)}`).toBeGreaterThanOrEqual(1.04);
      expect(gain, `${rank}: ${lineOf(one)}`).toBeLessThanOrEqual(1.15);
    }
    const [before, now] = [lord(fighter(classId)), lord(fighter(classId, 'go', 3))];
    expect(now.won, lineOf(now)).toBeGreaterThanOrEqual(0.95);
    expect(now.seconds / before.seconds, lineOf(now)).toBeLessThanOrEqual(0.92);
    const four = boars(fighter(classId, 'go', 3), 4);
    expect(four.won, lineOf(four)).toBeLessThanOrEqual(0.15);
  });
});

it('Hradba stays in the marks of a strong one and he staggers for it', () => {
  const strong = lord(fighter(WARDEN, 'stay', 1));
  expect(strong.held).toBeGreaterThan(1);
  expect(strong.seconds / lord(fighter(WARDEN)).seconds).toBeLessThanOrEqual(0.95);
});

it('two who stay carry six creatures to the end, which a warden and a mage of today do not', () => {
  const pair = (rank: number) =>
    fights({
      ...{ mob: BOAR, count: 6 },
      party: rank
        ? [fighter(WARDEN, 'stay', rank), fighter(MAGE, 'stay', rank)]
        : [fighter(WARDEN), fighter(MAGE)],
    });
  const [today, now] = [pair(0), pair(3)];
  expect(now.won, lineOf(now)).toBe(1);
  expect(now.alive, lineOf(now)).toBeGreaterThanOrEqual(1.9);
  expect(today.alive, lineOf(today)).toBeLessThanOrEqual(1.3);
});

it('a friend of level 12 with three boars on him stands beside the first button of Lucerna', () => {
  const friend: Fighter = { classId: WARDEN, level: 12, gear: 'lakeside' };
  const beside = (one: Fighter) => fights({ mob: BOAR, count: 3, party: [one, friend] });
  const [today, light] = [beside(fighter(MAGE)), beside(fighter(MAGE, 'stay', 1))];
  expect(today.lastStands).toBeLessThanOrEqual(0.2);
  expect(light.lastStands, lineOf(light)).toBeGreaterThanOrEqual(0.95);
});

it.each(ANSWERS)(
  'lent at level 14 ($classId, $answer): an evening of hunting and a strong creature go on as usual',
  ({ classId, answer }) => {
    const party = (answered: boolean): Fighter[] => [
      {
        ...{ classId, level: 14, gear: 'highland' },
        ...(answered ? { answer: { answer, rank: 3 } } : {}),
      },
    ];
    const evening = (answered: boolean) =>
      fights({ mob: 'mob.barrow_viper', party: party(answered), turnS: TURN_S[1]! }, 20);
    const [today, now] = [evening(false), evening(true)];
    expect(now.won, lineOf(now)).toBe(1);
    expect(now.perHour / today.perHour, lineOf(now)).toBeGreaterThan(0.9);
    expect(now.perHour / today.perHour, lineOf(now)).toBeLessThan(1.25);
    // Nothing of what the character does not know yet, neither as a button nor through one.
    const unknown = content.classes[classId]!.skills.filter(
      (id) => content.skills[id]!.level_required > 14,
    );
    expect(unknown.length).toBeGreaterThan(0);
    for (const id of unknown) expect(now.uses[id]).toBeUndefined();
    const strong = fights(
      { mob: 'mob.oneeyed_greyback', party: party(true), draughts: 5, dodge: 0.8 },
      20,
    );
    expect(strong.won, lineOf(strong)).toBe(1);
  },
);
