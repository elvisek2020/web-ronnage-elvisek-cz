/**
 * P6 (docs/milestones/P6.md §5.2): what the ranks IV to VI do to the fights of an evening. Real content with all ranks open, GAME_MODULES and hands, level
 * 23 in the set of the last keeper with both pieces of the ninth voice. The ranks give new things to do, not a faster evening: at most a tenth
 * more an hour than with rank III, and every rule is seen in the fights it is made for. Strong ones: answers-deeper-strong.test.ts. When a number leaves its band,
 * look for the rule first, then turn a lever of `content/branches.yaml` (shares of the bolt, `from` of Opora, seconds of the staggers),
 * never the bands and never a percent on top.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { BranchAnswer, BranchRuleKind, ContentBundle } from '@ronnage/content-schema';
import { deeperRanksOf, ruleIn } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  answerFights,
  type AnswerFight,
  type AnswerFights,
  type Fighter,
  TURN_S,
} from './answers-fight';
import type { HandStyle } from './answers-hands';
import { buttonsOf } from './duel';

const WARDEN = 'class.warden';
const MAGE = 'class.rune_mage';
const CRAB = 'mob.tenant_crab';
const ADDER = 'mob.salt_adder';
const BULL = 'mob.dune_bull';
const FIGHTS = 40;
const OPEN = 6;

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  const { branches } = result.bundle;
  content = { ...result.bundle, branches: { ...branches!, open_ranks: OPEN } };
});

const memo = new Map<string, AnswerFights>();
/** The same fights are asked for by more than one test. */
function fights(options: Omit<AnswerFight, 'seed' | 'content'>, count = FIGHTS): AnswerFights {
  const key = JSON.stringify([options, count]);
  const known = memo.get(key) ?? answerFights({ content, ...options }, count);
  memo.set(key, known);
  return known;
}
/** Rank 0 = no answer. */
const fighter = (
  classId: string,
  answer: BranchAnswer,
  rank: number,
  level = 23,
  hand?: HandStyle,
): Fighter => ({
  ...{ classId, level, wear: 'keeper' },
  ...(rank > 0 ? { answer: { answer, rank } } : {}),
  ...(hand ? { hand } : {}),
});
/** So many at once in the middle of an evening. */
const herd = (one: Fighter, mob: string, count: number, some = FIGHTS) =>
  fights(
    {
      ...{ mob, count, party: [one] },
      ...(TURN_S[count] === undefined ? {} : { turnS: TURN_S[count] }),
    },
    some,
  );
/** The most somebody can hunt in an hour, by the best of these hands. */
const best = (hands: readonly Fighter[], mob: string, counts: readonly number[], some = FIGHTS) => {
  const cells = hands.flatMap((one) =>
    counts.map((count) => ({ one, count, hour: herd(one, mob, count).perHour })),
  );
  const most = Math.max(...cells.map(({ hour }) => hour));
  if (some === FIGHTS) return most;
  // Whoever hunts a tenth less than that is not the best one of a longer look either.
  const near = cells.filter(({ hour }) => hour >= 0.9 * most);
  return Math.max(...near.map(({ one, count }) => herd(one, mob, count, some).perHour));
};
/** A tenth more is the edge of the band. Forty fights say it to three or four of a hundred, so near the edge he looks longer. */
const MORE_FIGHTS = 120;
const NEAR = { below: 1.06, above: 1 };
function gainOf(
  now: readonly Fighter[],
  before: readonly Fighter[],
  mob: string,
  counts: readonly number[],
) {
  const look = (some: number) => {
    const [six, three] = [best(now, mob, counts, some), best(before, mob, counts, some)];
    const line = `${mob}: ${six.toFixed(0)} of ${three.toFixed(0)} an hour`;
    return { gain: six / three, line };
  };
  const first = look(FIGHTS);
  return first.gain <= NEAR.below && first.gain >= NEAR.above ? first : look(MORE_FIGHTS);
}
const lineOf = ({ won, seconds, perHour, hpLeft }: AnswerFights) =>
  `${(100 * won).toFixed(0)} % won, ${seconds.toFixed(1)} s, ${perHour.toFixed(0)}/h, ${(100 * hpLeft).toFixed(0)} % HP`;

const ANSWERS = [WARDEN, MAGE].flatMap((classId) =>
  (['stay', 'go'] as const).map((answer) => ({ classId, answer })),
);

it('a careful player has a hand for every rank, and none of them loses a button', () => {
  for (const { classId, answer } of ANSWERS) {
    const skillsAt = (rank: number) =>
      [
        ...new Set(
          buttonsOf(content, classId, 23, undefined, { answer, rank }).map(({ skill }) => skill),
        ),
      ].sort();
    for (const rank of [4, 5, 6]) expect(skillsAt(rank)).toEqual(skillsAt(3));
  }
});

describe.each(ANSWERS)('$classId who answers $answer', ({ classId, answer }) => {
  const own = (rank: number, level?: number, hand?: HandStyle) =>
    fighter(classId, answer, rank, level, hand);
  const isWall = classId === WARDEN && answer === 'stay';
  /** Four at once are the best hour of Hradba (R3: „four are hers“): a table that ends at three would miss it. */
  const counts = isWall ? [1, 2, 3, 4] : [1, 2, 3];
  /** Only Hradba presses her buttons in another order for the rules. It counts what is better: that one, or going on as before. */
  const hands = (rank: number, level?: number) =>
    isWall ? [own(rank, level), own(rank, level, 'plain')] : [own(rank, level)];

  it.each([CRAB, ADDER, BULL])('rank VI and %s: at most a tenth more an hour than III', (mob) => {
    const { gain, line } = gainOf(hands(6), [own(3)], mob, counts);
    expect(gain, line).toBeLessThanOrEqual(1.1);
    // Nobody pays for a rank that makes him worse.
    expect(gain, line).toBeGreaterThanOrEqual(0.97);
    const [none, six] = [best([own(0)], mob, [1, 2, 3]), best(hands(6), mob, [1, 2, 3])];
    expect(six / none, `${line}, without an answer ${none.toFixed(0)}`).toBeLessThanOrEqual(1.3);
    const [one, before] = [herd(own(6), mob, 1), herd(own(3), mob, 1)];
    expect(one.perHour / before.perHour, lineOf(one)).toBeLessThanOrEqual(1.08);
  });

  it.each([
    { rank: 4, level: 21, mobs: isWall ? [CRAB, ADDER] : [CRAB] },
    { rank: 5, level: 22, mobs: isWall ? [CRAB, ADDER] : [CRAB] },
    { rank: 4, level: 23, mobs: [CRAB] },
    { rank: 5, level: 23, mobs: [CRAB] },
  ])('rank $rank at level $level: the same', ({ rank, level, mobs }) => {
    for (const mob of mobs) {
      const { gain, line } = gainOf(hands(rank, level), [own(3, level)], mob, counts);
      expect(gain, line).toBeLessThanOrEqual(1.1);
      expect(gain, line).toBeGreaterThanOrEqual(0.97);
    }
  });

  it.each(answer === 'go' ? (['mashes', 'waits'] as const) : (['mashes'] as const))(
    'the rules give a hand that %s no more than a careful one',
    (hand) => {
      const six = [own(6, 23, hand)];
      for (const before of [own(3, 23, hand), own(3)]) {
        const { gain, line } = gainOf(six, [before], BULL, counts.slice(1));
        expect(gain, line).toBeLessThanOrEqual(1.1);
      }
    },
  );

  it('too many are too many as before', () => {
    const [count, atMost] = answer === 'go' ? [4, 0.4] : [6, 0.1];
    for (const rank of [4, 5, 6]) {
      const crowd = herd(own(rank), CRAB, count);
      expect(crowd.won, `${rank}: ${lineOf(crowd)}`).toBeLessThanOrEqual(atMost);
    }
  });
});

it('Hradba wins against four dune bulls as often as with rank III', () => {
  const [before, now] = [3, 6].map((rank) => herd(fighter(WARDEN, 'stay', rank), BULL, 4));
  expect(now!.won, `${lineOf(now!)}; III: ${lineOf(before!)}`).toBeGreaterThanOrEqual(
    before!.won - 0.05,
  );
});

it.each([
  { answer: 'stay', other: 'stay' },
  { answer: 'go', other: 'stay' },
  { answer: 'stay', other: 'go' },
] as const)(
  'a warden who answers $answer with a mage who answers $other: at most a tenth more an hour than the two with rank III',
  ({ answer, other }) => {
    const pair = (rank: number) =>
      Math.max(
        ...[2, 3, 4, 5, 6].map(
          (count) =>
            fights(
              {
                ...{ mob: CRAB, count },
                party: [fighter(WARDEN, answer, rank), fighter(MAGE, other, rank)],
              },
              30,
            ).perHour,
        ),
      );
    const [before, now] = [pair(3), pair(6)];
    expect(now / before, `${now.toFixed(0)} of ${before.toFixed(0)}`).toBeLessThanOrEqual(1.1);
    expect(now / before, `${now.toFixed(0)} of ${before.toFixed(0)}`).toBeGreaterThanOrEqual(0.97);
  },
);

/** The fight each rule is made for. */
const MADE_FOR: Readonly<
  Record<BranchRuleKind, Partial<AnswerFight> & { mob: string; atLeast?: number }>
> = {
  // Three crabs strike too softly for it when she gives back before she braces.
  held_readies: { mob: ADDER, count: 3 },
  // An opener: in every fight.
  turned_pulled: { mob: CRAB, count: 3, startM: 9, atLeast: 1 },
  returned_staggers: { mob: CRAB, count: 3 },
  fallen_passes: { mob: CRAB, count: 3, staggersFirst: true },
  comes_back: { mob: CRAB, count: 3 },
  fallen_renews: { mob: ADDER, count: 3 },
  stays_lit: { mob: CRAB, count: 6, party: [] },
  swallows_first: { mob: CRAB, count: 1 },
  broken_staggers: { mob: CRAB, count: 2 },
  full_jumps: { mob: CRAB, count: 3 },
  next_cast_at_once: { mob: CRAB, count: 3 },
  one_rune_is_enough: { mob: 'mob.ash_lord', draughts: 5, dodge: 0.8 },
};

describe.each(ANSWERS)('every rule of $classId who answers $answer is seen', (who) => {
  const { classId, answer } = who;

  it('in the fight it is made for, at least in every second one', () => {
    const now = { answer, rank: OPEN };
    const ranks = deeperRanksOf(content.branches, classId, now);
    expect(ranks).toHaveLength(3);
    for (const { rank, form, rule } of ranks) {
      const { atLeast = 0.5, party, ...fight } = MADE_FOR[rule.kind];
      const own = fighter(classId, answer, rank);
      const result = fights({
        ...fight,
        // The light is for two.
        party: party ? [fighter(WARDEN, 'stay', 3), own] : [own],
        ...(fight.count === undefined || party ? {} : { turnS: TURN_S[fight.count] }),
      });
      const seen = result.happened[rule.kind] ?? 0;
      expect(seen, `${form} ${rule.kind}: ${lineOf(result)}`).toBeGreaterThanOrEqual(atLeast);
      // And never by somebody who has not learned it.
      expect(ruleIn(content.branches, classId, { answer, rank: rank - 1 }, form)).toBeNull();
    }
    const three = herd(fighter(classId, answer, 3), CRAB, 3);
    expect(three.rules).toEqual({});
  });
});
