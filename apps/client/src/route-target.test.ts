import { describe, expect, it } from 'vitest';
import { RouteTarget } from './route-target';

const LEG = [0, 0, 60, 0];
const route = { x: 900, z: 400, remainingM: 1200 };

function walking(seq = 1): RouteTarget {
  const target = new RouteTarget();
  target.intend(seq);
  target.path({ seq, points: LEG, route });
  target.self({ x: 5, z: 0, moving: true });
  return target;
}

describe('RouteTarget (M4.15 §7.2)', () => {
  it('nothing before the answer, then the route or the last point', () => {
    const target = new RouteTarget();
    target.intend(1);
    expect(target.destination).toBeNull();
    expect(target.path({ seq: 1, points: LEG })).toEqual({ x: 60, z: 0 });
    target.intend(2);
    // The old walk goes on until the new one is planned.
    expect(target.destination).toEqual({ x: 60, z: 0 });
    expect(target.path({ seq: 2, points: LEG, route })).toEqual({ x: 900, z: 400 });
    expect(target.destination).toEqual({ x: 900, z: 400 });
  });

  it('a path nobody clicked for (attack or loot approach) is no destination and ends the walk', () => {
    const target = walking();
    expect(target.path({ seq: 9, points: [0, 0, 1, 1] })).toBeNull();
    expect(target.destination).toBeNull();
    // A leg of the old walk that was under way does not bring it back.
    expect(target.path({ seq: 1, points: LEG, route, extended: true })).toBeNull();
  });

  it('an attack, a pickup or a journey keeps the walk until the server ends it', () => {
    const target = walking();
    target.other();
    // Refused, or a drop in reach: the server walks on.
    target.self({ x: 20, z: 0, moving: true });
    expect(target.destination).toEqual({ x: 900, z: 400 });
    expect(target.path({ seq: 1, points: [40, 0, 120, 0], route, extended: true })).toEqual({
      x: 900,
      z: 400,
    });
    expect(target.ended({ seq: 1 })).toEqual({ x: 120, z: 0 });
    // A mob in reach: the character stands and fights.
    target.self({ x: 41, z: 0, moving: false });
    expect(target.destination).toBeNull();
  });

  it('an attack sent before the first step of the walk ends it when the character stands', () => {
    const target = new RouteTarget();
    target.intend(1);
    target.other();
    target.path({ seq: 1, points: LEG, route });
    target.self({ x: 0, z: 0, moving: false });
    expect(target.destination).toBeNull();
  });

  it('the answer to an older click counts until the newer one is answered', () => {
    const target = walking();
    target.intend(2);
    target.intend(3);
    expect(target.path({ seq: 2, points: [0, 0, 7, 7] })).toEqual({ x: 7, z: 7 });
    target.rejected(3); // the server walks to the older click
    expect(target.destination).toEqual({ x: 7, z: 7 });
    target.intend(4);
    target.path({ seq: 4, points: LEG, route });
    expect(target.destination).toEqual({ x: 900, z: 400 });
  });

  it('is kept over retimed and extended paths, the last leg names the same end', () => {
    const target = walking();
    target.path({ seq: 1, points: [5, 0, 60, 0], route, retimed: true });
    expect(target.destination).toEqual({ x: 900, z: 400 });
    target.path({ seq: 1, points: [40, 0, 60, 0, 120, 0], route, extended: true });
    expect(target.destination).toEqual({ x: 900, z: 400 });
    target.path({ seq: 1, points: [800, 400, 900, 400], extended: true });
    expect(target.destination).toEqual({ x: 900, z: 400 });
  });

  it('a refused newer click leaves the running walk alone', () => {
    const target = walking();
    target.intend(2);
    target.path({ seq: 1, points: [40, 0, 120, 0], route, extended: true });
    target.rejected(2);
    expect(target.destination).toEqual({ x: 900, z: 400 });
    // The refused click cannot be answered any more.
    expect(target.path({ seq: 2, points: LEG })).toBeNull();
  });

  it('route_ended moves it to the end of the running leg', () => {
    const target = walking();
    expect(target.ended({ seq: 8 })).toBeNull();
    expect(target.ended({ seq: 1 })).toEqual({ x: 60, z: 0 });
    expect(target.destination).toEqual({ x: 60, z: 0 });
  });

  it('ends when the server stands after it has walked', () => {
    const target = walking();
    target.self({ x: 30, z: 0, moving: false });
    expect(target.destination).toBeNull();
    expect(target.ended({ seq: 1 })).toBeNull();
  });

  it('a standing sample before the first step does not end it, unless it is there already', () => {
    const target = new RouteTarget();
    target.intend(1);
    target.path({ seq: 1, points: LEG });
    target.self({ x: 0, z: 0, moving: false });
    expect(target.destination).not.toBeNull();
    target.self({ x: 59.8, z: 0.1, moving: false });
    expect(target.destination).toBeNull();
  });

  it('the next leg brings a lost destination back, but not a cancelled one', () => {
    const target = walking();
    target.self({ x: 30, z: 0, moving: false });
    target.path({ seq: 1, points: [30, 0, 120, 0], route, extended: true });
    expect(target.destination).toEqual({ x: 900, z: 400 });
    target.cancel();
    expect(target.destination).toBeNull();
    expect(target.path({ seq: 1, points: [30, 0, 120, 0], route, extended: true })).toBeNull();
    expect(target.destination).toBeNull();
  });
});
