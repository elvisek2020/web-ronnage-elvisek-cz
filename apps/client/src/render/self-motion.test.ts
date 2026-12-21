import { describe, expect, it } from 'vitest';
import {
  FOLLOW_LEAD_S,
  PREDICT_MAX_S,
  SNAP_ERROR_M,
  SelfMotion,
  type AuthoritativeSample,
} from './self-motion';

const SPEED = 5;
const standing = (x: number, z: number, heading = 0): AuthoritativeSample => ({
  x,
  z,
  heading,
  moving: false,
});
const walking = (x: number, z: number): AuthoritativeSample => ({ x, z, heading: 0, moving: true });

function placed(x = 0, z = 0): SelfMotion {
  const motion = new SelfMotion(SPEED);
  motion.authoritative(standing(x, z));
  return motion;
}

function run(motion: SelfMotion, seconds: number, dt = 1 / 60) {
  for (let t = 0; t < seconds - 1e-9; t += dt) motion.update(dt);
  return motion.pose;
}

describe('SelfMotion', () => {
  it('appears at the first authoritative position', () => {
    const motion = new SelfMotion(SPEED);
    expect(motion.known).toBe(false);
    motion.authoritative(standing(3, 4, 1));
    expect(motion.pose).toEqual({ x: 3, z: 4, heading: 1, moving: false });
    expect(motion.mode).toBe('idle');
  });

  it('starts walking towards a click at once (prediction)', () => {
    const motion = placed();
    motion.predict(10, 0, 1);
    expect(motion.mode).toBe('predict');
    const pose = motion.update(0.1);
    expect(pose.x).toBeCloseTo(0.5);
    expect(pose.z).toBeCloseTo(0);
    expect(pose.heading).toBeCloseTo(Math.PI / 2);
    expect(pose.moving).toBe(true);
    expect(motion.latestSeq).toBe(1);
  });

  it('gives up predicting without a path and returns to the server position', () => {
    const motion = placed();
    motion.predict(10, 0, 1);
    run(motion, PREDICT_MAX_S + 0.05);
    expect(motion.mode).toBe('idle');
    const pose = run(motion, 2);
    expect(pose.x).toBeLessThan(0.06);
  });

  it('adopts the server path from the displayed position without jumping', () => {
    const motion = placed();
    motion.predict(10, 0, 1);
    run(motion, 0.2);
    const before = motion.pose.x;
    expect(motion.follow([0, 0, 10, 0], SPEED, 1)).toBe(true);
    expect(motion.mode).toBe('follow');
    expect(motion.pose.x).toBeCloseTo(before);
    motion.authoritative(walking(0.5, 0));
    const pose = motion.update(0.1);
    expect(pose.x).toBeCloseTo(before + 0.5, 1);
  });

  it('ignores paths of superseded clicks', () => {
    const motion = placed();
    motion.predict(10, 0, 1);
    motion.predict(-10, 0, 2);
    expect(motion.follow([0, 0, 10, 0], SPEED, 1)).toBe(false);
    expect(motion.mode).toBe('predict');
    expect(motion.follow([0, 0, -10, 0], SPEED, 2)).toBe(true);
  });

  it('fades a sideways offset onto the path (detours)', () => {
    const motion = placed();
    motion.predict(5, 5, 1);
    run(motion, 0.3);
    expect(motion.pose.z).toBeGreaterThan(0.5);
    // The server routes along x first (e.g. around a house).
    motion.follow([0, 0, 6, 0, 6, 6], SPEED, 1);
    motion.authoritative(walking(0.3, 0));
    run(motion, 0.6);
    expect(Math.abs(motion.pose.z)).toBeLessThan(0.05);
    expect(motion.pose.heading).toBeCloseTo(Math.PI / 2);
  });

  it('never runs further ahead of the server than the lead band', () => {
    const motion = placed();
    motion.predict(20, 0, 1);
    motion.follow([0, 0, 20, 0], SPEED, 1);
    motion.authoritative(walking(0, 0));
    // The server is stuck at the start (lag): the figure stops at speed * FOLLOW_LEAD_S.
    run(motion, 2);
    expect(motion.pose.x).toBeLessThanOrEqual(SPEED * FOLLOW_LEAD_S + 0.05);
    expect(motion.pose.x).toBeGreaterThan(SPEED * FOLLOW_LEAD_S - 0.3);
  });

  it('catches up when it falls behind the server', () => {
    const motion = placed();
    motion.predict(20, 0, 1);
    motion.follow([0, 0, 20, 0], 1, 1);
    motion.authoritative(walking(2, 0));
    run(motion, 0.5);
    expect(motion.pose.x).toBeGreaterThan(1.9);
  });

  it('finishes the path when the server stands at its end', () => {
    const motion = placed();
    motion.predict(2, 0, 1);
    motion.follow([0, 0, 2, 0], SPEED, 1);
    motion.authoritative(walking(1, 0));
    run(motion, 0.2);
    motion.authoritative(standing(2, 0, Math.PI / 2));
    run(motion, 0.5);
    expect(motion.mode).toBe('idle');
    expect(motion.pose.x).toBeCloseTo(2, 1);
    expect(motion.pose.moving).toBe(false);
  });

  it('finishes a path shorter than one tick (the server never reports moving)', () => {
    const motion = placed();
    motion.predict(0.3, 0, 1);
    motion.follow([0, 0, 0.3, 0], SPEED, 1);
    run(motion, 0.2);
    expect(motion.mode).toBe('follow');
    motion.authoritative(standing(0.3, 0));
    run(motion, 0.1);
    expect(motion.mode).toBe('idle');
    expect(motion.pose.x).toBeCloseTo(0.3, 2);
  });

  it('stands and blends back to the server position after a rejection', () => {
    const motion = placed();
    motion.predict(10, 0, 1);
    run(motion, 0.3);
    expect(motion.reject(0)).toBe(false);
    expect(motion.reject(1)).toBe(true);
    expect(motion.mode).toBe('idle');
    const away = motion.pose.x;
    expect(away).toBeGreaterThan(1);
    // No snap: one frame moves only part of the way.
    expect(motion.update(1 / 60).x).toBeGreaterThan(away * 0.8);
    expect(run(motion, 1.5).x).toBeLessThan(0.06);
  });

  it('resumes the previous path when a new click is refused while walking', () => {
    const motion = placed();
    motion.predict(10, 0, 1);
    motion.follow([0, 0, 10, 0], SPEED, 1);
    motion.authoritative(walking(0.5, 0));
    run(motion, 0.2);
    motion.predict(0, 10, 2);
    run(motion, 0.1);
    motion.reject(2);
    expect(motion.mode).toBe('follow');
    motion.authoritative(walking(1.5, 0));
    run(motion, 0.5);
    expect(Math.abs(motion.pose.z)).toBeLessThan(0.05);
    expect(motion.pose.heading).toBeCloseTo(Math.PI / 2);
  });

  it('snaps when the error exceeds the threshold', () => {
    const motion = placed();
    motion.authoritative(standing(SNAP_ERROR_M + 1, 0));
    motion.update(1 / 60);
    expect(motion.pose.x).toBe(SNAP_ERROR_M + 1);
  });

  it('leaves an idle figure alone within the tolerance and blends small errors', () => {
    const motion = placed();
    motion.authoritative(standing(0.04, 0));
    motion.update(0.1);
    expect(motion.pose.x).toBe(0);
    motion.authoritative(standing(1, 0));
    const x = motion.update(0.1).x;
    expect(x).toBeGreaterThan(0);
    expect(x).toBeLessThan(1);
  });

  it('stops at once on a stop intent', () => {
    const motion = placed();
    motion.predict(10, 0, 1);
    run(motion, 0.2);
    motion.stop(2);
    expect(motion.mode).toBe('idle');
    expect(motion.latestSeq).toBe(2);
    expect(motion.follow([0, 0, 10, 0], SPEED, 1)).toBe(false);
  });

  it('forgets everything on clear', () => {
    const motion = placed();
    motion.predict(1, 1, 1);
    motion.clear();
    expect(motion.known).toBe(false);
    expect(motion.latestSeq).toBeNull();
    motion.authoritative(standing(7, 7));
    expect(motion.pose.x).toBe(7);
  });
});
