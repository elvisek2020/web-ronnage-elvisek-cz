import { describe, expect, it } from 'vitest';
import { WalkPlanSchema, type WalkPlan } from '@ronnage/content-schema';
import {
  catchUp,
  companionPoseAt,
  stayLeftMs,
  walkerPoseAt,
  walkerTimeOf,
  walkLengthM,
  walkPoseAt,
  WALK_TURN_MS,
  type WalkerState,
} from './walks';

/** There and back over a corner: 40 m in 20 s, a stay of 20 s at `b`, the night at `a`. */
const PLAN: WalkPlan = WalkPlanSchema.parse({
  cycle_ms: 100_000,
  min_stay_ms: 10_000,
  stops: [
    { id: 'a', x: 0, z: 0, heading: Math.PI / 2 },
    { id: 'b', x: 20, z: 20, heading: Math.PI },
  ],
  legs: [
    {
      depart_ms: 30_000,
      arrive_ms: 50_000,
      from: 'a',
      to: 'b',
      path: [
        [0, 0],
        [0, 20],
        [20, 20],
      ],
    },
    {
      depart_ms: 70_000,
      arrive_ms: 90_000,
      from: 'b',
      to: 'a',
      path: [
        [20, 20],
        [0, 20],
        [0, 0],
      ],
    },
  ],
});
const EPOCH = 1_798_000_000_000;
const free: WalkerState = { delayMs: 0, heldAtMs: null };

/** Deterministic random numbers in [0, 1). */
function dice(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

/** Three or four stops, corners in between, a night over the end of the cycle. */
function randomPlan(random: () => number): WalkPlan {
  const count = 2 + Math.floor(random() * 3);
  const at = () => Math.round(random() * 4000) / 10;
  const stops = Array.from({ length: count }, (_, i) => ({
    id: `s${i}`,
    x: at(),
    z: at(),
    heading: (random() - 0.5) * 6,
  }));
  let time = 5_000 + Math.floor(random() * 50_000);
  const legs = stops.map((from, i) => {
    const to = stops[(i + 1) % count]!;
    const corners = Array.from({ length: Math.floor(random() * 4) }, () => [at(), at()] as const);
    const path = [[from.x, from.z], ...corners, [to.x, to.z]] as [number, number][];
    const depart_ms = time;
    const arrive_ms = depart_ms + Math.ceil((walkLengthM(path) / 1.8) * 1000);
    time = arrive_ms + 10_000 + Math.floor(random() * 60_000);
    return { depart_ms, arrive_ms, from: from.id, to: to.id, path };
  });
  // The last arrival may lie behind the end of the cycle.
  const over = Math.floor(random() * 4_000);
  const cycle_ms = Math.max(legs.at(-1)!.depart_ms + 1, legs.at(-1)!.arrive_ms - over);
  return WalkPlanSchema.parse({ cycle_ms, min_stay_ms: 4_000, stops, legs });
}

/** Distance from a point to the nearest piece of any leg. */
function offPath(plan: WalkPlan, x: number, z: number): number {
  let nearest = Number.POSITIVE_INFINITY;
  for (const { path } of plan.legs) {
    for (let i = 1; i < path.length; i++) {
      const [ax, az] = path[i - 1]!;
      const [bx, bz] = path[i]!;
      const square = (bx - ax) ** 2 + (bz - az) ** 2;
      const t =
        square === 0
          ? 0
          : Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / square));
      nearest = Math.min(nearest, Math.hypot(ax + t * (bx - ax) - x, az + t * (bz - az) - z));
    }
  }
  return nearest;
}

const angle = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

describe('walkPoseAt', () => {
  it('stands at a stop, walks, turns the corner and stands at the next one', () => {
    expect(walkPoseAt(PLAN, 0)).toEqual({
      ...{ x: 0, z: 0, heading: Math.PI / 2, moving: false },
      ...{ leg: 1, stop: 'a', walkedM: 40 },
    });
    expect(walkPoseAt(PLAN, 35_000)).toMatchObject({
      x: 0,
      z: 10,
      heading: 0,
      moving: true,
      leg: 0,
    });
    expect(walkPoseAt(PLAN, 35_000)).toMatchObject({ stop: null, walkedM: 10 });
    expect(walkPoseAt(PLAN, 40_000).heading).toBeCloseTo(Math.PI / 4);
    expect(walkPoseAt(PLAN, 45_000)).toMatchObject({ x: 10, z: 20, heading: Math.PI / 2 });
    expect(walkPoseAt(PLAN, 50_000)).toMatchObject({
      x: 20,
      z: 20,
      moving: false,
      stop: 'b',
      leg: 0,
    });
    expect(walkPoseAt(PLAN, 69_999)).toMatchObject({ heading: Math.PI, stop: 'b' });
    expect(walkPoseAt(PLAN, 90_000)).toMatchObject({ stop: 'a', leg: 1 });
  });

  it('is the same every day, years ahead and before the epoch', () => {
    for (const at of [0, 31_234, 49_999.5, 70_000, 99_999]) {
      const pose = walkPoseAt(PLAN, at);
      expect(walkPoseAt(PLAN, at + EPOCH)).toEqual(pose);
      expect(walkPoseAt(PLAN, at - 700_000)).toEqual(pose);
    }
    expect(walkPoseAt(PLAN, Number.NaN)).toEqual(walkPoseAt(PLAN, 0));
  });

  it('turns out of a stop and into it without a snap', () => {
    const out = walkPoseAt(PLAN, 30_000 + WALK_TURN_MS / 2).heading;
    expect(out).toBeCloseTo(Math.PI / 4);
    expect(walkPoseAt(PLAN, 30_000).heading).toBeCloseTo(Math.PI / 2);
    expect(walkPoseAt(PLAN, 30_000 + WALK_TURN_MS).heading).toBeCloseTo(0);
    expect(walkPoseAt(PLAN, 49_999).heading).toBeCloseTo(Math.PI, 1);
  });

  it('property: no jump of place or heading in a whole day, always on the path', () => {
    const random = dice(7);
    for (let round = 0; round < 12; round++) {
      const plan = randomPlan(random);
      const step = 100;
      let before = walkPoseAt(plan, EPOCH);
      for (let at = step; at <= plan.cycle_ms + step; at += step) {
        const pose = walkPoseAt(plan, EPOCH + at);
        const moved = Math.hypot(pose.x - before.x, pose.z - before.z);
        expect(moved).toBeLessThanOrEqual(1.8 * (step / 1000) + 1e-6);
        // A corner takes a metre of the way, a stop 600 ms: a sixth of a half turn each.
        expect(angle(pose.heading, before.heading)).toBeLessThan(Math.PI / 5);
        expect(offPath(plan, pose.x, pose.z)).toBeLessThan(1e-6);
        expect(pose.moving).toBe(pose.stop === null);
        before = pose;
      }
    }
  });
});

it('a plan whose way does not begin and end at its stops is none', () => {
  const [there, back] = PLAN.legs;
  const legs = [{ ...there!, path: [[0, 0.1], ...there!.path.slice(1)] }, back];
  expect(WalkPlanSchema.safeParse(PLAN).success).toBe(true);
  expect(WalkPlanSchema.safeParse({ ...PLAN, legs }).error?.issues[0]?.message).toBe(
    'the path must begin and end at its stops',
  );
});

describe('walkers who are late', () => {
  it('stand still while they are held and are late afterwards', () => {
    const held: WalkerState = { delayMs: 0, heldAtMs: EPOCH + 35_000 };
    const pose = walkerPoseAt(PLAN, held, EPOCH + 48_000);
    expect(pose).toMatchObject({ x: 0, z: 10, moving: false, stop: null });
    expect(walkerTimeOf(held, EPOCH + 48_000)).toBe(EPOCH + 35_000);
    const later: WalkerState = { delayMs: 13_000, heldAtMs: null };
    expect(walkerPoseAt(PLAN, later, EPOCH + 48_000)).toEqual({ ...pose, moving: true });
  });

  it('shorten the stay, but never below the shortest one', () => {
    expect(stayLeftMs(PLAN, 50_000)).toBe(20_000);
    expect(stayLeftMs(PLAN, 95_000)).toBe(35_000);
    expect(stayLeftMs(PLAN, 5_000)).toBe(25_000);
    expect(stayLeftMs(PLAN, 40_000)).toBe(0);
    const arrived = (delayMs: number) => EPOCH + 50_000 + delayMs;
    expect(catchUp(PLAN, { delayMs: 4_000, heldAtMs: null }, arrived(4_000))).toBe(0);
    expect(catchUp(PLAN, { delayMs: 13_000, heldAtMs: null }, arrived(13_000))).toBe(3_000);
    expect(catchUp(PLAN, free, arrived(0))).toBe(0);
    // Not on the road and not while somebody holds it.
    expect(catchUp(PLAN, { delayMs: 4_000, heldAtMs: null }, EPOCH + 44_000)).toBe(4_000);
    expect(catchUp(PLAN, { delayMs: 4_000, heldAtMs: arrived(4_000) }, arrived(9_000))).toBe(4_000);
    // Early, because the clock went back while somebody held it: it does not jump.
    expect(catchUp(PLAN, { delayMs: -3_000, heldAtMs: null }, arrived(-3_000))).toBe(-3_000);
  });

  it('property: random holds and arrivals move nobody and never lead off the path', () => {
    const random = dice(99);
    for (let round = 0; round < 8; round++) {
      const plan = randomPlan(random);
      let state: WalkerState = free;
      let before = walkerPoseAt(plan, state, EPOCH);
      for (let now = EPOCH; now < EPOCH + 2 * plan.cycle_ms; now += 200) {
        const pose = walkerPoseAt(plan, state, now);
        expect(Math.hypot(pose.x - before.x, pose.z - before.z)).toBeLessThanOrEqual(0.36 + 1e-6);
        expect(offPath(plan, pose.x, pose.z)).toBeLessThan(1e-6);
        let next = state;
        if (state.heldAtMs !== null) {
          if (random() < 0.05)
            next = { delayMs: state.delayMs + now - state.heldAtMs, heldAtMs: null };
        } else if (random() < 0.01) next = { ...state, heldAtMs: now };
        else if (pose.stop !== null) {
          next = { ...state, delayMs: catchUp(plan, state, now) };
          // Asked once more it has nothing left to give.
          expect(catchUp(plan, next, now)).toBe(next.delayMs);
        }
        expect(next.delayMs).toBeGreaterThanOrEqual(0);
        if (next !== state) {
          const after = walkerPoseAt(plan, next, now);
          expect([after.x, after.z, after.heading]).toEqual([
            expect.closeTo(pose.x, 6),
            expect.closeTo(pose.z, 6),
            expect.closeTo(pose.heading, 6),
          ]);
        }
        [state, before] = [next, pose];
      }
    }
  });
});

describe('companionPoseAt', () => {
  it('waits on the way in, follows over the stop and walks behind', () => {
    // 2 m before `b` on the way that led there.
    expect(companionPoseAt(PLAN, 55_000, 2)).toMatchObject({
      x: 18,
      z: 20,
      moving: false,
      stop: 'b',
    });
    expect(companionPoseAt(PLAN, 45_000, 2)).toMatchObject({ x: 8, z: 20, moving: true, leg: 0 });
    // The walker is 1 m on its way back, the other one still 1 m before the stop.
    expect(companionPoseAt(PLAN, 70_500, 2)).toMatchObject({ x: 19, z: 20 });
    expect(companionPoseAt(PLAN, 71_500, 2)).toMatchObject({ x: 19, z: 20 });
    expect(companionPoseAt(PLAN, 45_000, 0)).toMatchObject({ x: 10, z: 20 });
  });

  it('turns round the stop evenly, also when the way begins with a very short piece', () => {
    const plan: WalkPlan = {
      ...PLAN,
      legs: [
        PLAN.legs[0]!,
        {
          ...PLAN.legs[1]!,
          path: [
            [20, 20],
            [20, 20.2],
            [0, 20],
            [0, 0],
          ],
        },
      ],
    };
    let before = companionPoseAt(plan, 70_000, 2).heading;
    for (let at = 70_010; at < 74_000; at += 10) {
      const { heading } = companionPoseAt(plan, at, 2);
      expect(angle(heading, before)).toBeLessThan(0.4);
      before = heading;
    }
  });

  it('property: no jump, never farther behind than asked', () => {
    const random = dice(3);
    for (let round = 0; round < 8; round++) {
      const plan = randomPlan(random);
      let before = companionPoseAt(plan, 0, 2.2);
      for (let at = 100; at <= plan.cycle_ms + 100; at += 100) {
        const pose = companionPoseAt(plan, at, 2.2);
        const walker = walkPoseAt(plan, at);
        expect(Math.hypot(pose.x - before.x, pose.z - before.z)).toBeLessThanOrEqual(0.18 + 1e-6);
        expect(Math.hypot(pose.x - walker.x, pose.z - walker.z)).toBeLessThanOrEqual(2.2 + 1e-6);
        expect(offPath(plan, pose.x, pose.z)).toBeLessThan(1e-6);
        expect(pose.moving).toBe(walker.moving);
        expect(angle(pose.heading, before.heading)).toBeLessThan(Math.PI / 3);
        before = pose;
      }
    }
  });
});
