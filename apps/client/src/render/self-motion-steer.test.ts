/** M4.6: `SelfMotion` steer mode (prediction, offset decay, snap, null intent, ended acks). */
import {
  openCollisionGrid,
  steerStepUnits,
  stepWithCollision,
  toSteerUnits,
  fromSteerUnits,
  type CollisionGrid,
} from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import {
  STEER_GUARD_ACK_S,
  STEER_GUARD_M,
  STEER_STAND_TIMEOUT_S,
  SelfMotion,
  type AuthoritativeSample,
} from './self-motion';

const EAST = 16_384;
const SPEED = 5;
const TICK_MS = 100;
const standing = (x: number, z: number): AuthoritativeSample => ({
  x,
  z,
  heading: 0,
  moving: false,
});

function motionAt(x: number, z: number, grid: CollisionGrid | null = openCollisionGrid(200, 200)) {
  const motion = new SelfMotion(SPEED);
  motion.setTickMs(TICK_MS);
  motion.setCollisionGrid(grid);
  motion.authoritative(standing(x, z));
  return motion;
}

function run(motion: SelfMotion, seconds: number, dt = 1 / 50) {
  const frames = Math.round(seconds / dt);
  for (let i = 0; i < frames; i += 1) motion.update(dt);
  return motion.pose;
}

/** Like `run`, with a perfect, instant server state (auth = drawn position every frame). */
function runFollowing(motion: SelfMotion, seconds: number, dt = 1 / 50) {
  const frames = Math.round(seconds / dt);
  for (let i = 0; i < frames; i += 1) {
    motion.update(dt);
    motion.authoritative({ ...motion.pose, moving: true });
  }
  return motion.pose;
}

/** The server's position after `n` steps east from (x, z) on `grid` (same shared step). */
function serverAfter(grid: CollisionGrid, x: number, z: number, n: number) {
  let ux = toSteerUnits(x);
  let uz = toSteerUnits(z);
  const step = steerStepUnits(SPEED, TICK_MS);
  for (let i = 0; i < n; i += 1) {
    const r = stepWithCollision(grid, ux, uz, EAST, step);
    ux = r.x;
    uz = r.z;
  }
  return { x: fromSteerUnits(ux), z: fromSteerUnits(uz) };
}

/** Grid 40 × 40 m with a blocked column at x ∈ [20, 20.5). */
function wallGrid(): CollisionGrid {
  const grid = openCollisionGrid(40, 40);
  const blocked = new Uint8Array(grid.blocked);
  for (let row = 0; row < grid.rows; row += 1) blocked[row * grid.cols + 40] = 1;
  return { ...grid, blocked };
}

describe('SelfMotion steer mode', () => {
  it('predicts at once: walks east at the steering speed, heading π/2, walk animation', () => {
    const motion = motionAt(10, 10);
    expect(motion.steer(1, EAST, SPEED)).toBe(true);
    expect(motion.mode).toBe('steer');
    expect(motion.steeringSeq).toBe(1);
    const first = run(motion, 0.05);
    expect(first.x).toBeGreaterThan(10);
    const pose = run(motion, 0.95);
    // The first step is taken at once (11 steps by t = 1 s); drawn between the last two steps.
    expect(pose.x).toBeGreaterThan(14.9);
    expect(pose.x).toBeLessThanOrEqual(15.5);
    expect(pose.z).toBeCloseTo(10, 6);
    expect(pose.heading).toBeCloseTo(Math.PI / 2, 6);
    expect(pose.moving).toBe(true);
  });

  it('a perfect server ack changes nothing (zero error, zero shift)', () => {
    const grid = openCollisionGrid(200, 200);
    const motion = motionAt(10, 10, grid);
    motion.steer(7, EAST, SPEED);
    run(motion, 0.62);
    const before = motion.pose;
    const at = serverAfter(grid, 10, 10, 3);
    const result = motion.steerAck({ seq: 7, steps: 3, x: at.x, z: at.z, active: true });
    expect(result?.error).toBe(0);
    expect(result?.shiftX).toBe(0);
    expect(motion.pose).toEqual(before);
  });

  it('a correction below the snap distance becomes a decaying offset (no jump)', () => {
    const grid = openCollisionGrid(200, 200);
    const motion = motionAt(10, 10, grid);
    motion.steer(2, EAST, SPEED);
    run(motion, 0.42);
    const before = motion.pose;
    const at = serverAfter(grid, 10, 10, 2);
    const result = motion.steerAck({ seq: 2, steps: 2, x: at.x - 0.6, z: at.z, active: true });
    expect(result?.snapped).toBe(false);
    expect(result?.shiftX).toBeCloseTo(-0.6, 2);
    // Same frame: the drawn figure has not moved.
    motion.update(1e-6);
    expect(motion.pose.x).toBeCloseTo(before.x, 3);
    // Later the offset has faded: the figure walks on 0.6 m behind the old prediction.
    const after = run(motion, 1);
    // 15 steps by t = 1.42 s; drawn between steps 14 and 15.
    const expected = serverAfter(grid, 10, 10, 15).x - 0.6;
    expect(Math.abs(after.x - expected)).toBeLessThan(0.6);
  });

  it('a correction above STEER_SNAP_M snaps', () => {
    const motion = motionAt(10, 10);
    motion.steer(3, EAST, SPEED);
    run(motion, 0.3);
    const result = motion.steerAck({ seq: 3, steps: 2, x: 30, z: 10, active: true });
    expect(result?.snapped).toBe(true);
    motion.update(1e-6);
    expect(motion.pose.x).toBeGreaterThan(29);
    // The state still shows the old place, but acks flow: no guard snap back.
    run(motion, 0.2);
    expect(motion.mode).toBe('steer');
    expect(motion.pose.x).toBeGreaterThan(29);
  });

  it('entering steer mode keeps the drawn figure in place (offset to the server position)', () => {
    const motion = motionAt(10, 10);
    motion.authoritative(standing(10.5, 10));
    motion.steer(4, EAST, SPEED);
    motion.update(1e-6);
    expect(motion.pose.x).toBeCloseTo(10, 2);
    runFollowing(motion, 1.5);
    // The prediction started at the server position 10.5: the offset is gone.
    expect(motion.pose.x).toBeGreaterThan(10.5 + 6.9);
  });

  it('after a null intent the figure stands until its ack, then goes idle', () => {
    const motion = motionAt(10, 10);
    motion.steer(5, EAST, SPEED);
    run(motion, 0.5);
    motion.steer(6, null, SPEED);
    expect(motion.mode).toBe('steer');
    const standingAt = run(motion, 0.3);
    expect(standingAt.moving).toBe(false);
    const head = motion.pose.x;
    motion.steerAck({ seq: 6, steps: 0, x: head, z: 10, active: false });
    expect(motion.mode).toBe('idle');
    expect(motion.steeringSeq).toBeNull();
  });

  it('a null intent without ack leaves steer mode after STEER_STAND_TIMEOUT_S', () => {
    const motion = motionAt(10, 10);
    motion.steer(5, EAST, SPEED);
    run(motion, 0.3);
    motion.steer(6, null, SPEED);
    run(motion, STEER_STAND_TIMEOUT_S - 0.1);
    expect(motion.mode).toBe('steer');
    run(motion, 0.2);
    expect(motion.mode).toBe('idle');
  });

  it('an ack that ends the current intent (expired) stands the figure at the server position', () => {
    const motion = motionAt(10, 10);
    motion.steer(8, EAST, SPEED);
    run(motion, 1);
    const result = motion.steerAck({ seq: 8, steps: 4, x: 12, z: 10, active: false });
    expect(result?.ended).toBe(true);
    expect(motion.mode).toBe('idle');
    // Idle blends to the server position.
    motion.authoritative(standing(12, 10));
    expect(run(motion, 1).x).toBeCloseTo(12, 1);
  });

  it('acks of older intents are ignored; acks outside steer mode return null', () => {
    const motion = motionAt(10, 10);
    expect(motion.steerAck({ seq: 1, steps: 1, x: 1, z: 1, active: true })).toBeNull();
    motion.steer(9, EAST, SPEED);
    run(motion, 0.3);
    const before = motion.pose;
    const result = motion.steerAck({ seq: 4, steps: 2, x: 50, z: 50, active: false });
    expect(result?.error).toBeNull();
    expect(motion.mode).toBe('steer');
    motion.update(1e-6);
    expect(Math.abs(motion.pose.x - before.x)).toBeLessThan(0.1);
  });

  it('without a collision grid steering is not predicted', () => {
    const motion = motionAt(10, 10, null);
    expect(motion.steer(1, EAST, SPEED)).toBe(false);
    expect(motion.mode).toBe('idle');
    // The grid arrives: the next intent is predicted.
    motion.setCollisionGrid(openCollisionGrid(100, 100));
    expect(motion.steer(2, EAST, SPEED)).toBe(true);
  });

  it('the guard snaps to the server position when acks stopped and it is too far away', () => {
    const motion = motionAt(10, 10);
    motion.steer(1, EAST, SPEED);
    run(motion, 0.2);
    motion.authoritative(standing(10, 10 + STEER_GUARD_M + 1));
    run(motion, 0.05);
    // Acks may still come: no snap yet.
    expect(motion.mode).toBe('steer');
    run(motion, STEER_GUARD_ACK_S);
    expect(motion.mode).toBe('idle');
    expect(motion.pose.z).toBeCloseTo(10 + STEER_GUARD_M + 1, 6);
  });

  it('a click (intend), a stop or a rejection of the steer seq leaves steer mode', () => {
    const a = motionAt(10, 10);
    a.steer(1, EAST, SPEED);
    a.intend(2);
    expect(a.mode).toBe('idle');
    expect(a.pending).toBe(true);

    const b = motionAt(10, 10);
    b.steer(1, EAST, SPEED);
    b.stop(2);
    expect(b.mode).toBe('idle');

    const c = motionAt(10, 10);
    c.steer(1, EAST, SPEED);
    expect(c.reject(1)).toBe(true);
    expect(c.mode).toBe('idle');
  });

  it('a path for a newer click replaces steering', () => {
    const motion = motionAt(10, 10);
    motion.steer(1, EAST, SPEED);
    run(motion, 0.2);
    motion.intend(2);
    expect(motion.follow([10, 10, 10, 20], SPEED, 2)).toBe(true);
    expect(motion.mode).toBe('follow');
    expect(motion.steeringSeq).toBeNull();
  });

  it('pressed into a wall the figure stops at its edge and does not animate', () => {
    const motion = motionAt(18, 10, wallGrid());
    motion.steer(1, EAST, SPEED);
    const pose = run(motion, 2);
    expect(pose.x).toBeLessThan(20);
    expect(pose.x).toBeGreaterThan(19.9);
    expect(pose.moving).toBe(false);
  });

  it('steerSpeed changes the step length of the current intent', () => {
    const motion = motionAt(10, 10);
    motion.steer(1, EAST, SPEED);
    run(motion, 0.5);
    motion.steerSpeed(SPEED * 1.4);
    const start = motion.pose.x;
    const end = runFollowing(motion, 1).x;
    expect(end - start).toBeGreaterThan(6.5);
  });
});
