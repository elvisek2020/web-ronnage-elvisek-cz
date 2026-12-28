/**
 * D1 „Srovnat krok“ (docs/milestones/D1.md §8, design §4.2): does the weaker friend play when the stronger one takes his strength? Out of the engine over the real content. Everybody
 * strikes the same creature; against the strong ones they leave four marks of five and carry three draughts.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { friendsFight, mage, warden, type Friend } from './friends';

const FIGHTS = 20;
const [BUCK, FOX] = ['mob.linden_buck', 'mob.russet_fox'] as const;
const [STONESHELL, STAG] = ['mob.ancient_stoneshell', 'mob.whitehead_stag'] as const;
const PAIR = [mage(20, { step: 1 }), mage(4)];
const TRIO = [mage(20, { step: 2 }), warden(14, { step: 2 }), mage(4)];

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
});

const fight = (who: readonly Friend[], mob: string, count = 1) =>
  friendsFight({ content, who, mob, count }, FIGHTS);
const strongFight = (who: readonly Friend[], mob: string) =>
  friendsFight({ content, who, mob, dodge: 0.8, draughts: 3, limitS: 300 }, FIGHTS);

describe('the friend of 4 beside a mage of 20', () => {
  it.each([
    { mob: BUCK, carried: [0.1, 0.25], inStep: [0.33, 0.6], seconds: 1.7 },
    { mob: FOX, carried: [0.1, 0.25], inStep: [0.4, 0.62], seconds: 1.6 },
  ])(
    '$mob: does a third to a half in step',
    ({ mob, carried, inStep, seconds }) => {
      const [asHeIs, stepped] = [fight([mage(20), mage(4)], mob), fight(PAIR, mob)];
      expect(asHeIs.dealt[1]!, asHeIs.line).toBeGreaterThan(carried[0]!);
      expect(asHeIs.dealt[1]!, asHeIs.line).toBeLessThan(carried[1]!);
      expect(stepped.dealt[1]!, stepped.line).toBeGreaterThan(inStep[0]!);
      expect(stepped.dealt[1]!, stepped.line).toBeLessThan(inStep[1]!);
      expect(stepped.seconds / asHeIs.seconds, stepped.line).toBeGreaterThan(seconds);
      expect(stepped.stands, stepped.line).toEqual([1, 1]);
    },
    180_000,
  );

  it('all three: a fifth to a third, and everybody stands', () => {
    const result = fight(TRIO, FOX);
    expect(result.dealt[2]!, result.line).toBeGreaterThan(0.18);
    expect(result.dealt[2]!, result.line).toBeLessThan(0.34);
    expect(result.stands, result.line).toEqual([1, 1, 1]);
  }, 180_000);

  it('his own gear hardly matters', () => {
    const [mageInStep, wardenInStep] = TRIO as [Friend, Friend];
    const poor = fight([mageInStep, wardenInStep, mage(4, { gear: 1 })], FOX);
    expect(poor.dealt[2]!, poor.line).toBeGreaterThan(0.15);
  }, 180_000);
});

describe('a strong creature nobody of 4 beats alone', () => {
  it('Prastarý kamenokrunýř and Bělohlavý jelen fall to a pair and to all three', () => {
    expect(strongFight([mage(4)], STONESHELL).won).toBe(0);
    const pair = strongFight(PAIR, STONESHELL);
    expect(pair.won, pair.line).toBeGreaterThanOrEqual(0.9);
    expect(pair.dealt[1]!, pair.line).toBeGreaterThan(0.35);
    for (const mob of [STONESHELL, STAG]) {
      const trio = strongFight(TRIO, mob);
      expect(trio.won, trio.line).toBe(1);
      expect(Math.min(...trio.stands), trio.line).toBeGreaterThanOrEqual(0.9);
      expect(trio.dealt[2]!, trio.line).toBeGreaterThan(0.2);
    }
  }, 180_000);
});

describe('what the step pays the strong one', () => {
  const few = (who: readonly Friend[], mob: string, count = 3) =>
    friendsFight({ content, who, mob, count }, 6);
  /** The best hour of somebody of 20 alone that was found. */
  const bestAlone = (kind: typeof mage) => few([kind(20)], 'mob.cliff_vole').xpPerHour[0]!;

  it('is about half of his own best hour with a friend of 1 to 4, whatever they hunt', () => {
    for (const [kind, friends] of [
      [mage, [1, 2, 3, 4]],
      [warden, [1, 4]],
    ] as const) {
      const alone = bestAlone(kind);
      for (const friend of friends)
        for (const mob of ['mob.linden_roe', FOX]) {
          const result = few([kind(20, { step: 1 }), mage(friend)], mob);
          expect(result.xpPerHour[0]! / alone, result.line).toBeLessThan(0.67);
        }
    }
  }, 180_000);

  /** It was a farm: the pay did not ask what fell, and beside a friend one level lower the body of 20 loses nothing. */
  it('is nothing for small creatures beside a friend nearly as strong', () => {
    for (const [kind, own, friend] of [
      [mage, 20, 19],
      [mage, 20, 18],
      [mage, 20, 12],
      [warden, 20, 19],
      [mage, 23, 22],
    ] as const)
      for (const [mob, count] of [
        [FOX, 3],
        [BUCK, 8],
      ] as const) {
        const result = few([kind(own, { step: 1 }), mage(friend)], mob, count);
        // Hunting for himself gives him twenty times as much.
        expect(result.xpPerHour[0]!, result.line).toBeLessThan(10_000);
      }
  }, 180_000);

  it('is no trade on the ground of the friend either', () => {
    const alone = bestAlone(mage);
    for (const [friend, mob] of [
      [18, 'mob.gale_wolf'],
      [12, 'mob.orchard_wasp'],
      [8, 'mob.shore_doe'],
    ] as const) {
      const result = few([mage(20, { step: 1 }), mage(friend)], mob);
      expect(result.xpPerHour[0]! / alone, result.line).toBeLessThan(0.6);
    }
  }, 180_000);

  it('is more for a strong creature than for a small one', () => {
    const [shell, buck, fox] = [strongFight(PAIR, STONESHELL), fight(PAIR, BUCK), fight(PAIR, FOX)];
    expect(shell.xp[0]!, shell.line).toBeGreaterThan(5 * buck.xp[0]!);
    expect(shell.xp[0]!, shell.line).toBeGreaterThan(1.5 * fox.xp[0]!);
  }, 180_000);
});
