/**
 * Walking by the keys in tests (./place-walks.test.ts, ./tide.test.ts): somebody sees a place and holds the keys towards it, in eight
 * directions, corrected every 0.4 s, and steps aside when something stops them.
 */
import { decodeBlockedRuns, decodeGroundRuns, type ZoneMap } from '@ronnage/content-schema';
import {
  fromSteerUnits,
  steerStepUnits,
  stepWithCollision,
  toSteerUnits,
  type CollisionGrid,
} from '@ronnage/shared';
import type { Point } from './layout';

const TICK_MS = 100;
const RUN_MPS = 9;
const EIGHTH = 8192;
/** Ticks one direction of the keys is held, and a step aside. */
const HELD = 4;
const ASIDE = 6;

export interface WalkGround {
  grid: CollisionGrid;
  groundAt(x: number, z: number): string;
  closed(x: number, z: number): boolean;
  /** Walks by the keys from a to b; how often it had to step aside, null = it gave up. */
  keyWalk(a: Point, arrived: (p: Point) => boolean, b: Point): number | null;
  /** Land itself is in the way: water, rock or a wall longer than 6 m on the straight line. */
  shutOff(a: Point, b: Point): boolean;
}

export function walkGround(map: ZoneMap): WalkGround {
  const { cols, rows, cell_size_m: cellSize } = map.nav;
  const grid: CollisionGrid = {
    ...{ cols, rows, cellSize },
    blocked: decodeBlockedRuns(map.nav.blocked_runs, cols * rows),
  };
  const ground = decodeGroundRuns(map.ground.runs, map.ground.cols * map.ground.rows);
  const groundAt = (x: number, z: number): string =>
    map.ground.palette[ground[Math.floor(z) * map.ground.cols + Math.floor(x)] as number] as string;
  const closed = (x: number, z: number): boolean =>
    grid.blocked[Math.floor(z * 2) * grid.cols + Math.floor(x * 2)] !== 0;

  function keyWalk(a: Point, arrived: (p: Point) => boolean, b: Point): number | null {
    const step = steerStepUnits(RUN_MPS, TICK_MS);
    let p = { x: toSteerUnits(a.x), z: toSteerUnits(a.z) };
    const at = (): Point => ({ x: fromSteerUnits(p.x), z: fromSteerUnits(p.z) });
    const hold = (angle: number, ticks: number): number => {
      const from = at();
      for (let k = 0; k < ticks && !arrived(at()); k++) {
        p = stepWithCollision(grid, p.x, p.z, angle & 65_535, step);
      }
      return Math.hypot(at().x - from.x, at().z - from.z);
    };
    let asides = 0;
    let side = 1;
    for (let k = 0; k < 60; k++) {
      const { x, z } = at();
      if (arrived({ x, z })) return asides;
      const towards = Math.round(Math.atan2(b.x - x, b.z - z) / (Math.PI / 4)) * EIGHTH;
      if (hold(towards, HELD) > 1 || arrived(at())) continue;
      if (asides === 3) return null;
      asides += 1;
      // Aside until it is free, then past the thing, before the eye goes back to the place.
      if (hold(towards + side * 2 * EIGHTH, ASIDE) < 2) {
        side = -side;
        hold(towards + side * 2 * EIGHTH, ASIDE);
      }
      hold(towards, ASIDE);
    }
    return null;
  }

  function shutOff(a: Point, b: Point): boolean {
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    let run = 0;
    for (let s = 0; s <= length; s += 0.25) {
      const [x, z] = [a.x + ((b.x - a.x) * s) / length, a.z + ((b.z - a.z) * s) / length];
      if (!closed(x, z)) {
        run = 0;
        continue;
      }
      run += 0.25;
      if (['water', 'rock', 'snow'].includes(groundAt(x, z)) || run > 6) return true;
    }
    return false;
  }
  return { grid, groundAt, closed, keyWalk, shutOff };
}
