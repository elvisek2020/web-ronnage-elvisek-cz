/** R2.3: the rules of a chain without a world: what follows a step, what a restart makes of it, how many come. */
import { EventChainSchema } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { testChain, testChainDrill } from '../../testing/chain-fixture';
import { atRest, nextState, restoredState, scaledCount, scaledTemplates } from './chain';

const CHAIN = testChain('zone.test');
const NOW = 1_000_000;

describe('chain of the fixture', () => {
  it('is valid content, like its drill', () => {
    for (const chain of [CHAIN, testChainDrill('zone.test')]) {
      expect(EventChainSchema.safeParse(chain).error).toBeUndefined();
    }
  });
});

describe('nextState', () => {
  const after = (step: string, outcome: 'success' | 'failure') =>
    nextState(CHAIN, step, outcome, NOW);

  it('goes along the graph', () => {
    expect(after('smoke', 'success')).toEqual({ step: 'trail', aftermath: null, nextAtMs: 0 });
    expect(after('smoke', 'failure').step).toBe('store');
    expect(after('store', 'success').step).toBe('trail');
  });

  it('rests with an aftermath or without; the pause counts from the end of the last step', () => {
    const nextAtMs = NOW + 60_000;
    expect(after('trail', 'success')).toEqual({
      step: null,
      aftermath: { id: 'quiet', untilMs: NOW + 40_000 },
      nextAtMs,
    });
    expect(after('store', 'failure').aftermath).toEqual({ id: 'smother', untilMs: NOW + 30_000 });
    expect(after('trail', 'failure')).toEqual({ step: null, aftermath: null, nextAtMs });
    expect(after('trail', 'failure')).toEqual(atRest(CHAIN, NOW));
  });
});

describe('restoredState', () => {
  const stored = { step: null, aftermath: null, aftermathLeftMs: 0, nextInMs: 0, ageMs: 0 };

  it('begins the step again up to max_age_s, then the chain rests, counted from when it was stored', () => {
    const at = (ageMs: number) => restoredState(CHAIN, { ...stored, step: 'trail', ageMs }, NOW);
    expect(at(100_000).step).toBe('trail');
    expect(at(100_001)).toEqual({ step: null, aftermath: null, nextAtMs: NOW });
    const slow = { ...CHAIN, pause_s: 500 };
    expect(restoredState(slow, { ...stored, step: 'trail', ageMs: 200_000 }, NOW).nextAtMs).toBe(
      NOW + 300_000,
    );
  });

  it('gives up a step the content does not know and a chain that only a command starts', () => {
    expect(restoredState(CHAIN, { ...stored, step: 'gone' }, NOW).step).toBeNull();
    const drill = testChainDrill('zone.test');
    expect(restoredState(drill, { ...stored, step: 'spark' }, NOW).step).toBeNull();
  });

  it('keeps what is left of the aftermath and of the pause', () => {
    const row = { ...stored, aftermath: 'quiet', aftermathLeftMs: 5000, nextInMs: 20_000 };
    expect(restoredState(CHAIN, row, NOW)).toEqual({
      step: null,
      aftermath: { id: 'quiet', untilMs: NOW + 5000 },
      nextAtMs: NOW + 20_000,
    });
    expect(restoredState(CHAIN, { ...row, aftermathLeftMs: 0 }, NOW).aftermath).toBeNull();
    expect(restoredState(CHAIN, { ...row, aftermath: 'gone' }, NOW).aftermath).toBeNull();
  });

  it('nothing lasts longer than the content says, whatever clock the row was written by', () => {
    const year = 365 * 24 * 3_600_000;
    const row = { ...stored, aftermath: 'quiet', aftermathLeftMs: year, nextInMs: year };
    expect(restoredState(CHAIN, row, NOW)).toEqual({
      step: null,
      aftermath: { id: 'quiet', untilMs: NOW + 40_000 },
      nextAtMs: NOW + 60_000,
    });
  });
});

describe('scaledCount', () => {
  const scale = { per_fighter: 0.7, max_fighters: 5, radius_m: 60 };

  it('is the plain number for one, grows by 0.7 for each and stops at max_fighters', () => {
    expect([0, 1, 2, 3, 4, 5, 9].map((n) => scaledCount(2, scale, n))).toEqual([
      2, 2, 4, 5, 7, 8, 8,
    ]);
    // 10 × 1.7 is a hair above 17 in floats: still 17.
    expect(scaledCount(10, scale, 2)).toBe(17);
  });

  it('scales every group for itself, in the order of the content', () => {
    const mobs = [
      { mob: 'mob.a' as const, count: 1 },
      { mob: 'mob.b' as const, count: 2 },
    ];
    expect(scaledTemplates(mobs, scale, 1)).toEqual(['mob.a', 'mob.b', 'mob.b']);
    expect(scaledTemplates(mobs, scale, 2)).toHaveLength(6);
  });
});
