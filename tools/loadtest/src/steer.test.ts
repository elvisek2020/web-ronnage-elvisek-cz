import { encodeBlockedRuns, type ContentBundle } from '@ronnage/content-schema';
import type { SteerAckMessage, SteerMessage } from '@ronnage/protocol';
import type { CollisionGrid } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { BundleZoneError, seededRandom } from './nav';
import { isRunningBot } from './run';
import {
  ackSpeedMps,
  addSteerCounters,
  collisionGridFor,
  desyncStats,
  emptySteerCounters,
  isSteeringBot,
  isWallViolation,
  STEER_TIMING,
  SteerController,
  steerSpeedLimit,
  WALL_TOLERANCE_M,
} from './steer';

/** 10 x 10 cells of 0.5 m (5 x 5 m); column 4 (x in [2, 2.5)) is a wall. */
function wallGrid(): CollisionGrid {
  const cols = 10;
  const blocked = new Uint8Array(cols * cols);
  for (let row = 0; row < cols; row++) blocked[row * cols + 4] = 1;
  return { cols, rows: cols, cellSize: 0.5, blocked };
}

function ack(overrides: Partial<SteerAckMessage>): SteerAckMessage {
  return { seq: 1, steps: 1, tick: 1, x: 10, z: 10, active: true, ...overrides };
}

describe('isSteeringBot', () => {
  it('spreads the steering bots evenly over pairs, independent of --run', () => {
    const pick = (share: number, n = 8) =>
      Array.from({ length: n }, (_, i) => i).filter((i) => isSteeringBot(i, share));
    expect(pick(0)).toEqual([]);
    expect(pick(1)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(pick(0.5)).toEqual([2, 3, 6, 7]);
    expect(pick(0.25, 16)).toEqual([6, 7, 14, 15]);
    // With --run 0.5 (odd bots), half of the steering bots run.
    const steering = pick(0.5, 100);
    expect(steering).toHaveLength(50);
    expect(steering.filter((i) => isRunningBot(i, 0.5))).toHaveLength(25);
  });
});

describe('SteerController', () => {
  it('pauses first, then holds a random angle with heartbeats every 200 ms and releases it', () => {
    const steer = new SteerController(seededRandom(7), 0, false);
    expect(steer.state).toBe('pause');
    let now = 0;
    let first: SteerMessage | null = null;
    while (!first) {
      now += STEER_TIMING.tickMs;
      first = steer.tick(now, false);
      expect(now).toBeLessThanOrEqual(STEER_TIMING.pauseMaxMs + STEER_TIMING.tickMs);
    }
    expect(first.angle).not.toBeNull();
    expect(first.angle).toBeGreaterThanOrEqual(0);
    expect(first.angle).toBeLessThan(65_536);
    expect(first.seq).toBe(1);
    expect('run' in first).toBe(false);
    const started = now;
    const sent: Array<{ at: number; angle: number | null; seq: number }> = [];
    while (steer.state === 'hold') {
      now += STEER_TIMING.tickMs;
      const message = steer.tick(now, false);
      if (message) sent.push({ at: now, angle: message.angle, seq: message.seq });
    }
    const release = sent.at(-1)!;
    expect(release.angle).toBeNull();
    expect(release.seq).toBe(2);
    const held = release.at - started;
    expect(held).toBeGreaterThanOrEqual(STEER_TIMING.holdMinMs);
    expect(held).toBeLessThanOrEqual(STEER_TIMING.holdMaxMs + STEER_TIMING.tickMs);
    const heartbeats = sent.slice(0, -1);
    expect(heartbeats.every((h) => h.seq === 1 && h.angle === first.angle)).toBe(true);
    let last = started;
    for (const beat of heartbeats) {
      expect(beat.at - last).toBe(STEER_TIMING.heartbeatMs);
      last = beat.at;
    }
    expect(steer.counters).toMatchObject({
      intents: 1,
      heartbeats: heartbeats.length,
      releases: 1,
    });
  });

  it('puts run: true on new intents of running bots only', () => {
    const steer = new SteerController(() => 0, 0, true);
    const message = steer.tick(0, false);
    expect(message).toEqual({ angle: 0, seq: 1, run: true });
  });

  it('releases at once when blocked and starts nothing while blocked', () => {
    const steer = new SteerController(() => 0, 0, false);
    expect(steer.tick(0, false)?.angle).toBe(0);
    expect(steer.tick(100, true)).toEqual({ angle: null, seq: 2 });
    for (let now = 200; now < 5000; now += 100) expect(steer.tick(now, true)).toBeNull();
    expect(steer.tick(5000, false)).toEqual({ angle: 0, seq: 3 });
  });

  it('ends the hold when the server ends or refuses the intent', () => {
    const steer = new SteerController(() => 0, 0, false);
    steer.tick(0, false);
    expect(steer.currentSeq).toBe(1);
    steer.onAck(100, ack({ seq: 1, steps: 1, x: 0, z: 0 }), 100);
    expect(steer.state).toBe('hold');
    steer.onAck(300, ack({ seq: 1, steps: 3, active: false, ended: 'expired' }), 100);
    expect(steer.state).toBe('pause');
    expect(steer.counters.ended).toEqual({ expired: 1 });
    expect(steer.tick(400, false)).toBeNull(); // pausing: no heartbeat of the ended intent

    steer.tick(STEER_TIMING.pauseMaxMs + 1000, false);
    expect(steer.currentSeq).toBe(2);
    steer.onRejected(3000, 2, 'immobile');
    expect(steer.state).toBe('pause');
    expect(steer.counters.rejected).toEqual({ immobile: 1 });
    // An answer to an older intent does not touch the current one.
    steer.tick(10_000, false);
    steer.onRejected(10_100, 1, 'invalid');
    expect(steer.state).toBe('hold');
  });

  it('measures the ack speed and counts intervals above the limit', () => {
    const steer = new SteerController(() => 0, 0, false);
    const limit = steerSpeedLimit(5, 100);
    expect(steer.onAck(0, ack({ steps: 1, x: 0 }), 100, limit, 5)).toBeNull();
    expect(steer.onAck(0, ack({ steps: 3, x: 1 }), 100, limit, 5)).toBeCloseTo(5, 9);
    expect(steer.onAck(0, ack({ steps: 5, x: 2.5 }), 100, limit, 5)).toBeCloseTo(7.5, 9);
    // Against a wall: no progress in two steps.
    expect(steer.onAck(0, ack({ steps: 7, x: 2.5 }), 100, limit, 5)).toBe(0);
    expect(steer.counters).toMatchObject({ acks: 4, tooFast: 1, slowed: 1, maxSpeedMps: 7.5 });
  });

  it('keeps at most five wall violation examples', () => {
    const steer = new SteerController(() => 0, 0, false);
    for (let i = 0; i < 7; i++) steer.recordWallViolation('state', 2.2, i);
    expect(steer.counters.wallViolations).toBe(7);
    expect(steer.counters.wallExamples).toHaveLength(5);
    expect(steer.counters.wallExamples[0]).toBe('state (2.200, 0.000)');
  });
});

describe('ackSpeedMps / steerSpeedLimit', () => {
  it('compares only consecutive acks of one active intent', () => {
    const before = ack({ steps: 2, x: 0, z: 0 });
    expect(ackSpeedMps(before, ack({ steps: 4, x: 0.6, z: 0.8 }), 100)).toBeCloseTo(5, 9);
    expect(ackSpeedMps(undefined, before, 100)).toBeNull();
    expect(ackSpeedMps(before, ack({ seq: 2, steps: 4 }), 100)).toBeNull();
    expect(ackSpeedMps(before, ack({ steps: 2 }), 100)).toBeNull();
    expect(ackSpeedMps({ ...before, active: false }, ack({ steps: 4 }), 100)).toBeNull();
  });

  it('allows 2/1024 m of rounding per tick above the speed', () => {
    expect(steerSpeedLimit(7, 100)).toBeCloseTo(7 + 2 / 1024 / 0.1, 12);
    // A running step of 717 units at 10 Hz is within the limit of 7 m/s (run_factor 1.4) and one
    // of 922 units within the limit of 9 m/s (run_factor 1.8, 2026-12).
    expect((717 / 1024) * 10).toBeLessThanOrEqual(steerSpeedLimit(7, 100));
    expect((922 / 1024) * 10).toBeLessThanOrEqual(steerSpeedLimit(9, 100));
    expect((922 / 1024) * 10).toBeGreaterThan(steerSpeedLimit(7, 100));
  });
});

describe('isWallViolation', () => {
  const grid = wallGrid();

  it('accepts walkable cells and points within the tolerance of one', () => {
    expect(isWallViolation(grid, 1, 1)).toBe(false);
    expect(isWallViolation(grid, 2.5, 1)).toBe(false); // east face of the wall
    expect(isWallViolation(grid, 2.5 - WALL_TOLERANCE_M / 2, 1)).toBe(false); // quantised
    expect(isWallViolation(grid, 1.99, 1)).toBe(false);
  });

  it('flags points deep in the wall, outside the zone and non-finite input', () => {
    expect(isWallViolation(grid, 2.25, 1)).toBe(true);
    expect(isWallViolation(grid, -1, 1)).toBe(true);
    expect(isWallViolation(grid, 6, 1)).toBe(true);
    expect(isWallViolation(grid, Number.NaN, 1)).toBe(true);
  });

  it('checks acks exactly with tolerance 0', () => {
    expect(isWallViolation(grid, 2.5, 1, 0)).toBe(false);
    expect(isWallViolation(grid, 2.5 - 1 / 1024, 1, 0)).toBe(true);
    expect(isWallViolation(grid, 2 - 1 / 1024, 1, 0)).toBe(false);
  });
});

describe('collisionGridFor', () => {
  function content(map: boolean): ContentBundle {
    const cells = new Uint8Array(100);
    cells[55] = 1;
    return {
      zones: {
        'zone.a': {
          size: { width: 5, depth: 5 },
          ...(map ? { map: 'map.a' } : {}),
        },
      },
      maps: {
        'map.a': {
          nav: { cell_size_m: 0.5, cols: 10, rows: 10, blocked_runs: encodeBlockedRuns(cells) },
        },
      },
    } as unknown as ContentBundle;
  }

  it('decodes the map of the zone', () => {
    const grid = collisionGridFor(content(true), 'zone.a');
    expect(grid).toMatchObject({ cols: 10, rows: 10, cellSize: 0.5 });
    expect(grid.blocked[55]).toBe(1);
    expect(grid.blocked.reduce((a, b) => a + b, 0)).toBe(1);
  });

  it('opens a zone without a map and rejects unknown zones', () => {
    const grid = collisionGridFor(content(false), 'zone.a');
    expect(grid.blocked.every((cell) => cell === 0)).toBe(true);
    expect(() => collisionGridFor(content(true), 'zone.b')).toThrow(BundleZoneError);
  });
});

describe('addSteerCounters', () => {
  it('sums counts and keeps the fastest speed', () => {
    const into = emptySteerCounters();
    addSteerCounters(into, {
      ...emptySteerCounters(),
      intents: 2,
      ended: { expired: 1 },
      maxSpeedMps: 5,
    });
    addSteerCounters(into, {
      ...emptySteerCounters(),
      intents: 3,
      ended: { expired: 2, released: 1 },
      maxSpeedMps: 7,
    });
    expect(into).toMatchObject({ intents: 5, ended: { expired: 3, released: 1 }, maxSpeedMps: 7 });
  });
});

describe('desyncStats / recordReconcile', () => {
  it('records comparable errors and snaps and computes nearest-rank percentiles', () => {
    const controller = new SteerController(seededRandom(1), 0, false);
    controller.recordReconcile(null, false);
    controller.recordReconcile(0, false);
    controller.recordReconcile(0.7, true);
    expect(controller.counters.desyncErrors).toEqual([0, 0.7]);
    expect(controller.counters.desyncSnaps).toBe(1);
    expect(desyncStats([0.2, 0, 0.1], 0)).toMatchObject({ compared: 3, p50: 0.1, max: 0.2 });
    expect(desyncStats([], 0)).toMatchObject({ compared: 0, p95: null, max: null, nonZero: 0 });
  });
});
