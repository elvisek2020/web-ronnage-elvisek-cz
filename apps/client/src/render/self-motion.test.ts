import { describe, expect, it } from 'vitest';
import {
  FOLLOW_LEAD_S,
  PENDING_TIMEOUT_S,
  SNAP_ERROR_M,
  START_TIMEOUT_S,
  SelfMotion,
  errorLimitM,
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

/** Distance of a point from the polyline given as flat `[x0, z0, x1, z1, …]`. */
function distanceToPolyline(flat: readonly number[], x: number, z: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i + 3 < flat.length; i += 2) {
    const ax = flat[i] as number;
    const az = flat[i + 1] as number;
    const bx = flat[i + 2] as number;
    const bz = flat[i + 3] as number;
    const lengthSq = (bx - ax) ** 2 + (bz - az) ** 2;
    const t =
      lengthSq > 0
        ? Math.min(Math.max(((x - ax) * (bx - ax) + (z - az) * (bz - az)) / lengthSq, 0), 1)
        : 0;
    best = Math.min(best, Math.hypot(x - (ax + (bx - ax) * t), z - (az + (bz - az) * t)));
  }
  return best;
}

/**
 * Server stand-in: walks `flat` at `speed` from `startS` and reports its position every tick
 * (10 Hz), like the state patches do.
 */
function serverWalk(flat: readonly number[], speed: number) {
  const points: Array<{ x: number; z: number; s: number }> = [];
  let s = 0;
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const x = flat[i] as number;
    const z = flat[i + 1] as number;
    const prev = points.at(-1);
    if (prev) s += Math.hypot(x - prev.x, z - prev.z);
    points.push({ x, z, s });
  }
  const length = s;
  return (elapsed: number): AuthoritativeSample => {
    const at = Math.min(elapsed * speed, length);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!;
      const b = points[i]!;
      if (at <= b.s || i === points.length - 1) {
        const t = b.s > a.s ? Math.min((at - a.s) / (b.s - a.s), 1) : 1;
        return {
          x: a.x + (b.x - a.x) * t,
          z: a.z + (b.z - a.z) * t,
          heading: Math.atan2(b.x - a.x, b.z - a.z),
          moving: at < length,
        };
      }
    }
    return standing(points[0]!.x, points[0]!.z);
  };
}

describe('SelfMotion', () => {
  it('appears at the first authoritative position', () => {
    const motion = new SelfMotion(SPEED);
    expect(motion.known).toBe(false);
    motion.authoritative(standing(3, 4, 1));
    expect(motion.pose).toEqual({ x: 3, z: 4, heading: 1, moving: false });
    expect(motion.mode).toBe('idle');
    expect(motion.pending).toBe(false);
  });

  it('does not walk towards a click before the server answers (no straight-line guess)', () => {
    const motion = placed();
    motion.intend(1);
    expect(motion.latestSeq).toBe(1);
    expect(motion.pending).toBe(true);
    expect(motion.mode).toBe('idle');
    for (let i = 0; i < 60; i++) {
      const pose = motion.update(1 / 60);
      expect(pose.x).toBe(0);
      expect(pose.z).toBe(0);
      expect(pose.moving).toBe(false);
    }
    expect(motion.pending).toBe(true);
  });

  it('starts walking along the server path when it arrives', () => {
    const motion = placed();
    motion.intend(1);
    run(motion, 0.15);
    expect(motion.follow([0, 0, 10, 0], SPEED, 1)).toBe(true);
    expect(motion.pending).toBe(false);
    expect(motion.mode).toBe('follow');
    expect(motion.pose.x).toBeCloseTo(0);
    motion.authoritative(walking(0.5, 0));
    const pose = motion.update(0.1);
    expect(pose.x).toBeCloseTo(0.5, 1);
    expect(pose.heading).toBeCloseTo(Math.PI / 2);
    expect(pose.moving).toBe(true);
  });

  it('keeps following the running path while a new click is pending', () => {
    const motion = placed();
    motion.intend(1);
    motion.follow([0, 0, 20, 0], SPEED, 1);
    motion.authoritative(walking(1, 0));
    run(motion, 0.2);
    const before = motion.pose.x;
    motion.intend(2);
    expect(motion.mode).toBe('follow');
    motion.authoritative(walking(2, 0));
    run(motion, 0.2);
    expect(motion.pose.x).toBeGreaterThan(before + 0.5);
    expect(Math.abs(motion.pose.z)).toBeLessThan(1e-9);
    // The new path starts where the server stood when it planned it.
    expect(motion.follow([2, 0, 2, 10], SPEED, 2)).toBe(true);
    motion.authoritative(walking(2, 0.5));
    run(motion, 0.6);
    expect(motion.pose.z).toBeGreaterThan(1);
    expect(Math.abs(motion.pose.x - 2)).toBeLessThan(0.2);
  });

  it('walks an L-shaped path around an obstacle along its corners', () => {
    // Around a pond: east first, then north. A straight line to (10, -10) would cut through it.
    const points = [0, 0, 10, 0, 10, -10];
    const motion = placed();
    motion.intend(1);
    // One tick + RTT until the path arrives.
    for (let i = 0; i < 9; i++) {
      motion.update(1 / 60);
      expect(motion.pose.x).toBe(0);
    }
    expect(motion.follow(points, SPEED, 1)).toBe(true);
    const server = serverWalk(points, SPEED);
    const dt = 1 / 60;
    let worst = 0;
    // The server lags ~60 ms behind the drawn figure (patch delay), patches arrive at 10 Hz.
    for (let frame = 0; frame < 60 * 6; frame++) {
      const t = frame * dt;
      if (frame % 6 === 0) motion.authoritative(server(Math.max(t - 0.06, 0)));
      const pose = motion.update(dt);
      worst = Math.max(worst, distanceToPolyline(points, pose.x, pose.z));
    }
    expect(worst).toBeLessThan(0.6);
    expect(motion.mode).toBe('idle');
    expect(motion.pose.x).toBeCloseTo(10, 1);
    expect(motion.pose.z).toBeCloseTo(-10, 1);
  });

  it('ignores paths of superseded clicks', () => {
    const motion = placed();
    motion.intend(1);
    motion.intend(2);
    expect(motion.follow([0, 0, 10, 0], SPEED, 1)).toBe(false);
    expect(motion.mode).toBe('idle');
    expect(motion.pending).toBe(true);
    expect(motion.reject(1)).toBe(false);
    expect(motion.pending).toBe(true);
    expect(motion.follow([0, 0, -10, 0], SPEED, 2)).toBe(true);
    expect(motion.pending).toBe(false);
  });

  it('stops waiting when no answer comes in time', () => {
    const motion = placed();
    motion.intend(1);
    run(motion, PENDING_TIMEOUT_S - 0.1);
    expect(motion.pending).toBe(true);
    run(motion, 0.2);
    expect(motion.pending).toBe(false);
    expect(motion.mode).toBe('idle');
    // A late path for the same intent is still followed (it is the newest one).
    expect(motion.follow([0, 0, 3, 0], SPEED, 1)).toBe(true);
  });

  it('fades a sideways offset onto the path', () => {
    const motion = placed();
    // Drawn a little off the server position (e.g. still blending after a correction).
    motion.authoritative(standing(0, 0.4));
    motion.intend(1);
    motion.follow([0, 0, 6, 0, 6, 6], SPEED, 1);
    motion.authoritative(walking(0.3, 0));
    run(motion, 0.6);
    expect(Math.abs(motion.pose.z)).toBeLessThan(0.05);
    expect(motion.pose.heading).toBeCloseTo(Math.PI / 2);
  });

  it('never runs further ahead of the server than the lead band', () => {
    const motion = placed();
    motion.intend(1);
    motion.follow([0, 0, 20, 0], SPEED, 1);
    motion.authoritative(walking(0, 0));
    // The server is stuck at the start (lag): the figure stops at speed * FOLLOW_LEAD_S.
    run(motion, 2);
    expect(motion.pose.x).toBeLessThanOrEqual(SPEED * FOLLOW_LEAD_S + 0.05);
    expect(motion.pose.x).toBeGreaterThan(SPEED * FOLLOW_LEAD_S - 0.3);
  });

  it('catches up when it falls behind the server', () => {
    const motion = placed();
    motion.intend(1);
    motion.follow([0, 0, 20, 0], 1, 1);
    motion.authoritative(walking(2, 0));
    run(motion, 0.5);
    expect(motion.pose.x).toBeGreaterThan(1.9);
  });

  it('finishes the path when the server stands at its end', () => {
    const motion = placed();
    motion.intend(1);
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
    motion.intend(1);
    motion.follow([0, 0, 0.3, 0], SPEED, 1);
    run(motion, 0.2);
    expect(motion.mode).toBe('follow');
    motion.authoritative(standing(0.3, 0));
    run(motion, 0.1);
    expect(motion.mode).toBe('idle');
    expect(motion.pose.x).toBeCloseTo(0.3, 2);
  });

  it('keeps standing after a rejection of a click from a standing figure', () => {
    const motion = placed();
    motion.intend(1);
    run(motion, 0.15);
    expect(motion.reject(0)).toBe(false);
    expect(motion.reject(1)).toBe(true);
    expect(motion.pending).toBe(false);
    expect(motion.mode).toBe('idle');
    expect(run(motion, 0.5)).toMatchObject({ x: 0, z: 0, moving: false });
  });

  it('goes on along the previous path when a new click is refused while walking', () => {
    const motion = placed();
    motion.intend(1);
    motion.follow([0, 0, 10, 0], SPEED, 1);
    motion.authoritative(walking(0.5, 0));
    run(motion, 0.2);
    motion.intend(2);
    run(motion, 0.1);
    expect(motion.reject(2)).toBe(true);
    expect(motion.mode).toBe('follow');
    expect(motion.pending).toBe(false);
    motion.authoritative(walking(1.5, 0));
    const x = motion.pose.x;
    run(motion, 0.3);
    expect(motion.pose.x).toBeGreaterThan(x);
    expect(Math.abs(motion.pose.z)).toBeLessThan(1e-9);
    expect(motion.pose.heading).toBeCloseTo(Math.PI / 2);
  });

  it('applies a re-timed path of the followed route while a newer intent is pending (M4.5)', () => {
    const motion = placed();
    motion.intend(1);
    motion.follow([0, 0, 20, 0], SPEED, 1);
    motion.authoritative(walking(1, 0));
    run(motion, 0.2);
    // `move_to {run}` with seq 2: the server re-times path 1 at run speed, then rejects seq 2.
    motion.intend(2);
    expect(motion.retime([1, 0, 20, 0], 7, 1)).toBe(true);
    expect(motion.pending).toBe(true);
    expect(motion.latestSeq).toBe(2);
    expect(motion.reject(2)).toBe(true);
    expect(motion.mode).toBe('follow');
    // The lead band now uses the run speed: the figure may lead the server by 7 × FOLLOW_LEAD_S.
    motion.authoritative(walking(2, 0));
    run(motion, 1);
    expect(motion.pose.x).toBeCloseTo(2 + 7 * FOLLOW_LEAD_S, 1);
    expect(Math.abs(motion.pose.z)).toBeLessThan(1e-9);
  });

  it('ignores a re-timed path of a route that is no longer followed', () => {
    const motion = placed();
    expect(motion.retime([0, 0, 5, 0], 7, 3)).toBe(false);
    motion.intend(1);
    motion.follow([0, 0, 10, 0], SPEED, 1);
    motion.intend(2);
    expect(motion.retime([0, 0, 10, 0], 7, 9)).toBe(false);
    motion.stop(3);
    expect(motion.retime([0, 0, 10, 0], 7, 1)).toBe(false);
    expect(motion.mode).toBe('idle');
  });

  it('treats a re-timed path of the newest intent as an ordinary path', () => {
    const motion = placed();
    motion.intend(5);
    expect(motion.retime([0, 0, 0, 5], 7, 5)).toBe(true);
    expect(motion.pending).toBe(false);
    expect(motion.mode).toBe('follow');
  });

  it('treats an attack intent like a click intent (expect)', () => {
    const motion = placed();
    motion.expect(4);
    expect(motion.latestSeq).toBe(4);
    expect(motion.pending).toBe(true);
    expect(motion.follow([0, 0, 0, 5], SPEED, 4)).toBe(true);
    expect(motion.pending).toBe(false);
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
    motion.intend(1);
    motion.follow([0, 0, 10, 0], SPEED, 1);
    motion.authoritative(walking(0.5, 0));
    run(motion, 0.2);
    motion.intend(2);
    motion.stop(3);
    expect(motion.mode).toBe('idle');
    expect(motion.pending).toBe(false);
    expect(motion.latestSeq).toBe(3);
    expect(motion.follow([0, 0, 10, 0], SPEED, 2)).toBe(false);
  });

  it('forgets everything on clear and reset', () => {
    const motion = placed();
    motion.intend(1);
    motion.reset(2, 2, 0);
    expect(motion.pending).toBe(false);
    motion.intend(2);
    motion.clear();
    expect(motion.known).toBe(false);
    expect(motion.pending).toBe(false);
    expect(motion.latestSeq).toBeNull();
    motion.authoritative(standing(7, 7));
    expect(motion.pose.x).toBe(7);
  });
});

/** Arc-length distance along `flat` of the point nearest to (x, z) (test paths never self-touch). */
function arcOf(flat: readonly number[], x: number, z: number): number {
  let best = Number.POSITIVE_INFINITY;
  let arc = 0;
  let s = 0;
  for (let i = 0; i + 3 < flat.length; i += 2) {
    const [ax, az, bx, bz] = flat.slice(i, i + 4) as [number, number, number, number];
    const length = Math.hypot(bx - ax, bz - az);
    const t = Math.min(
      Math.max(((x - ax) * (bx - ax) + (z - az) * (bz - az)) / (length * length), 0),
      1,
    );
    const d = Math.hypot(x - (ax + (bx - ax) * t), z - (az + (bz - az) * t));
    if (d < best) {
      best = d;
      arc = s + t * length;
    }
    s += length;
  }
  return arc;
}

/** The rest of `flat` from arc length `from` to `to` (what the server sends as an extended path). */
function cut(flat: readonly number[], from: number, to: number): number[] {
  const walk = serverWalk(flat, 1);
  const out: number[] = [];
  const push = (x: number, z: number) => {
    if (Math.hypot(x - (out.at(-2) ?? 1e9), z - (out.at(-1) ?? 1e9)) > 1e-6) out.push(x, z);
  };
  const first = walk(from);
  push(first.x, first.z);
  let s = 0;
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const x = flat[i] as number;
    const z = flat[i + 1] as number;
    if (i > 0) s += Math.hypot(x - (flat[i - 2] as number), z - (flat[i - 1] as number));
    if (s > from && s < to) push(x, z);
  }
  const last = walk(to);
  push(last.x, last.z);
  return out;
}

describe('SelfMotion long walks (M4.15, ADR 0048)', () => {
  // A staircase of 20 m stretches: a corner every 20 m, 400 m in all.
  const ROUTE: number[] = [0, 0];
  for (let i = 1; i <= 20; i++) ROUTE.push(Math.ceil(i / 2) * 20, Math.floor(i / 2) * 20);

  for (const speed of [5, 9, 27]) {
    for (const delayS of [0, 0.1]) {
      it(`walks over the legs at ${speed} m/s without a stop or a jump (delay ${delayS} s)`, () => {
        const motion = placed();
        const at = serverWalk(ROUTE, speed);
        const leg = Math.max(64, speed * 7);
        const refill = Math.max(24, speed * 2.5);
        const dt = 1 / 60;
        let end = Math.min(leg, 400);
        const inbox: Array<{ due: number; run: () => void }> = [];
        const post = (now: number, run: () => void) => inbox.push({ due: now + delayS, run });
        motion.intend(7);
        post(0, () => expect(motion.follow(cut(ROUTE, 0, end), speed, 7)).toBe(true));
        let tick = 0;
        let previous = { x: 0, z: 0 };
        let before = 0;
        let slowest = Number.POSITIVE_INFINITY;
        let longest = 0;
        let extensions = 0;
        for (let now = 0; now < 400 / speed; now += dt) {
          if (now >= tick * 0.1) {
            const s = tick * 0.1 * speed;
            if (end < 400 && end - s <= refill) {
              end = Math.min(400, s + leg);
              const points = cut(ROUTE, s, end);
              extensions++;
              post(now, () => expect(motion.extend(points, speed, 7)).toBe(true));
            }
            const sample = at(tick * 0.1);
            post(now, () => motion.authoritative(sample));
            tick++;
          }
          while (inbox[0] && inbox[0].due <= now) inbox.shift()!.run();
          const pose = motion.update(dt);
          longest = Math.max(longest, Math.hypot(pose.x - previous.x, pose.z - previous.z));
          previous = { x: pose.x, z: pose.z };
          const arc = arcOf(ROUTE, pose.x, pose.z);
          // Steady part: started, and not yet braking into the destination.
          if (now > 1.5 && arc < 390) {
            slowest = Math.min(slowest, (arc - before) / dt);
            expect(pose.moving).toBe(true);
          }
          before = arc;
        }
        expect(extensions).toBeGreaterThan(0);
        // The spec's bar: never under 90 % of the walking speed between legs; never a jump.
        expect(slowest).toBeGreaterThan(speed * 0.9);
        expect(longest).toBeLessThan(speed * dt * 1.5 + 0.01);
      });
    }
  }

  it('a figure ahead of the server around a corner keeps its place', () => {
    const motion = placed();
    motion.intend(1);
    // 9 m/s: the figure may be up to 3.15 m ahead along the path.
    motion.follow([0, 0, 4, 0, 4, 30], 9, 1);
    for (let t = 0; t < 0.6; t += 1 / 60) {
      motion.authoritative(walking(Math.min(t, 0.3) * 9, 0));
      motion.update(1 / 60);
    }
    const drawn = motion.pose;
    expect(drawn.z).toBeGreaterThan(0.5);
    motion.extend([2.7, 0, 4, 0, 4, 60], 9, 1);
    const next = motion.update(1 / 60);
    expect(next.z).toBeGreaterThanOrEqual(drawn.z - 0.05);
    expect(next.x).toBeCloseTo(4, 1);
  });

  it('never clears a newer intent that waits for its answer', () => {
    const motion = placed();
    motion.intend(1);
    motion.follow([0, 0, 50, 0], SPEED, 1);
    motion.authoritative(walking(1, 0));
    run(motion, 0.2);
    motion.intend(2);
    expect(motion.extend([1, 0, 50, 0, 100, 0], SPEED, 1)).toBe(true);
    expect(motion.pending).toBe(true);
    expect(motion.latestSeq).toBe(2);
    expect(motion.mode).toBe('follow');
    // The newer click is refused: the figure goes on over the appended leg.
    expect(motion.reject(2)).toBe(true);
    expect(motion.mode).toBe('follow');
  });

  it('ignores a leg of a walk the player has ended', () => {
    const motion = placed();
    motion.intend(1);
    motion.follow([0, 0, 50, 0], SPEED, 1);
    motion.stop(2);
    expect(motion.extend([1, 0, 100, 0], SPEED, 1)).toBe(false);
    expect(motion.mode).toBe('idle');
  });

  it('takes the walk up again when the figure lost it (a snap in between)', () => {
    const motion = placed();
    motion.intend(1);
    motion.follow([0, 0, 50, 0], SPEED, 1);
    motion.authoritative(walking(20, 20));
    motion.update(1 / 60);
    expect(motion.mode).toBe('idle');
    expect(motion.extend([20, 20, 60, 20], SPEED, 1)).toBe(true);
    expect(motion.mode).toBe('follow');
  });

  it('the jump limits grow with the speed', () => {
    expect(errorLimitM(SNAP_ERROR_M, 5)).toBe(SNAP_ERROR_M);
    expect(errorLimitM(SNAP_ERROR_M, 27)).toBeCloseTo(9.45);
    expect(errorLimitM(6, 9)).toBe(6);
  });

  it('switching the super speed off mid-walk brakes without a jump back', () => {
    const motion = placed();
    motion.intend(1);
    motion.follow([0, 0, 200, 0], 27, 1);
    let s = 0;
    for (let i = 0; i < 60; i++) {
      s += 27 / 60;
      motion.authoritative(walking(Math.max(0, s - 5), 0));
      motion.update(1 / 60);
    }
    const x = motion.pose.x;
    const server = s - 5;
    expect(motion.retime([server, 0, 200, 0], 9, 1)).toBe(true);
    motion.authoritative(walking(server, 0));
    // Blended (rate 8/s), never reset in one frame.
    expect(x - motion.update(1 / 60).x).toBeLessThan((x - server) * 0.3);
  });
});

describe('a walk the server cut within its first tick (M6.3)', () => {
  const cutShort = () => {
    const motion = placed();
    motion.intend(1);
    motion.follow([0, 0, 0, 2.7], SPEED, 1);
    // One step of the server, then it stands: `moving` was never seen.
    motion.authoritative(standing(0, 0.5));
    return motion;
  };

  it('ends at once when the server says that the character stands (a conversation opened)', () => {
    const motion = cutShort();
    run(motion, 0.1);
    motion.settle();
    expect(motion.mode).toBe('idle');
    run(motion, 1);
    expect(motion.pose.z).toBeCloseTo(0.5, 1);
  });

  it('ends by itself after a second, instead of standing at the end of the path for good', () => {
    const motion = cutShort();
    run(motion, START_TIMEOUT_S - 0.2);
    expect(motion.mode).toBe('follow');
    run(motion, 1.5);
    expect(motion.mode).toBe('idle');
    expect(motion.pose.z).toBeCloseTo(0.5, 1);
  });

  it('leaves standing and steering alone', () => {
    const motion = placed(3, 4);
    motion.settle();
    expect(motion.mode).toBe('idle');
    expect(motion.pose).toMatchObject({ x: 3, z: 4 });
  });
});
