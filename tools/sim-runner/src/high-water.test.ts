/**
 * P5 (docs/milestones/T2.md §8): the numbers of „Velká voda“: every branch alone by both classes of 20 in the gear of the shop, with one draught and four marks of
 * five left, nobody falls and no step is a stroll. How the chain itself goes by the sea: chain.test.ts.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { playChain, type ChainPlay, type Orders } from './chain-player';
import { MAGE, WARDEN } from './party';

const CHAIN = 'event.high_water';
const SEEDS = [1, 2, 3, 4];

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
});

const play = (classId: string, orders: Orders): ChainPlay[] =>
  SEEDS.map((seed) =>
    playChain({
      ...{ content, party: [classId], level: 20, gear: 'beacon', seed, orders, chainId: CHAIN },
    }),
  );

describe.each([WARDEN, MAGE])('„Velká voda“, %s of 20 alone', (classId) => {
  const WAYS: readonly { way: string; orders: Orders; steps: string[] }[] = [
    { way: 'the lamps lit, the boat held', orders: {}, steps: ['lamps', 'stranded'] },
    {
      ...{ way: 'the lamps lost, the track followed', orders: { lamps: 'lose' } },
      steps: ['lamps', 'dragged'],
    },
  ];
  it.each(WAYS)(
    '$way',
    ({ orders, steps }) => {
      for (const { aftermath, problems, rewards, steps: played, violations } of play(
        classId,
        orders,
      )) {
        expect([violations, problems]).toEqual([[], []]);
        expect(played.map(({ step }) => step)).toEqual(steps);
        expect(aftermath).toBe('calm_water');
        for (const { deaths, outcome, seconds, step } of played) {
          const isLost = Object.hasOwn(orders, step);
          expect(outcome, step).toBe(isLost ? 'failure' : 'success');
          if (isLost) continue;
          expect(deaths, step).toBe(0);
          expect(seconds, step).toBeGreaterThan(15);
          // The boat floats at the latest seven and a half minutes after the lamps burn.
          expect(seconds, step).toBeLessThan(450);
        }
        expect(rewards.filter(({ partial }) => !partial).length).toBeGreaterThan(0);
      }
    },
    120_000,
  );
});

// T2 `helpers_from`: a weaker friend is no burden. He lights lamps or strikes along, is paid by his own level, and the step stays as big as for one.
describe('„Velká voda“ with a friend', () => {
  it.each([
    { party: [WARDEN, MAGE], level: 12, gear: 'lakeside' },
    { party: [MAGE, WARDEN], level: 12, gear: 'lakeside' },
    { party: [WARDEN, MAGE], level: 4, gear: null },
    { party: [MAGE, WARDEN], level: 4, gear: null },
  ] as const)(
    '$party, the second one of $level: nothing is lost, both are paid',
    ({ party, level, gear }) => {
      for (const orders of [{}, { lamps: 'lose' }] as Orders[]) {
        const { problems, rewards, steps, violations } = playChain({
          ...{ content, party, level: 20, gear: 'beacon', seed: 5, orders, chainId: CHAIN },
          members: [
            { level: 20, gear: 'beacon' },
            { level, gear },
          ],
        });
        expect([violations, problems]).toEqual([[], []]);
        for (const { mostAlive, outcome, quietS, step } of steps) {
          expect(outcome, step).toBe(Object.hasOwn(orders, step) ? 'failure' : 'success');
          expect(quietS, step).toBeLessThanOrEqual(Object.hasOwn(orders, step) ? Infinity : 45);
          // As many as for one alone: two at each lamp, three in a wave.
          expect(mostAlive, step).toBeLessThanOrEqual(6);
        }
        const xpOf = (hero: number) =>
          rewards
            .filter(({ characterId }) => characterId === `hero-${hero}`)
            .reduce((sum, { xp }) => sum + xp, 0);
        expect(xpOf(1)).toBeGreaterThan(0);
        expect(xpOf(1)).toBeLessThan(xpOf(0));
      }
    },
    120_000,
  );
});
