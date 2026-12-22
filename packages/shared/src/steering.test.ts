/**
 * M4.6 (docs/milestones/M4.6.md §4.5): the deterministic steering step shared by the server sim and
 * the client prediction. Golden values pin the integer direction table, so a change of the
 * algorithm (or an engine that rounds differently) fails here first.
 */
import { describe, expect, it } from 'vitest';
import {
  cellUnitsOf,
  collisionGridFromRuns,
  fromSteerUnits,
  headingOfSteerAngle,
  isUnitWalkable,
  openCollisionGrid,
  STEER_DIR_SCALE,
  steerAngleOfHeading,
  steerDirection,
  steerStepUnits,
  stepWithCollision,
  toSteerUnits,
  type CollisionGrid,
} from './steering';

/** ASCII grid (row 0 = north, z = 0), one character per 0.5 m cell, `#` = blocked. */
function gridOf(rows: readonly string[]): CollisionGrid {
  const cols = rows[0]?.length ?? 0;
  const blocked = new Uint8Array(cols * rows.length);
  rows.forEach((row, r) => {
    [...row].forEach((ch, c) => {
      if (ch === '#') blocked[r * cols + c] = 1;
    });
  });
  return { cols, rows: rows.length, cellSize: 0.5, blocked };
}

/** Deterministic PRNG for the property tests (mulberry32). */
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

const CELL = 512;
const E = 16_384; // +X
const N = 32_768; // -Z (0 = +Z, 16384 = +X, 32768 = -Z, 49152 = -X)
const W = 49_152;

describe('steerDirection', () => {
  it('is exact at the compass angles and 11585 on the diagonals', () => {
    expect(steerDirection(0)).toEqual({ dx: 0, dz: 16_384 });
    expect(steerDirection(8_192)).toEqual({ dx: 11_585, dz: 11_585 });
    expect(steerDirection(E)).toEqual({ dx: 16_384, dz: 0 });
    expect(steerDirection(24_576)).toEqual({ dx: 11_585, dz: -11_585 });
    expect(steerDirection(N)).toEqual({ dx: 0, dz: -16_384 });
    expect(steerDirection(40_960)).toEqual({ dx: -11_585, dz: -11_585 });
    expect(steerDirection(W)).toEqual({ dx: -16_384, dz: 0 });
    expect(steerDirection(57_344)).toEqual({ dx: -11_585, dz: 11_585 });
  });

  it('matches the golden table (any change of the algorithm must update it deliberately)', () => {
    const golden: [number, number, number][] = [
      [1, 2, 16_384],
      [100, 157, 16_383],
      [1_234, 1_934, 16_269],
      [4_096, 6_270, 15_137],
      [8_191, 11_584, 11_586],
      [8_193, 11_586, 11_584],
      [12_288, 15_137, 6_270],
      [20_000, 15_409, -5_567],
      [30_000, 4_297, -15_810],
      [45_678, -15_484, -5_357],
      [60_000, -8_293, 14_130],
      [65_535, -2, 16_384],
      [16_385, 16_384, -2],
      [32_769, -2, -16_384],
      [49_151, -16_384, -2],
      [40_000, -10_471, -12_601],
    ];
    for (const [angle, dx, dz] of golden) {
      expect(steerDirection(angle), `angle ${angle}`).toEqual({ dx, dz });
    }
  });

  it('keeps |d| within 16384 ± 4 over a sweep of 4096 angles and stays within 0.5 of sin/cos', () => {
    for (let i = 0; i < 4_096; i++) {
      const angle = i * 16 + (i % 16);
      const { dx, dz } = steerDirection(angle);
      const sq = dx * dx + dz * dz;
      expect(sq).toBeGreaterThanOrEqual(16_380 ** 2);
      expect(sq).toBeLessThanOrEqual(16_388 ** 2);
      const theta = angle * (Math.PI / 32_768);
      // informative bound against the platform's sin/cos (not used by the algorithm)
      expect(Math.abs(dx - Math.sin(theta) * STEER_DIR_SCALE)).toBeLessThan(0.51);
      expect(Math.abs(dz - Math.cos(theta) * STEER_DIR_SCALE)).toBeLessThan(0.51);
    }
  });

  it('is point-symmetric: dir(a + 32768) = -dir(a), without negative zeros', () => {
    for (let a = 0; a < 32_768; a++) {
      const d = steerDirection(a);
      const o = steerDirection(a + 32_768);
      expect(o.dx).toBe(d.dx === 0 ? 0 : -d.dx);
      expect(o.dz).toBe(d.dz === 0 ? 0 : -d.dz);
      expect(Object.is(o.dx, -0) || Object.is(o.dz, -0)).toBe(false);
    }
  });

  it('is mirror-symmetric: dir(-a) = (-dx, dz)', () => {
    for (let a = 1; a < 65_536; a += 7) {
      const d = steerDirection(a);
      const m = steerDirection(65_536 - a);
      expect(m.dx).toBe(d.dx === 0 ? 0 : -d.dx);
      expect(m.dz).toBe(d.dz);
    }
  });

  it('reduces the angle modulo 65536 and treats junk as 0', () => {
    expect(steerDirection(65_536)).toEqual(steerDirection(0));
    expect(steerDirection(65_536 + 4_096)).toEqual(steerDirection(4_096));
    expect(steerDirection(-16_384)).toEqual(steerDirection(W));
    expect(steerDirection(Number.NaN)).toEqual(steerDirection(0));
    expect(steerDirection(4_096.9)).toEqual(steerDirection(4_096));
  });
});

describe('units and helpers', () => {
  it('converts metres and angles', () => {
    expect(toSteerUnits(60)).toBe(61_440);
    expect(fromSteerUnits(61_440)).toBe(60);
    expect(fromSteerUnits(toSteerUnits(25.0004))).toBe(25);
    expect(headingOfSteerAngle(E)).toBeCloseTo(Math.PI / 2, 12);
    expect(steerAngleOfHeading(Math.PI / 2)).toBe(E);
    expect(steerAngleOfHeading(-Math.PI / 2)).toBe(W);
    expect(steerStepUnits(5, 100)).toBe(512);
    expect(steerStepUnits(5 * 1.4, 100)).toBe(717);
    // 2026-12: balance.movement.run_factor 1.8 -> 9 m/s running, 0.9 m per 10 Hz tick
    expect(steerStepUnits(5 * 1.8, 100)).toBe(922);
    expect(steerStepUnits(0, 100)).toBe(0);
    expect(cellUnitsOf(openCollisionGrid(10, 10))).toBe(CELL);
  });

  it('decodes RLE grids and checks walkability with the grid edge as a wall', () => {
    const grid = collisionGridFromRuns(4, 2, 0.5, [3, 2, 3]);
    expect(isUnitWalkable(grid, 0, 0)).toBe(true);
    expect(isUnitWalkable(grid, 3 * CELL, 0)).toBe(false);
    expect(isUnitWalkable(grid, 0, CELL)).toBe(false);
    expect(isUnitWalkable(grid, -1, 0)).toBe(false);
    expect(isUnitWalkable(grid, 4 * CELL, CELL)).toBe(false);
  });
});

describe('stepWithCollision', () => {
  const open = openCollisionGrid(20, 20);

  it('moves freely by the truncated direction vector', () => {
    expect(stepWithCollision(open, 5_000, 5_000, 0, 512)).toEqual({
      x: 5_000,
      z: 5_512,
      blockedX: false,
      blockedZ: false,
    });
    // 11585 * 512 / 16384 = 362.03 -> 362
    expect(stepWithCollision(open, 5_000, 5_000, 8_192, 512)).toEqual({
      x: 5_362,
      z: 5_362,
      blockedX: false,
      blockedZ: false,
    });
    // 717 units at the run speed, westwards
    expect(stepWithCollision(open, 5_000, 5_000, W, 717)).toMatchObject({ x: 4_283, z: 5_000 });
    const free = stepWithCollision(open, 5_000, 5_000, 20_000, 512);
    expect(free.x - 5_000).toBe(Math.trunc((15_409 * 512) / 16_384));
    expect(free.z - 5_000).toBe(Math.trunc((-5_567 * 512) / 16_384));
  });

  it('does not move with a step of 0', () => {
    expect(stepWithCollision(open, 100, 100, 0, 0)).toEqual({
      x: 100,
      z: 100,
      blockedX: false,
      blockedZ: false,
    });
  });

  // 4 x 3 m, a wall column at x 2.0..2.5 (col 4)
  const wall = gridOf(Array.from({ length: 6 }, () => '....#...'));

  it('stops head-on at the edge of a wall, never inside it', () => {
    let x = 1_500;
    const z = 1_000;
    for (let i = 0; i < 4; i++) {
      const r = stepWithCollision(wall, x, z, E, 512);
      expect(isUnitWalkable(wall, r.x, r.z)).toBe(true);
      x = r.x;
    }
    expect(x).toBe(4 * CELL - 1);
    expect(stepWithCollision(wall, x, z, E, 512)).toEqual({
      x,
      z,
      blockedX: true,
      blockedZ: false,
    });
    // from the other side, moving west, it stops at the first unit of col 5
    expect(stepWithCollision(wall, 5 * CELL + 100, z, W, 512)).toMatchObject({
      x: 5 * CELL,
      blockedX: true,
    });
  });

  it('never tunnels through a one-cell wall at the 9 m/s running step (922 > 512 units)', () => {
    const run = steerStepUnits(5 * 1.8, 100);
    const z = 1_000;
    for (let start = 0; start < 4 * CELL; start += 37) {
      let x = start;
      for (let i = 0; i < 6; i++) {
        const r = stepWithCollision(wall, x, z, E, run);
        expect(isUnitWalkable(wall, r.x, r.z)).toBe(true);
        expect(r.x).toBeLessThan(4 * CELL);
        x = r.x;
      }
      expect(x).toBe(4 * CELL - 1);
    }
  });

  it('slides along a wall at 45 degrees with the parallel component intact', () => {
    const x = 4 * CELL - 1;
    const r = stepWithCollision(wall, x, 1_000, 8_192, 512);
    expect(r).toEqual({ x, z: 1_362, blockedX: true, blockedZ: false });
    const back = stepWithCollision(wall, x, 1_362, 24_576, 512);
    expect(back).toEqual({ x, z: 1_000, blockedX: true, blockedZ: false });
  });

  it('stops in a corner where both axes are blocked', () => {
    const corner = gridOf(['....#', '....#', '#####']);
    const r = stepWithCollision(corner, 4 * CELL - 1, 2 * CELL - 1, 8_192, 512);
    expect(r).toEqual({ x: 4 * CELL - 1, z: 2 * CELL - 1, blockedX: true, blockedZ: true });
  });

  it('never passes a diagonal gap between two blocked cells', () => {
    const gap = gridOf(['.#', '#.']);
    let x = 400;
    let z = 400;
    for (let i = 0; i < 5; i++) {
      const r = stepWithCollision(gap, x, z, 8_192, 512);
      x = r.x;
      z = r.z;
    }
    expect({ x, z }).toEqual({ x: CELL - 1, z: CELL - 1 });
  });

  it('clamps at the zone edges', () => {
    const small = openCollisionGrid(2, 2);
    expect(stepWithCollision(small, 100, 100, W, 512)).toMatchObject({ x: 0, blockedX: true });
    expect(stepWithCollision(small, 100, 100, N, 512)).toMatchObject({ z: 0, blockedZ: true });
    expect(stepWithCollision(small, 1_900, 1_900, 8_192, 512)).toEqual({
      x: 2_047,
      z: 2_047,
      blockedX: true,
      blockedZ: true,
    });
  });

  it('a 2 m step never tunnels through a one-cell wall at any angle', () => {
    const random = prng(7);
    for (let i = 0; i < 2_000; i++) {
      const x = Math.floor(random() * 4 * CELL); // west of the wall (cols 0..3)
      const z = Math.floor(random() * 6 * CELL);
      const angle = Math.floor(random() * 65_536);
      const r = stepWithCollision(wall, x, z, angle, 2_048);
      expect(r.x).toBeLessThan(4 * CELL);
      expect(isUnitWalkable(wall, r.x, r.z)).toBe(true);
    }
  });

  it('a blocked start moves straight to a walkable target or not at all', () => {
    expect(stepWithCollision(wall, 4 * CELL + 10, 1_000, E, 512)).toEqual({
      x: 4 * CELL + 522,
      z: 1_000,
      blockedX: false,
      blockedZ: false,
    });
    expect(stepWithCollision(wall, 4 * CELL + 10, 1_000, 0, 512)).toEqual({
      x: 4 * CELL + 10,
      z: 1_000,
      blockedX: false,
      blockedZ: true,
    });
  });

  /** A 16 x 16 m grid with random pillars. */
  function randomGrid(seed: number): CollisionGrid {
    const random = prng(seed);
    const grid = openCollisionGrid(16, 16);
    const blocked = new Uint8Array(grid.blocked.length);
    for (let i = 0; i < blocked.length; i++) blocked[i] = random() < 0.2 ? 1 : 0;
    blocked[16 * grid.cols + 16] = 0; // start cell (8.0..8.5 m)
    return { ...grid, blocked };
  }

  function randomWalk(grid: CollisionGrid, seed: number, steps: number): number[] {
    const random = prng(seed);
    let x = 16 * CELL + 256;
    let z = 16 * CELL + 256;
    const trace: number[] = [];
    for (let i = 0; i < steps; i++) {
      const angle = Math.floor(random() * 65_536);
      const step = 1 + Math.floor(random() * 1_200);
      const r = stepWithCollision(grid, x, z, angle, step);
      const moved = Math.hypot(r.x - x, r.z - z);
      expect(moved).toBeLessThanOrEqual(step * (1 + 1 / 4_096) + 1e-9);
      expect(Number.isInteger(r.x) && Number.isInteger(r.z)).toBe(true);
      expect(isUnitWalkable(grid, r.x, r.z)).toBe(true);
      x = r.x;
      z = r.z;
      trace.push(x, z);
    }
    return trace;
  }

  it('a replay of 1000 random steps gives identical results and never enters a blocked cell', () => {
    const grid = randomGrid(11);
    const first = randomWalk(grid, 99, 1_000);
    const second = randomWalk(grid, 99, 1_000);
    expect(second).toEqual(first);
    expect(new Set(first).size).toBeGreaterThan(10); // it actually moved
  });
});
