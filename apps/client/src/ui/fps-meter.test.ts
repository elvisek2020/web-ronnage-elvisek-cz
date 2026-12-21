import { describe, expect, it } from 'vitest';
import { FpsCounter } from './fps-meter';

/**
 * Feeds frames every `stepMs` from `startMs` up to `endMs` (timestamps computed from the index,
 * not accumulated, and the last one pinned to `endMs`); returns the non-null results.
 */
function run(counter: FpsCounter, startMs: number, endMs: number, stepMs: number): number[] {
  const results: number[] = [];
  const count = Math.round((endMs - startMs) / stepMs);
  for (let i = 0; i <= count; i++) {
    const fps = counter.frame(i === count ? endMs : startMs + i * stepMs);
    if (fps !== null) results.push(fps);
  }
  return results;
}

describe('FpsCounter', () => {
  it('reports the frame rate once per window', () => {
    const counter = new FpsCounter();
    expect(run(counter, 0, 1000, 1000 / 60)).toEqual([60]);
    expect(run(counter, 1000 + 1000 / 60, 2000, 1000 / 60)).toEqual([60]);
  });

  it('returns null for the first frame and inside a window', () => {
    const counter = new FpsCounter();
    expect(counter.frame(100)).toBeNull();
    expect(counter.frame(116)).toBeNull();
    expect(counter.frame(600)).toBeNull();
  });

  it('measures slow frame rates', () => {
    const counter = new FpsCounter();
    expect(run(counter, 0, 1000, 1000 / 30)).toEqual([30]);
    const slow = new FpsCounter();
    expect(run(slow, 0, 1000, 250)).toEqual([4]);
  });

  it('restarts after a long gap instead of averaging it in', () => {
    const counter = new FpsCounter();
    counter.frame(0);
    counter.frame(16);
    expect(counter.frame(5000)).toBeNull();
    expect(run(counter, 5000 + 1000 / 60, 6000, 1000 / 60)).toEqual([60]);
  });

  it('restarts when time goes backwards and after reset', () => {
    const counter = new FpsCounter();
    counter.frame(1000);
    expect(counter.frame(500)).toBeNull();
    counter.reset();
    expect(counter.frame(10_000)).toBeNull();
    expect(run(counter, 10_000 + 20, 11_000, 20)).toEqual([50]);
  });

  it('honours a custom window', () => {
    const counter = new FpsCounter(500);
    expect(run(counter, 0, 1000, 10)).toEqual([100, 100]);
  });
});
