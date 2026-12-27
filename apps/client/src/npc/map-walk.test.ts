import type { NpcGuide, NpcGuideEntry } from '@ronnage/content-schema';
import { openCollisionGrid } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { AROUND_M, IN_FRONT_M, mapWalkPoint } from './map-walk';
import { peopleNow } from './npc-guide';
import { followStories } from './presence';

const people = [{ id: 'npc.a', x: 50, z: 60, heading: Math.PI / 2 }] as unknown as NpcGuideEntry[];

/** 100 × 100 m, free except the given squares `[x0, z0, x1, z1]`; `hollow` squares are free again. */
function gridWith(solid: readonly number[][], hollow: readonly number[][] = []) {
  const grid = openCollisionGrid(100, 100);
  const fill = ([x0 = 0, z0 = 0, x1 = 0, z1 = 0]: readonly number[], value: 0 | 1) => {
    for (let z = z0 * 2; z < z1 * 2; z++) {
      for (let x = x0 * 2; x < x1 * 2; x++) grid.blocked[z * grid.cols + x] = value;
    }
  };
  for (const square of solid) fill(square, 1);
  for (const square of hollow) fill(square, 0);
  return grid;
}

describe('mapWalkPoint (M6.1)', () => {
  it('stops in front of the person under the pointer', () => {
    const at = mapWalkPoint({ x: 50.4, z: 59.2 }, people, null, null);
    expect(at.x).toBeCloseTo(50 + IN_FRONT_M);
    expect(at.z).toBeCloseTo(60);
  });

  it('knows somebody who walks where they are now (M6.5)', () => {
    const guide = { zones: { 'zone.a': people } } as unknown as NpcGuide;
    expect(peopleNow(guide, 'zone.a', () => null)).toEqual(people);
    const now = peopleNow(guide, 'zone.a', () => ({
      ...{ x: 10, z: 20, heading: 0 },
      moving: true,
      to: 'inn',
    }));
    expect(mapWalkPoint({ x: 50, z: 60 }, now, null, null)).toEqual({ x: 50, z: 60 });
    expect(mapWalkPoint({ x: 10, z: 20 }, now, null, null)).toEqual({ x: 10, z: 20 + IN_FRONT_M });
  });

  it('leaves out who is not there for the own character (P4)', () => {
    const rows = [
      { ...people[0]!, when: { quest_open: 'quest.word' } },
      { ...people[0]!, x: 20, when: { quest_done: 'quest.word' } },
    ];
    const guide = { zones: { 'zone.a': rows } } as unknown as NpcGuide;
    const xOf = () => peopleNow(guide, 'zone.a', () => null).map(({ x }) => x);
    expect(xOf()).toEqual([50]);
    const stop = followStories(rows, { isDone: () => true });
    expect(xOf()).toEqual([20]);
    stop();
    expect(xOf()).toEqual([50]);
  });

  it('leaves every click on free ground alone', () => {
    const click = { x: 52, z: 60 };
    expect(mapWalkPoint(click, people, null, null)).toBe(click);
    expect(mapWalkPoint(click, people, gridWith([]), { x: 1, z: 1 })).toBe(click);
  });

  it('stops beside a solid thing on the side the character comes from', () => {
    const grid = gridWith([[40, 40, 44, 44]]);
    const west = mapWalkPoint({ x: 42, z: 42 }, [], grid, { x: 10, z: 42 });
    expect(west.x).toBeLessThan(40);
    expect(west.x).toBeGreaterThan(38);
    const south = mapWalkPoint({ x: 42, z: 42 }, [], grid, { x: 42, z: 90 });
    expect(south.z).toBeGreaterThanOrEqual(44);
  });

  it('never picks the closed inside of a ruin', () => {
    const grid = gridWith([[38, 38, 48, 48]], [[41, 41, 45, 45]]);
    grid.blocked[86 * grid.cols + 86] = 1; // a stone in the middle
    const at = mapWalkPoint({ x: 43.2, z: 43.2 }, [], grid, { x: 43.2, z: 10 });
    expect(at.z).toBeLessThan(38);
  });

  it('gives up in the middle of a mountain', () => {
    const click = { x: 50, z: 50 };
    const half = AROUND_M + 2;
    const grid = gridWith([[50 - half, 50 - half, 50 + half, 50 + half]]);
    expect(mapWalkPoint(click, [], grid, { x: 1, z: 1 })).toBe(click);
  });
});
