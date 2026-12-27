/**
 * P1 (docs/milestones/T1.md §7.2): the own figure on a current, with 75 ms each way. The server of this file does what `movement` does (the same
 * `isAlongFlow`, a step of 12 m/s a tick, acks as `ZoneRoom` sends them); the module itself is proved in packages/sim and tools/sim-runner.
 */
import {
  headingOfSteerAngle,
  isAlongFlow,
  openCollisionGrid,
  steerAngleOfHeading,
  type SteerAckSample,
} from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { Polyline } from './polyline';
import { SelfMotion } from './self-motion';

const [RIDE_MPS, RUN_MPS, ALONG_DEG] = [12, 5, 60];
const rad = (degrees: number) => (degrees * Math.PI) / 180;
/** 60 m to the south, a bend of 80° to the east, 60 m on. */
const BEND: number[] = [40, 20, 40, 80, 99, 90.4];
/** The same way as a gully goes it: a few degrees at every point. */
const GULLY: number[] = Array.from({ length: 25 }, (_, i) => rad(Math.max(0, i - 6) * 5)).reduce(
  (line, heading) => [
    ...line,
    ...[line.at(-2)! + 5 * Math.sin(heading), line.at(-1)! + 5 * Math.cos(heading)],
  ],
  [40, 20],
);

function scene({ points = BEND, oneWayMs = 75 } = {}) {
  const motion = new SelfMotion(RUN_MPS);
  motion.setCollisionGrid(openCollisionGrid(200, 200));
  const line = Polyline.fromFlat(points)!;
  motion.reset(points[0]!, points[1]!, 0);
  type Post = { atMs: number; run: () => void };
  const [up, down]: [Post[], Post[]] = [[], []];
  let now = 0;
  const post = (box: Post[], run: () => void) => box.push({ atMs: now + oneWayMs, run });
  const deliver = (box: Post[]) => {
    while (box[0] && box[0].atMs <= now) box.shift()!.run();
  };
  // --- the server
  const server = {
    ...{ x: points[0]!, z: points[1]!, s: 0, rides: true, moving: false },
    steer: null as null | { seq: number; angle: number; steps: number },
  };
  const ack = (one: SteerAckSample) => post(down, () => motion.steerAck(one));
  const hear = (seq: number, angle: number | null) => {
    if (angle === null) {
      server.steer = null;
      ack({ seq, steps: 0, x: server.x, z: server.z, active: false, ended: 'released' });
      return;
    }
    if (server.rides && isAlongFlow(angle, line.headingAt(server.s)!, ALONG_DEG)) {
      const { x, z } = server;
      ack({ seq, steps: 0, x, z, active: false, ended: 'superseded' });
      return;
    }
    server.rides = false;
    server.steer = { seq, angle, steps: 0 };
  };
  const tick = () => {
    const { steer } = server;
    if (server.rides) {
      server.s = Math.min(line.length, server.s + RIDE_MPS / 10);
      Object.assign(server, line.pointAt(server.s));
      if (server.s >= line.length) server.rides = false;
    } else if (steer) {
      const heading = headingOfSteerAngle(steer.angle);
      server.x += Math.sin(heading) * (RUN_MPS / 10);
      server.z += Math.cos(heading) * (RUN_MPS / 10);
      steer.steps++;
      if (steer.steps % 2 === 1) {
        ack({ seq: steer.seq, steps: steer.steps, x: server.x, z: server.z, active: true });
      }
    }
    const { x, z, rides } = server;
    post(down, () => motion.authoritative({ x, z, heading: 0, moving: rides || steer !== null }));
  };
  // --- the client, 50 pictures a second
  let seq = 0;
  let longest = 0;
  let apart = 0;
  const run = (ms: number, each: (now: number) => void = () => undefined) => {
    for (const end = now + ms; now < end;) {
      now += 20;
      deliver(up);
      if (now % 100 === 0) tick();
      deliver(down);
      each(now);
      const before = motion.pose;
      const { x, z } = motion.update(0.02);
      longest = Math.max(longest, Math.hypot(x - before.x, z - before.z));
      apart = Math.max(apart, Math.hypot(x - server.x, z - server.z));
    }
  };
  const push = (heading: number | null) => {
    const angle = heading === null ? null : steerAngleOfHeading(heading);
    const mine = ++seq;
    motion.steer(mine, angle, RUN_MPS);
    post(up, () => hear(mine, angle));
  };
  post(down, () => motion.ride(points, RIDE_MPS, 0, ALONG_DEG));
  return {
    ...{ motion, server, line, run, push },
    /** The largest step of the figure from one picture to the next, and the farthest it was from the server (m); from now on. */
    measure: () => {
      const seen = { longest, apart };
      longest = apart = 0;
      return seen;
    },
  };
}

describe('a ride on the screen', () => {
  it('follows the current whatever the number of its path, and stands at the end', () => {
    const { line, measure, motion, run, server } = scene();
    motion.intend(41);
    run(1000);
    expect([motion.carried, motion.mode, motion.pending]).toEqual([true, 'follow', true]);
    run(11_000);
    expect(server.s).toBe(line.length);
    expect([motion.carried, motion.mode, motion.pose.moving]).toEqual([false, 'idle', false]);
    expect(motion.pose.x).toBeCloseTo(99, 1);
    expect(motion.pose.z).toBeCloseTo(90.4, 1);
    // Never a jump: 12 m/s are 24 cm a picture.
    const { apart, longest } = measure();
    expect(longest).toBeLessThan(0.5);
    expect(apart).toBeLessThan(RIDE_MPS * 0.35 + 0.1);
  });

  it('the same path from the app changes nothing', () => {
    const { motion, run } = scene();
    run(500);
    motion.stop(7);
    motion.ride(BEND, RIDE_MPS, 7, ALONG_DEG);
    run(200);
    const at = motion.pose;
    expect(motion.follow(BEND, RIDE_MPS, 7)).toBe(true);
    expect([motion.carried, motion.pose]).toEqual([true, at]);
    // An answer to a click is another path: the ride is over.
    motion.intend(8);
    expect(motion.follow([at.x, at.z, at.x + 9, at.z], 5, 8)).toBe(true);
    expect(motion.carried).toBe(false);
  });

  it('a thumb that trembles by 20° rides on, on both sides and round the bend', () => {
    const { line, measure, motion, push, run, server } = scene({ points: GULLY });
    run(300);
    run(8500, (now) => {
      if (now % 80 === 0) push(line.headingAt(server.s)! + rad(20) * Math.sin(now));
      expect(motion.mode).toBe('follow');
    });
    expect([server.rides, motion.carried]).toEqual([true, true]);
    expect(measure().longest).toBeLessThan(0.5);
    push(null);
    run(300);
    expect([server.rides, motion.carried]).toEqual([true, true]);
  });

  it('turned away it steps off at once, without a jump', () => {
    const { measure, motion, push, run, server } = scene();
    run(2500);
    measure();
    push(rad(-75));
    run(20);
    // The figure does not wait for the server.
    expect([motion.mode, motion.carried]).toEqual(['steer', false]);
    run(1500);
    expect(server.rides).toBe(false);
    const { x, z } = motion.pose;
    expect(Math.hypot(x - server.x, z - server.z)).toBeLessThan(1);
    expect(measure().longest).toBeLessThan(0.6);
  });

  it.each([-50, -25, 0, 25, 50, 75])(
    'beside a bend the two may see it differently (%i ms): both end up at the same',
    (shiftMs) => {
      // At the bend the current turns from 0° to 80°: a stick at 65° is beside it before, along it behind.
      const { line, measure, motion, push, run, server } = scene();
      const bendAtMs = (60 / RIDE_MPS) * 1000;
      const pushAtMs = Math.round((bendAtMs + shiftMs) / 20) * 20;
      run(pushAtMs);
      measure();
      push(rad(65));
      run(900);
      expect(motion.carried).toBe(server.rides);
      const { x, z } = motion.pose;
      expect(Math.hypot(x - server.x, z - server.z)).toBeLessThan(
        server.rides ? RIDE_MPS * 0.35 + 0.1 : 1,
      );
      expect(measure().longest).toBeLessThan(0.8);
      expect(server.s).toBeLessThan(line.length);
    },
  );

  it('the server lets him step off where the figure rode on', () => {
    const { motion, push, run } = scene();
    run(500);
    push(rad(30));
    expect(motion.carried).toBe(true);
    const { x, z } = motion.pose;
    const result = motion.steerAck({ seq: 1, steps: 2, x: x + 1, z, active: true });
    expect(result).not.toBeNull();
    expect([motion.carried, motion.mode, motion.steeringSeq]).toEqual([false, 'steer', 1]);
    // Drawn where it was, the rest fades.
    expect(Math.hypot(motion.pose.x - x, motion.pose.z - z)).toBeLessThan(0.01);
  });
});

it('predicted steps ask how fast they are where they begin', () => {
  const motion = new SelfMotion(5);
  motion.setCollisionGrid(openCollisionGrid(100, 100));
  motion.setStepSpeed((x, _z, dryMps) => (x >= 20 ? Math.min(5, dryMps) : dryMps));
  motion.reset(10, 50, 0);
  motion.authoritative({ x: 10, z: 50, heading: 0, moving: false });
  motion.steer(1, steerAngleOfHeading(Math.PI / 2), 9);
  const speeds: number[] = [];
  for (let i = 0; i < 40; i++) {
    const { x } = motion.pose;
    motion.authoritative({ x, z: 50, heading: 0, moving: true });
    motion.update(0.1);
    speeds.push(Math.round((motion.pose.x - x) * 10));
  }
  expect(speeds.slice(2, 10)).toEqual(Array(8).fill(9));
  expect(speeds.slice(-10)).toEqual(Array(10).fill(5));
});
