import { describe, expect, it } from 'vitest';
import {
  addSpeedCounters,
  classifySpeed,
  countPathSpeed,
  emptySpeedCounters,
  isRunningBot,
} from './run';

describe('isRunningBot', () => {
  const runners = (bots: number, share: number) =>
    Array.from({ length: bots }, (_, i) => i).filter((i) => isRunningBot(i, share));

  it('spreads the share evenly over the bots', () => {
    expect(runners(10, 0.5)).toEqual([1, 3, 5, 7, 9]);
    expect(runners(4, 1)).toEqual([0, 1, 2, 3]);
    expect(runners(4, 0)).toEqual([]);
    expect(runners(50, 0.5)).toHaveLength(25);
    expect(runners(50, 0.2)).toHaveLength(10);
    expect(runners(1, 0.5)).toEqual([]);
    expect(runners(2, 0.5)).toEqual([1]);
  });
});

describe('path speeds', () => {
  it('classifies walk, run and other speeds within 1e-6', () => {
    expect(classifySpeed(5, 5, 1.8)).toBe('walk');
    expect(classifySpeed(9.0000000001, 5, 1.8)).toBe('run');
    expect(classifySpeed(6, 5, 1.8)).toBe('other');
    // The old run factor 1.4 (7 m/s) is "other" once the server runs at 1.8.
    expect(classifySpeed(7, 5, 1.8)).toBe('other');
    // run_factor 1: running is walking.
    expect(classifySpeed(5, 5, 1)).toBe('walk');
  });

  it('counts paths, re-timed ones and distinct unexpected speeds', () => {
    const counters = emptySpeedCounters();
    countPathSpeed(counters, { speed: 5 }, 5, 1.8);
    countPathSpeed(counters, { speed: 9, retimed: true }, 5, 1.8);
    countPathSpeed(counters, { speed: 6 }, 5, 1.8);
    countPathSpeed(counters, { speed: 6 }, 5, 1.8);
    expect(counters).toEqual({ walk: 1, run: 1, other: 2, retimed: 1, otherSpeeds: [6] });
    const total = emptySpeedCounters();
    addSpeedCounters(total, counters);
    addSpeedCounters(total, { walk: 2, run: 0, other: 1, retimed: 0, otherSpeeds: [6, 3] });
    expect(total).toEqual({ walk: 3, run: 1, other: 3, retimed: 1, otherSpeeds: [6, 3] });
  });
});
