/**
 * M4.6 (docs/milestones/M4.6.md §4.6): client prediction and reconciliation of keyboard steering.
 * The "server" here is a minimal event-time model of `movement.steer` + `steer_ack` (§3.2, §4.2,
 * §4.3) built on the same `stepWithCollision`; the real sim scenario lives in tools/sim-runner.
 */
import { describe, expect, it } from 'vitest';
import { STEER_SNAP_M, SteerPredictor, type SteerAckSample } from './steer-predictor';
import {
  fromSteerUnits,
  isUnitWalkable,
  openCollisionGrid,
  steerStepUnits,
  stepWithCollision,
  toSteerUnits,
  type CollisionGrid,
} from './steering';

const TICK_MS = 100;
const WALK = 5;
/** Running speed of the current balance: 5 m/s x run_factor 1.8 (7 m/s at 1.4 until 2026-12). */
const RUN = 5 * 1.8;
const E = 16_384;

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** 40 x 40 m with a wall column at x 20..20.5 for z 5..35 and a few pillars. */
function arena(): CollisionGrid {
  const grid = openCollisionGrid(40, 40);
  const blocked = new Uint8Array(grid.blocked.length);
  for (let row = 10; row < 70; row++) blocked[row * grid.cols + 40] = 1;
  for (const [c, r] of [
    [10, 10],
    [11, 10],
    [60, 60],
    [30, 50],
    [31, 51],
  ] as const) {
    blocked[r * grid.cols + c] = 1;
  }
  return { ...grid, blocked };
}

const predictor = (grid: CollisionGrid = openCollisionGrid(40, 40), historySize?: number) =>
  new SteerPredictor({
    grid,
    tickMs: TICK_MS,
    ...(historySize === undefined ? {} : { historySize }),
  });

const ack = (seq: number, steps: number, x: number, z: number, active = true): SteerAckSample => ({
  seq,
  steps,
  x,
  z,
  active,
});

describe('SteerPredictor: local stepping', () => {
  it('stands until an intent, then steps at once and every tickMs', () => {
    const p = predictor();
    p.reset(10, 10);
    expect(p.advance(500)).toBe(0);
    expect(p.position).toEqual({ x: 10, z: 10 });
    expect(p.seq).toBeNull();
    expect(p.steering).toBe(false);
    expect(p.heading).toBeNull();

    p.setIntent(1, E, WALK);
    expect(p.steering).toBe(true);
    expect(p.seq).toBe(1);
    expect(p.heading).toBeCloseTo(Math.PI / 2, 12);
    expect(p.advance(1)).toBe(1); // primed: no dead time after standing
    expect(p.position).toEqual({ x: 10.5, z: 10 });
    expect(p.moved).toBe(true);
    expect(p.advance(98)).toBe(0);
    expect(p.advance(1)).toBe(1);
    expect(p.position).toEqual({ x: 11, z: 10 });
  });

  it('caps the steps of one advance and drops the surplus time', () => {
    const p = predictor();
    p.reset(5, 5);
    p.setIntent(1, E, WALK);
    expect(p.advance(1_000)).toBe(5);
    expect(p.position.x).toBe(7.5);
    expect(p.advance(50)).toBe(0); // the surplus whole steps were dropped
    expect(p.advance(50)).toBe(1);
  });

  it('a new angle while steering does not re-prime; setSpeed changes the next steps', () => {
    const p = predictor();
    p.reset(5, 5);
    p.setIntent(1, E, WALK);
    p.advance(150); // 2 steps (primed + one), 50 ms into the phase
    expect(p.position.x).toBe(6);
    p.setIntent(2, 0, WALK);
    expect(p.advance(40)).toBe(0);
    expect(p.advance(10)).toBe(1);
    expect(p.position).toEqual({ x: 6, z: 5.5 });
    p.setSpeed(RUN);
    p.advance(100);
    expect(toSteerUnits(p.position.z) - toSteerUnits(5.5)).toBe(922);
  });

  it('interpolates the drawn position between the last two steps and settles when standing', () => {
    const p = predictor();
    p.reset(5, 5);
    p.setIntent(1, E, WALK);
    p.advance(0); // the primed step: drawn from its start towards it over the next tick
    expect(p.position).toEqual({ x: 5.5, z: 5 });
    expect(p.renderPosition()).toEqual({ x: 5, z: 5 });
    p.advance(50);
    expect(p.renderPosition().x).toBeCloseTo(5.25, 9);
    p.advance(100); // second step at 100 ms, 50 ms into the next phase
    expect(p.position.x).toBe(6);
    expect(p.renderPosition().x).toBeCloseTo(5.75, 9);
    p.setIntent(2, null, WALK);
    expect(p.steering).toBe(false);
    p.advance(25);
    expect(p.renderPosition().x).toBeCloseTo(5.875, 9);
    p.advance(25); // a standing tick: the drawn position reaches the head
    expect(p.renderPosition()).toEqual({ x: 6, z: 5 });
    expect(p.moved).toBe(false);
    expect(p.position).toEqual({ x: 6, z: 5 });
  });

  it('slides along a wall exactly like the shared step and reports moved=false when stuck', () => {
    const grid = arena();
    const p = predictor(grid);
    p.reset(19, 20);
    p.setIntent(1, E, WALK);
    p.advance(0);
    p.advance(300);
    expect(p.position.x).toBe(fromSteerUnits(40 * 512 - 1));
    expect(p.moved).toBe(false);
    p.setIntent(2, 8_192, WALK); // south-east: slides south along the wall
    p.advance(100);
    expect(p.moved).toBe(true);
    expect(p.position.x).toBe(fromSteerUnits(40 * 512 - 1));
    expect(p.position.z).toBe(fromSteerUnits(toSteerUnits(20) + 362));
  });
});

describe('SteerPredictor: reconcile', () => {
  it('zero error and no shift against a perfect server model', () => {
    const p = predictor();
    p.reset(10, 10);
    let sx = toSteerUnits(10);
    let sz = toSteerUnits(10);
    p.setIntent(7, 20_000, WALK);
    const unit = steerStepUnits(WALK, TICK_MS);
    p.advance(0);
    for (let n = 1; n <= 20; n++) {
      const r = stepWithCollision(openCollisionGrid(40, 40), sx, sz, 20_000, unit);
      sx = r.x;
      sz = r.z;
      const result = p.reconcile(ack(7, n, fromSteerUnits(sx), fromSteerUnits(sz)));
      expect(result).toEqual({ error: 0, shiftX: 0, shiftZ: 0, snapped: false, ended: false });
      p.advance(100);
    }
  });

  it('rebases on a corrected step and replays the later steps', () => {
    const p = predictor();
    p.reset(10, 10);
    p.setIntent(1, E, WALK);
    p.advance(0);
    p.advance(500); // 6 steps: x = 13
    expect(p.position.x).toBe(13);
    // the server says step 3 ended 0.25 m further north (z - 0.25)
    const result = p.reconcile(ack(1, 3, 11.5, 9.75));
    expect(result.error).toBe(0.25);
    expect(result.shiftX).toBe(0);
    expect(result.shiftZ).toBe(-0.25);
    expect(result.snapped).toBe(false);
    expect(p.position).toEqual({ x: 13, z: 9.75 });
    // entries up to step 3 are gone; step 5 still matches the replayed history
    expect(p.reconcile(ack(1, 5, 12.5, 9.75)).error).toBe(0);
    expect(p.reconcile(ack(1, 3, 11.5, 9.75)).error).toBeNull();
  });

  it('snaps above STEER_SNAP_M', () => {
    const p = predictor();
    p.reset(10, 10);
    p.setIntent(1, 0, WALK);
    p.advance(0);
    p.advance(100);
    const near = p.reconcile(ack(1, 1, 12, 10.5));
    expect(near.snapped).toBe(false);
    expect(Math.hypot(near.shiftX, near.shiftZ)).toBeLessThanOrEqual(STEER_SNAP_M);
    const far = p.reconcile(ack(1, 2, 20, 11));
    expect(far.snapped).toBe(true);
    expect(far.error).toBe(8);
    expect(p.position).toEqual({ x: 20, z: 11 });
  });

  it('ignores acks whose step aged out of the ring and matches the newer ones', () => {
    const p = predictor(openCollisionGrid(40, 40), 8);
    p.reset(5, 5);
    p.setIntent(1, E, WALK);
    p.advance(0);
    for (let i = 0; i < 19; i++) p.advance(100); // 20 steps, only 13..20 kept
    const before = p.position;
    expect(p.reconcile(ack(1, 3, 1, 1))).toEqual({
      error: null,
      shiftX: 0,
      shiftZ: 0,
      snapped: false,
      ended: false,
    });
    expect(p.position).toEqual(before);
    expect(p.reconcile(ack(1, 15, 12.5, 5)).error).toBe(0);
  });

  it('the server applied an intent longer than the client: rebase without an error', () => {
    const p = predictor();
    p.reset(10, 10);
    p.setIntent(1, E, WALK);
    p.advance(0);
    p.advance(100); // 2 steps east: x 11
    p.setIntent(2, 0, WALK);
    p.advance(100); // 1 step south: z 10.5
    expect(p.position).toEqual({ x: 11, z: 10.5 });
    // the server applied 3 steps of intent 1 before intent 2 arrived
    const result = p.reconcile(ack(1, 3, 11.5, 10));
    expect(result.error).toBeNull();
    expect(result.shiftX).toBe(0.5);
    expect(p.position).toEqual({ x: 11.5, z: 10.5 });
    // its first step of intent 2 then matches
    expect(p.reconcile(ack(2, 1, 11.5, 10.5)).error).toBe(0);
  });

  it('the server ran ahead in the current intent: the step counter catches up', () => {
    const p = predictor();
    p.reset(10, 10);
    p.setIntent(1, E, WALK);
    p.advance(0); // 1 step
    const result = p.reconcile(ack(1, 3, 11.5, 10));
    expect(result.error).toBeNull();
    expect(p.position).toEqual({ x: 11.5, z: 10 });
    p.advance(100); // local step 4
    expect(p.reconcile(ack(1, 4, 12, 10)).error).toBe(0);
  });

  it('an ended current intent stands the predictor on the server position', () => {
    const p = predictor();
    p.reset(10, 10);
    p.setIntent(1, E, WALK);
    p.advance(0);
    p.advance(300); // 4 steps
    const result = p.reconcile(ack(1, 2, 11, 10, false));
    expect(result).toMatchObject({ ended: true, error: 0, shiftX: -1, shiftZ: 0 });
    expect(p.steering).toBe(false);
    expect(p.moved).toBe(false);
    expect(p.position).toEqual({ x: 11, z: 10 });
    expect(p.advance(500)).toBe(0);
    expect(p.position).toEqual({ x: 11, z: 10 });
    expect(p.renderPosition()).toEqual({ x: 11, z: 10 });
  });

  it('adopts the server position on the ack of the current null intent; ignores unknown seqs', () => {
    const p = predictor();
    p.reset(10, 10);
    p.setIntent(1, E, WALK);
    p.advance(0);
    p.setIntent(2, null, WALK);
    p.advance(200);
    expect(p.reconcile(ack(9, 4, 30, 30)).error).toBeNull();
    expect(p.position).toEqual({ x: 10.5, z: 10 });
    const result = p.reconcile(ack(2, 0, 11, 10, false));
    expect(result).toMatchObject({ ended: true, error: null, shiftX: 0.5 });
    expect(p.position).toEqual({ x: 11, z: 10 });
    // a stale ack of the old intent changes nothing now
    expect(p.reconcile(ack(1, 0, 3, 3, false)).shiftX).toBe(0);
  });
});

/**
 * Event-time model of client + server with latency (§9.1 in small): the client runs frames of
 * `frameMs`, sends every intent change (uplink delay), the server ticks every 100 ms at its own
 * phase, applies arrived messages (new seq = new intent, steps restart), steps and acks per §3.2
 * (first applied step, every 2 ticks, the end), and acks arrive after the downlink delay.
 */
function desyncRun(options: {
  seed: number;
  ticks: number;
  oneWayMs: number;
  jitterMs: number;
  grid: CollisionGrid;
  speed: number;
  frameMs: number;
}): { errors: number[]; wallViolations: number } {
  const { grid, speed } = options;
  const random = prng(options.seed);
  const delay = () => options.oneWayMs + random() * options.jitterMs;
  const start = { x: 10, z: 20 };
  const p = new SteerPredictor({ grid, tickMs: TICK_MS });
  p.reset(start.x, start.z);
  const unit = steerStepUnits(speed, TICK_MS);

  type Msg = { at: number; seq: number; angle: number | null };
  type Ack = SteerAckSample & { at: number };
  const uplink: Msg[] = [];
  const downlink: Ack[] = [];
  let lastUp = 0;
  let lastDown = 0;

  // server state
  let sx = toSteerUnits(start.x);
  let sz = toSteerUnits(start.z);
  let sSeq = -1;
  let sAngle: number | null = null;
  let sActive = false;
  let sSteps = 0;
  let sentSeq = -1;
  let sentSteps = 0;
  let sentActive = false;
  let wallViolations = 0;
  const phase = 37;
  let nextTick = phase;

  // client input schedule
  let seq = 0;
  let holdUntil = 0;
  const errors: number[] = [];
  const endMs = options.ticks * TICK_MS;

  for (let t = 0; t <= endMs; t += options.frameMs) {
    // server ticks due before this frame
    while (nextTick <= t) {
      while (uplink.length > 0 && (uplink[0] as Msg).at <= nextTick) {
        const m = uplink.shift() as Msg;
        if (m.seq === sSeq) continue;
        sSeq = m.seq;
        sAngle = m.angle;
        sSteps = 0;
        sActive = m.angle !== null;
      }
      if (sActive && sAngle !== null) {
        const r = stepWithCollision(grid, sx, sz, sAngle, unit);
        sx = r.x;
        sz = r.z;
        sSteps += 1;
        if (!isUnitWalkable(grid, sx, sz)) wallViolations += 1;
      }
      const send =
        (sSeq !== sentSeq && (sSteps > 0 || !sActive)) ||
        (sActive && sSteps - sentSteps >= 2) ||
        (sSeq === sentSeq && sentActive && !sActive);
      if (send && sSeq >= 0) {
        const at = Math.max(lastDown, nextTick + delay());
        lastDown = at;
        downlink.push({
          at,
          seq: sSeq,
          steps: sSteps,
          x: fromSteerUnits(sx),
          z: fromSteerUnits(sz),
          active: sActive,
        });
        sentSeq = sSeq;
        sentSteps = sSteps;
        sentActive = sActive;
      }
      nextTick += TICK_MS;
    }
    // acks that arrived
    while (downlink.length > 0 && (downlink[0] as Ack).at <= t) {
      const a = downlink.shift() as Ack;
      const result = p.reconcile(a);
      if (result.error !== null) errors.push(result.error);
    }
    // input changes: hold an angle 5-30 ticks, sometimes stand 0-10 ticks
    if (t >= holdUntil) {
      seq += 1;
      const stand = random() < 0.2;
      const angle = stand ? null : Math.floor(random() * 65_536);
      const hold = stand ? Math.floor(random() * 11) : 5 + Math.floor(random() * 26);
      holdUntil = t + Math.max(1, hold) * TICK_MS;
      p.setIntent(seq, angle, speed);
      const at = Math.max(lastUp, t + delay());
      lastUp = at;
      uplink.push({ at, seq, angle });
    }
    p.advance(options.frameMs);
  }
  return { errors, wallViolations };
}

function percentile(values: readonly number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
}

describe('SteerPredictor: desync under latency (event-time model)', () => {
  it('a constant intent in the open has zero error at 150 ms RTT', () => {
    const grid = openCollisionGrid(200, 200);
    const p = new SteerPredictor({ grid, tickMs: TICK_MS });
    p.reset(100, 100);
    // client steps at frames of 16 ms from t = 0, server ticks at 37 + 100n after 75 ms uplink
    p.setIntent(1, 5_000, WALK);
    const unit = steerStepUnits(WALK, TICK_MS);
    let sx = toSteerUnits(100);
    let sz = toSteerUnits(100);
    const acks: (SteerAckSample & { at: number })[] = [];
    for (let n = 1; n <= 40; n++) {
      const r = stepWithCollision(grid, sx, sz, 5_000, unit);
      sx = r.x;
      sz = r.z;
      if (n === 1 || n % 2 === 1) {
        acks.push({ ...ack(1, n, fromSteerUnits(sx), fromSteerUnits(sz)), at: 137 + n * 100 });
      }
    }
    for (let t = 0; t < 4_000; t += 16) {
      while (acks.length > 0 && (acks[0] as { at: number }).at <= t) {
        expect(p.reconcile(acks.shift() as SteerAckSample).error).toBe(0);
      }
      p.advance(16);
    }
  });

  it('keeps p95 well under 0.5 m with random intents, walls, 75 ms ± 20 ms each way', () => {
    const results = [1, 2, 3, 4, 5].map((seed) =>
      desyncRun({
        seed,
        ticks: 600,
        oneWayMs: 75,
        jitterMs: 20,
        grid: arena(),
        speed: seed % 2 === 0 ? RUN : WALK,
        frameMs: 1000 / 60,
      }),
    );
    const errors = results.flatMap((r) => r.errors);
    expect(results.reduce((n, r) => n + r.wallViolations, 0)).toBe(0);
    expect(errors.length).toBeGreaterThan(500);
    const p50 = percentile(errors, 0.5);
    const p95 = percentile(errors, 0.95);
    const max = Math.max(...errors);
    // measured (M4.6): p50 0, p95 ~0.5 step at most; corrections at intent changes are at most
    // about one step (0.5 m walking, 0.9 m running).
    expect(p50).toBe(0);
    expect(p95).toBeLessThan(0.5);
    expect(max).toBeLessThanOrEqual(2 * fromSteerUnits(steerStepUnits(RUN, TICK_MS)) + 1e-9);
  });
});

describe('ground that slows (P1)', () => {
  /** Water from x 20 on: nobody makes more than 5 m/s there. */
  const make = (from = 20) => {
    const state = { from };
    const p = new SteerPredictor({
      ...{ grid: openCollisionGrid(60, 40), tickMs: TICK_MS },
      speedAt: (x, _z, dryMps) => (x >= state.from ? Math.min(WALK, dryMps) : dryMps),
    });
    p.reset(18, 20);
    p.setIntent(1, E, RUN);
    return { p, state };
  };
  const xOf = (p: SteerPredictor) => p.position.x;

  it('a step is as fast as the place it begins at says', () => {
    const { p } = make();
    const xs = Array.from({ length: 6 }, () => (p.advance(TICK_MS), xOf(p)));
    const steps = xs.map((x, i) => Math.round((x - (xs[i - 1] ?? 18)) * 10) / 10);
    // The first call makes two steps, to 19.8; the third begins on dry ground and ends in the water.
    expect(steps).toEqual([1.8, 0.9, 0.5, 0.5, 0.5, 0.5]);
  });

  it('a replay asks again: a correction over the waterline changes the steps behind it', () => {
    const { p } = make();
    for (let i = 0; i < 5; i++) p.advance(TICK_MS);
    // Five steps ago the server was already in the water.
    const result = p.reconcile(ack(1, 1, 20.1, 20));
    expect(result.error).toBeGreaterThan(1);
    expect(xOf(p)).toBeCloseTo(20.1 + 5 * 0.5, 2);
  });

  it('the sea may move while one stands in it, and a new speed counts on dry ground', () => {
    const { p, state } = make(0);
    p.advance(TICK_MS);
    const wet = xOf(p);
    state.from = 100;
    p.advance(TICK_MS);
    expect(xOf(p) - wet).toBeCloseTo(0.9, 2);
    p.setSpeed(WALK);
    const before = xOf(p);
    p.advance(TICK_MS);
    expect(xOf(p) - before).toBeCloseTo(0.5, 2);
  });
});
