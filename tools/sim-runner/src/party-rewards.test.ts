/**
 * D1 (docs/milestones/D1.md §8): what an hour with friends gives, out of the engine over the real content, against the table of the design (§3.4, measured from outside before a
 * line of it was written). The numbers of `balance.party.reward` are right as long as company costs nobody much, being carried pays badly and three strong ones do not run away.
 * That drops of a crew are the drops of one kill and nobody without a hand gets anything, says `packages/sim/src/modules/party/kills.test.ts` in a thousand random kills.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { friendsFight, mage, warden, type Friend, type FriendsResult } from './friends';

const FIGHTS = 20;
const [BUCK, FOX] = ['mob.linden_buck', 'mob.russet_fox'] as const;
const [BOAR, SLAG] = ['mob.vale_boar', 'mob.slag_boar'] as const;

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
});

const known = new Map<string, FriendsResult>();
/** The same fight is asked for by several tests. */
function hour(who: readonly Friend[], mob: string, count = 1): FriendsResult {
  const key = JSON.stringify([who, mob, count]);
  let result = known.get(key);
  if (!result) known.set(key, (result = friendsFight({ content, who, mob, count }, FIGHTS)));
  return result;
}

/** Eight fights: enough for a gate, too few for a table. */
const short = (who: readonly Friend[], mob: string, count = 1): FriendsResult =>
  friendsFight({ content, who, mob, count }, 8);

/** Thousands of experience an hour, by the order of the party. */
const TABLE: readonly { who: readonly Friend[]; mob: string; count: number; k: number[] }[] = [
  { who: [mage(20, { step: 1 }), mage(4)], mob: FOX, count: 1, k: [69.5, 48.6] },
  { who: [mage(20, { step: 1 }), mage(4)], mob: FOX, count: 2, k: [95.3, 66.5] },
  {
    who: [mage(20, { step: 2 }), warden(14, { step: 2 }), mage(4)],
    // The design had 74.7: there the first spell of the friend came too late for every tenth fox.
    ...{ mob: FOX, count: 3, k: [83, 49.9, 58.4] },
  },
  { who: [warden(14), warden(14)], mob: BOAR, count: 1, k: [127.6, 127.6] },
  { who: [warden(14), warden(14)], mob: BOAR, count: 3, k: [221.4, 221.4] },
  { who: [mage(20), warden(14)], mob: BOAR, count: 1, k: [11.9, 119.4] },
  { who: [mage(20), warden(14)], mob: SLAG, count: 1, k: [155.2, 130.8] },
  { who: [mage(20), mage(4)], mob: SLAG, count: 1, k: [110, 22.4] },
  { who: [mage(20), warden(14), mage(4)], mob: SLAG, count: 1, k: [141.3, 119.1, 28.7] },
  { who: [warden(20), mage(20)], mob: SLAG, count: 1, k: [166, 166] },
  { who: [warden(20), mage(20)], mob: SLAG, count: 3, k: [253.7, 253.7] },
  { who: [warden(20), warden(20), mage(20)], mob: SLAG, count: 4, k: [355.4, 355.4, 355.4] },
];
const nameOf = (who: readonly Friend[]) =>
  who
    .map(
      ({ classId, level, step }) =>
        `${classId.slice(6)} ${level}${step === undefined ? '' : ' in step'}`,
    )
    .join(' + ');

describe('an hour with friends', () => {
  it.each(TABLE.map((row) => ({ ...row, name: nameOf(row.who) })))(
    '$name against $count x $mob',
    ({ who, mob, count, k }) => {
      const result = hour(who, mob, count);
      expect(result.won, result.line).toBe(1);
      k.forEach((thousand, i) => {
        const ratio = result.xpPerHour[i]! / (1000 * thousand);
        expect(ratio, result.line).toBeGreaterThan(0.95);
        expect(ratio, result.line).toBeLessThan(1.05);
      });
    },
    180_000,
  );

  it('never gives three strong ones more than 1.65 of the best hour of one of them alone', () => {
    const alone = Math.max(
      ...[1, 2, 3].map((count) => hour([warden(20)], SLAG, count).xpPerHour[0]!),
    );
    for (const count of [3, 4]) {
      const result = hour([warden(20), warden(20), mage(20)], SLAG, count);
      expect(Math.max(...result.xpPerHour), result.line).toBeLessThanOrEqual(1.65 * alone);
    }
  }, 180_000);

  it('gives a little one carried to slag boars less than foxes at home', () => {
    const home = hour([mage(4)], FOX).xpPerHour[0]!;
    for (const who of [
      [mage(20), mage(4)],
      [mage(20), warden(14), mage(4)],
    ]) {
      const result = hour(who, SLAG);
      expect(result.xpPerHour.at(-1)!, result.line).toBeLessThan(home);
    }
  }, 180_000);
});

/** Creatures somebody of this level hunts. */
const GROUND: Readonly<Record<number, string>> = {
  ...{ 1: 'mob.pasture_piglet', 2: BUCK, 3: BUCK, 4: FOX, 8: 'mob.shore_doe' },
  ...{ 12: 'mob.orchard_wasp', 14: BOAR },
};

describe('in step with the weaker one', () => {
  it.each([1, 2, 3])(
    'gives a mage of 4 more than being carried, %i at once',
    (count) => {
      for (const [carried, inStep] of [
        [
          [mage(20), mage(4)],
          [mage(20, { step: 1 }), mage(4)],
        ],
        [
          [warden(20), mage(4)],
          [warden(20, { step: 1 }), mage(4)],
        ],
        [
          [mage(20), warden(14), mage(4)],
          [mage(20, { step: 2 }), warden(14, { step: 2 }), mage(4)],
        ],
      ] as const) {
        const [a, b] = [hour(carried, FOX, count), hour(inStep, FOX, count)];
        expect(b.xpPerHour.at(-1)!, `${a.line}\n${b.line}`).toBeGreaterThan(a.xpPerHour.at(-1)!);
        expect(b.dealt.at(-1)!, b.line).toBeGreaterThan(a.dealt.at(-1)!);
      }
    },
    180_000,
  );

  /** Beside a body up to a third stronger nobody is carried: 8 beside 4 and 20 beside 14 are company and need no step. */
  it.each([
    { weak: 1, strong: [13, 20] },
    { weak: 3, strong: [8, 20] },
    { weak: 4, strong: [10, 13, 17, 23] },
    { weak: 8, strong: [17, 23] },
    { weak: 12, strong: [23] },
  ])(
    'is never worse for the weaker one than being carried: $weak beside $strong',
    ({ weak, strong }) => {
      strong.forEach((level, i) => {
        for (const [big, count] of [
          [i % 2 ? warden : mage, 1],
          [i % 2 ? mage : warden, 3],
        ] as const) {
          const carried = short([big(level), mage(weak)], GROUND[weak]!, count);
          const inStep = short([big(level, { step: 1 }), mage(weak)], GROUND[weak]!, count);
          const line = `${carried.line}\n${inStep.line}`;
          // The rest is the noise of eight fights.
          expect(inStep.xpPerHour[1]!, line).toBeGreaterThan(0.9 * carried.xpPerHour[1]!);
        }
      });
    },
    180_000,
  );

  it.each([1, 2, 3])(
    'leads no guest of %i to an evening for nothing',
    (level) => {
      // He wears what he begins with. They share a small creature, so it is less than alone; at something bigger it is as much.
      for (const small of [mage(level, { gear: 1 }), warden(level, { gear: 1 })]) {
        const alone = short([small], GROUND[level]!).xpPerHour[0]!;
        for (const who of [
          [warden(20, { step: 1 }), small],
          [mage(20, { step: 2 }), warden(14, { step: 2 }), small],
        ]) {
          const result = short(who, GROUND[level]!);
          expect(result.xpPerHour.at(-1)!, result.line).toBeGreaterThan(0.5 * alone);
        }
      }
    },
    180_000,
  );
});

describe('somebody who only stands there', () => {
  it('gets nothing, though the creatures strike him, and nobody is paid for a step beside him', () => {
    for (const mob of ['mob.ash_crawler', 'mob.gale_wolf']) {
      const beside = short([mage(20), warden(20, { idle: true })], mob);
      expect(beside.xpPerHour[1]!, beside.line).toBe(0);
    }
    const inStep = short([mage(20, { step: 1 }), warden(19, { idle: true })], FOX, 3);
    expect(inStep.xpPerHour[1]!, inStep.line).toBe(0);
    // Alone with a hand he is paid as today, by his own level: a tenth.
    expect(inStep.xpPerHour[0]!, inStep.line).toBeLessThan(20_000);
  }, 180_000);
});
