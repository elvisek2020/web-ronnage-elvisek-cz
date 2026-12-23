import type { PathMessage } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { pathLength, WALK_TIMING, WalkController } from './walk';

/** Deterministic "random": always the same value. */
const constant = (value: number) => () => value;
const TARGET = { x: 70, z: 140 };

function controller(random = constant(0)) {
  const picked: { x: number; z: number }[] = [];
  const walk = new WalkController(
    random,
    (from) => {
      picked.push(from);
      return TARGET;
    },
    0,
  );
  return { walk, picked };
}

const standing = { x: 60, z: 140, moving: false };
const path = (seq: number, points = [60, 140, 70, 140], speed = 5): PathMessage => ({
  seq,
  tick: 1,
  speed,
  points,
});

describe('pathLength', () => {
  it('sums the segments of flattened points', () => {
    expect(pathLength([0, 0, 3, 4, 3, 10])).toBe(11);
    expect(pathLength([1, 1])).toBe(0);
  });
});

describe('WalkController', () => {
  it('waits the idle delay (1-4 s), then sends a move_to from the own position', () => {
    const { walk, picked } = controller(constant(0)); // idle = 1000 ms
    expect(walk.tick(999, standing)).toBeNull();
    expect(walk.tick(1000, undefined)).toBeNull(); // own player not visible yet
    expect(walk.tick(1000, standing)).toEqual({ ...TARGET, seq: 1 });
    expect(picked).toEqual([{ x: 60, z: 140 }]);
    expect(walk.state).toBe('awaiting');
    expect(walk.counters.sent).toBe(1);
    const slow = controller(constant(0.9999));
    expect(slow.walk.tick(3999, standing)).toBeNull();
    expect(slow.walk.tick(4000, standing)).not.toBeNull();
  });

  it('walks after the path and idles after the arrival', () => {
    const { walk } = controller();
    walk.tick(1000, standing);
    walk.onPath(1100, path(1)); // 10 m at 5 m/s => eta 3100
    expect(walk.state).toBe('walking');
    expect(walk.counters.paths).toBe(1);
    expect(walk.tick(1200, standing)).toBeNull(); // moving not yet in the state: keep walking
    expect(walk.state).toBe('walking');
    walk.tick(1300, { ...standing, moving: true });
    walk.tick(3000, { x: 70, z: 140, moving: false }); // stopped after moving: arrived
    expect(walk.state).toBe('idle');
    expect(walk.tick(3500, standing)).toBeNull(); // idle delay again
    expect(walk.tick(4000, standing)).toEqual({ ...TARGET, seq: 2 });
  });

  it('ends a walk after the eta when the moving flag was never seen', () => {
    const { walk } = controller();
    walk.tick(1000, standing);
    walk.onPath(1000, path(1));
    walk.tick(2999, standing);
    expect(walk.state).toBe('walking');
    walk.tick(3000, standing);
    expect(walk.state).toBe('idle');
  });

  it('ends a walk after the grace period even if the state still says moving', () => {
    const { walk } = controller();
    walk.tick(1000, standing);
    walk.onPath(1000, path(1));
    walk.tick(3000 + WALK_TIMING.arrivalGraceMs - 1, { ...standing, moving: true });
    expect(walk.state).toBe('walking');
    walk.tick(3000 + WALK_TIMING.arrivalGraceMs, { ...standing, moving: true });
    expect(walk.state).toBe('idle');
  });

  it('ignores answers to other requests and counts rejections by reason', () => {
    const { walk } = controller();
    walk.tick(1000, standing);
    walk.onPath(1100, path(7));
    expect(walk.state).toBe('awaiting');
    walk.onRejected(1100, 7, 'busy'); // stale: counted, still awaiting
    expect(walk.state).toBe('awaiting');
    walk.onRejected(1200, 1, 'too_far');
    expect(walk.state).toBe('idle');
    expect(walk.counters.rejected).toEqual({ busy: 1, too_far: 1 });
  });

  it('counts partial paths (M4.2) among the paths', () => {
    const { walk } = controller();
    walk.tick(1000, standing);
    walk.onPath(1100, { ...path(1), partial: true });
    expect(walk.state).toBe('walking');
    expect(walk.counters).toMatchObject({ paths: 1, partial: 1 });
    walk.tick(9_000_000, standing);
    walk.tick(9_100_000, standing);
    walk.onPath(9_100_100, path(2));
    expect(walk.counters).toMatchObject({ paths: 2, partial: 1 });
  });

  it('does not take a re-timed path (M4.5) for the answer to a request', () => {
    const { walk } = controller();
    walk.tick(1000, standing);
    walk.onPath(1100, { ...path(1), retimed: true });
    expect(walk.state).toBe('awaiting');
    expect(walk.counters.paths).toBe(0);
    walk.onPath(1200, path(1));
    expect(walk.state).toBe('walking');
    walk.onPath(1300, { ...path(1), speed: 7, retimed: true });
    expect(walk.counters.paths).toBe(1);
  });

  it('M4.15: follows a long walk over its legs to the destination', () => {
    const { walk } = controller();
    const route = { x: 400, z: 140, remainingM: 330 };
    const moving = { ...standing, moving: true };
    walk.tick(1000, standing);
    walk.onPath(1100, { ...path(1), route });
    walk.tick(1200, moving);
    walk.onPath(9000, { ...path(1), extended: true, route: { ...route, remainingM: 200 } });
    // Long after the eta of the first leg the bot still walks.
    walk.tick(30_000, moving);
    expect(walk.state).toBe('walking');
    walk.onPath(40_000, { ...path(1), extended: true });
    walk.tick(41_000, { x: 400, z: 140, moving: false });
    expect(walk.state).toBe('idle');
    expect(walk.counters).toMatchObject({
      paths: 1,
      routes: 1,
      legs: 2,
      routesArrived: 1,
      routesStuck: 0,
      routeEnded: {},
    });
  });

  it('M4.15: tells a stop on the way from a route the server or the bot gave up', () => {
    const route = { x: 400, z: 140, remainingM: 330 };
    const stopAfter = (end: (walk: WalkController) => void) => {
      const { walk } = controller();
      walk.tick(1000, standing);
      walk.onPath(1100, { ...path(1), route });
      walk.tick(1200, { ...standing, moving: true });
      end(walk);
      walk.tick(5000, standing);
      expect(walk.state).toBe('idle');
      return walk.counters;
    };
    expect(stopAfter(() => {})).toMatchObject({ routesStuck: 1, routesArrived: 0 });
    expect(stopAfter((walk) => walk.onRouteEnded('combat'))).toMatchObject({
      routesStuck: 0,
      routeEnded: { combat: 1 },
    });
    expect(stopAfter((walk) => walk.forgetGoal())).toMatchObject({ routesStuck: 0 });
  });

  it('counts a missing answer and idles again', () => {
    const { walk } = controller();
    walk.tick(1000, standing);
    walk.tick(1000 + WALK_TIMING.answerTimeoutMs - 1, standing);
    expect(walk.state).toBe('awaiting');
    walk.tick(1000 + WALK_TIMING.answerTimeoutMs, standing);
    expect(walk.state).toBe('idle');
    expect(walk.counters.unanswered).toBe(1);
  });

  it('does not start while the own player is still moving', () => {
    const { walk } = controller();
    expect(walk.tick(5000, { ...standing, moving: true })).toBeNull();
  });
});
