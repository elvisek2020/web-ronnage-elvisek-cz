/** M4.19 (docs/milestones/M4.19.md §4): the numbers of a load step and the guard, with an injected clock. */
import { describe, expect, it } from 'vitest';
import {
  createLoopMeter,
  LoadGuard,
  type LoopReading,
  quantile,
  type StepMeters,
  StepRecorder,
} from '../src/bots/load-recorder';

const QUIET: LoopReading = { p99Ms: 0, maxMs: 0 };
const settled = { place: 'gathered', count: 25, startedAtMs: 0, settleMs: 0 } as const;

function meters(readings: { loop?: LoopReading; cpuPct?: number; rssMb?: number[] } = {}) {
  const used = { loops: 0, stopped: 0 };
  const rss = [...(readings.rssMb ?? [])];
  const fake: StepMeters = {
    loop: () => {
      used.loops++;
      return { read: () => readings.loop ?? QUIET, stop: () => void used.stopped++ };
    },
    process: () => ({
      read: () => ({ cpuPct: readings.cpuPct ?? 0, rssMb: rss.shift() ?? 0 }),
    }),
  };
  return { fake, used };
}

describe('quantile', () => {
  it('is the nearest rank, exact on the edges', () => {
    const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
    expect([0.95, 0.99, 1].map((share) => quantile(hundred, share))).toEqual([95, 99, 100]);
    expect(quantile([7], 0.99)).toBe(7);
    expect(quantile([], 0.99)).toBe(0);
  });
});

describe('StepRecorder', () => {
  it('measures only after the settling time, but counts bots and failures from the start', () => {
    const { fake, used } = meters({
      loop: { p99Ms: 3.14, maxMs: 44.44 },
      cpuPct: 41.5,
      rssMb: [300, 420, 380],
    });
    const recorder = new StepRecorder({ ...settled, settleMs: 25_000 }, fake);
    recorder.tick(500);
    recorder.failed(2);
    recorder.counted(1, 0);
    recorder.sample({ nowMs: 1_000, bots: 25, players: 1 });
    recorder.tick(700);
    recorder.counted(9_000, 2_000);
    expect(recorder.measuredMs(20_000)).toBe(0);

    recorder.sample({ nowMs: 25_000, bots: 20, players: 3 });
    recorder.counted(1_000, 25_000);
    for (let ms = 1; ms <= 100; ms++) recorder.tick(ms);
    recorder.sample({ nowMs: 26_000, bots: 21, players: 2 });
    recorder.sample({ nowMs: 27_000, bots: 21, players: 2 });
    recorder.counted(1_500, 35_000);
    recorder.failed(1);
    expect(recorder.finish(35_400)).toEqual({
      place: 'gathered',
      count: 25,
      joined: 25,
      players: 3,
      seconds: 10,
      tickMeanMs: 50.5,
      tickP95Ms: 95,
      tickP99Ms: 99,
      tickMaxMs: 100,
      cpuPct: 41.5,
      rssMb: 420,
      loopP99Ms: 3.1,
      loopMaxMs: 44.4,
      msgsInPerS: 50,
      errors: 3,
    });
    expect(used).toEqual({ loops: 2, stopped: 2 });
  });

  it('a step that ends before it settled has the numbers of its start', () => {
    const recorder = new StepRecorder({ ...settled, settleMs: 25_000 }, meters().fake);
    recorder.sample({ nowMs: 1_000, bots: 3, players: 1 });
    for (let i = 0; i < 100; i++) recorder.tick(130);
    expect(recorder.finish(13_000)).toMatchObject({ joined: 3, seconds: 12, tickP99Ms: 130 });
  });

  it('has a row of zeros when nothing was measured', () => {
    const recorder = new StepRecorder(settled, meters().fake);
    expect(recorder.finish(1_000)).toMatchObject({ seconds: 0, tickP99Ms: 0, msgsInPerS: 0 });
  });
});

describe('LoadGuard', () => {
  const rules = { tick_p99_ms: 80, loop_p99_ms: 250, for_s: 10 };
  /** Runs one check per second; returns the second of the alarm. */
  function run(
    ticksOf: (second: number) => number[],
    loopOf: (second: number) => number = () => 0,
  ) {
    let second = 0;
    const guard = new LoadGuard(rules, {
      read: () => ({ p99Ms: loopOf(second), maxMs: 0 }),
      stop: () => {},
    });
    for (second = 1; second <= 60; second++) {
      for (const ms of ticksOf(second)) guard.tick(ms);
      if (guard.check(second * 1000)) return second;
    }
    return null;
  }
  const ten = (ms: number) => Array.from({ length: 10 }, () => ms);

  it('ends a test whose ticks are too long for 10 seconds without a break', () => {
    expect(run(() => ten(20))).toBeNull();
    expect(run((second) => ten(second < 5 ? 20 : 90))).toBe(15);
  });

  it('forgives one long tick and one bad second', () => {
    expect(run((second) => (second % 12 === 0 ? [300, ...ten(20)] : ten(20)))).toBeNull();
    expect(run((second) => ten(second === 7 ? 200 : 20))).toBeNull();
  });

  it('watches the event loop too, also when a stall hides every second reading', () => {
    expect(
      run(
        () => ten(20),
        () => 100,
      ),
    ).toBeNull();
    expect(
      run(
        () => ten(20),
        (second) => (second >= 3 && second % 2 === 1 ? 400 : 0),
      ),
    ).toBe(13);
  });
});

describe('createLoopMeter', () => {
  it('sees a blocked event loop and nothing much without one', async () => {
    const meter = createLoopMeter();
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    try {
      await wait(60);
      const until = performance.now() + 120;
      while (performance.now() < until);
      await wait(40);
      expect(meter.read().maxMs).toBeGreaterThan(80);
    } finally {
      meter.stop();
    }
  });
});
