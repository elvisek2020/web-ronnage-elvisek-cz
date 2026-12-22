import { describe, expect, it } from 'vitest';
import { formatTickTimes, TickTimer } from './tick-timer';

describe('TickTimer', () => {
  it('summarises mean, nearest-rank p99 and max', () => {
    const timer = new TickTimer();
    for (let i = 1; i <= 100; i++) {
      timer.start(1000 * i);
      timer.stop(1000 * i + i / 10);
    }
    timer.stop(5); // without start: ignored
    const times = timer.summary();
    expect(times.ticks).toBe(100);
    expect(times.meanMs).toBeCloseTo(5.05, 6);
    expect(times.p99Ms).toBeCloseTo(9.9, 6);
    expect(times.maxMs).toBeCloseTo(10, 6);
    expect(formatTickTimes(times)).toBe(
      'mean 5.05 ms, p50 5.00 ms, p99 9.90 ms, max 10.00 ms over 100 ticks',
    );
  });

  it('reports no ticks', () => {
    expect(formatTickTimes(new TickTimer().summary())).toBe('n/a (no ticks)');
  });
});
