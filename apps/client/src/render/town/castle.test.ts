/**
 * H1 (docs/milestones/H1.md §10, gate 1): the walls the client draws and the cells the map closed are the same castle.
 * What of it gives way to the camera: ./castle-cut.test.
 */
import {
  CASTLE,
  CASTLE_BRIDGE,
  CASTLE_FLOORS,
  CASTLE_FURNITURE,
  castlePlaceAt,
  CASTLE_SOLIDS,
  inCastleRect,
} from '@ronnage/shared';
import { MAX_FLOOR_STEP_M } from '@ronnage/content-schema';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { buildCastle } from './castle-masonry';
import { floors, heightOf, hits, LAND, rooms, triangles } from './castle-testing';
import { KitWriter } from './kit-writer';

const { x: CX, z: CZ, court: COURT } = CASTLE;

/** What stands on closed cells of the plan and is not drawn here: things of the map (tools/map-gen castle.ts) and the suits (`render/castle-life`). */
const BY_THE_MAP = [...CASTLE_SOLIDS, ...CASTLE_FURNITURE].filter(
  ({ id }) => ['well', 'lime_tree', 'waystone'].includes(id) || id.startsWith('suit'),
);
const byTheMap = (x: number, z: number) => BY_THE_MAP.some((solid) => inCastleRect(solid, x, z));

describe('walls and cells of the castle', () => {
  const at = (x: number, y: number, z: number) => new Vector3(x, y, z);
  const cells: { x: number; z: number }[] = [];
  for (let z = CZ - 33.75; z < CZ + 47; z += 0.5)
    for (let x = CX - 39.75; x < CX + 40; x += 0.5) {
      const place = castlePlaceAt(x, z);
      if (place === 'floor' || place === 'court') cells.push({ x, z });
    }

  it('what is closed is seen: at the end of every open cell stands masonry, knee-high at least', () => {
    const open: string[] = [];
    for (const { x, z } of cells) {
      for (const [dx, dz] of [
        [0.5, 0],
        [-0.5, 0],
        [0, 0.5],
        [0, -0.5],
      ] as const) {
        const [nx, nz] = [x + dx, z + dz];
        if (castlePlaceAt(nx, nz) !== 'solid' || byTheMap(nx, nz)) continue;
        // Nobody steps between two chairs of a table: there the eye may go an arm further.
        const far = CASTLE_FURNITURE.some((piece) => inCastleRect(piece, nx, nz)) ? 3.6 : 2.6;
        // The last three: a seat, the top of a table.
        const seen = [0.3, 0.6, 0.87, 0.44, 0.77, 0.83].some((over) => {
          const y = heightOf(x, z) + over;
          // Straight on and a little to both sides: at a corner the masonry stands beside the line.
          return [0, 0.8, -0.8].some((aside) =>
            hits(at(x, y, z), at(x + far * dx + aside * dz, y, z + far * dz + aside * dx)),
          );
        });
        if (!seen) open.push(`${(x - CX).toFixed(2)}, ${(z - CZ).toFixed(2)} > ${dx}, ${dz}`);
      }
    }
    expect(open).toEqual([]);
  });

  /** Heights over the feet where a rail, a banister, a parapet, a wall or a lintel would be. */
  const BARS_M = [0.45, 0.62, 0.87, 1.2, 1.6];

  it('what is open is free: nothing is drawn between two open cells, neither a wall nor the rail of a parapet', () => {
    const walled: string[] = [];
    for (const { x, z } of cells) {
      for (const [dx, dz] of [
        [0.5, 0],
        [0, 0.5],
      ] as const) {
        const place = castlePlaceAt(x + dx, z + dz);
        if (place !== 'floor' && place !== 'court') continue;
        const [here, there] = [heightOf(x, z), heightOf(x + dx, z + dz)];
        // Beside a flight of stairs lies the court: nobody steps up there, whatever the plan says of single cells.
        if (Math.abs(here - there) > MAX_FLOOR_STEP_M) continue;
        const drawn = BARS_M.filter((up) =>
          hits(at(x, here + up, z), at(x + dx, there + up, z + dz)),
        );
        if (drawn.length > 0)
          walled.push(`${(x - CX).toFixed(2)}, ${(z - CZ).toFixed(2)} at ${drawn.join(' ')}`);
      }
    }
    expect(walled).toEqual([]);
  });

  it('… nor in the ward', () => {
    const walled: string[] = [];
    const isOpen = (x: number, z: number) => castlePlaceAt(x, z) === 'ward';
    // North of it the bank of the moat is too steep, whatever the plan says (`tools/map-gen/src/castle.ts`), and the bridge ends.
    for (let z = 577.25; z < 604; z += 0.5)
      for (let x = 894.25; x < 992; x += 0.5) {
        if (!isOpen(x, z)) continue;
        for (const [dx, dz] of [
          [0.5, 0],
          [0, 0.5],
        ] as const) {
          if (!isOpen(x + dx, z + dz)) continue;
          if (BARS_M.some((up) => hits(at(x, LAND + up, z), at(x + dx, LAND + up, z + dz))))
            walled.push(`${x}, ${z}`);
        }
      }
    expect(walled).toEqual([]);
  });

  it('every floor lies under the feet: masonry or boards no more than a hand away', () => {
    const missing: string[] = [];
    for (const { x, z } of cells) {
      const y = floors.at(x, z);
      if (y === null) continue;
      if (!hits(at(x, y + 0.35, z), at(x + 0.01, y - 0.35, z)))
        missing.push(`${(x - CX).toFixed(2)}, ${(z - CZ).toFixed(2)}`);
    }
    expect(missing).toEqual([]);
    expect(CASTLE_FLOORS).toContain(CASTLE_BRIDGE);
  });

  it('whoever leans on a parapet stays on it: every open cell has its floor up to the corners', () => {
    const far = 0.25 - 1 / 1024;
    const fallen = cells.filter(({ x, z }) => {
      const y = floors.at(x, z);
      if (y === null) return false;
      return [-far, far].some((dx) =>
        [-far, far].some((dz) => Math.abs(heightOf(x + dx, z + dz) - y) > MAX_FLOOR_STEP_M),
      );
    });
    expect(fallen).toEqual([]);
    // Over the parapets of the tower and a bastion, where one fell 13 and 5 metres.
    expect(heightOf(CX + 29.499, CZ + 7.999) - COURT).toBe(CASTLE.tower);
    expect(heightOf(CX - 37.499, CZ - 31.499) - COURT).toBe(CASTLE.walk);
  });

  it('before the bridge the feet follow the land, so nothing drawn there is higher than a finger over it, however it lies', () => {
    const [x0, z0] = [CASTLE.x, CASTLE.z + 47.2];
    const land = (x: number, z: number) => CASTLE.court - 1.6 + 0.1 * (x - x0) - 0.1 * (z - z0);
    const w = new KitWriter();
    buildCastle(w, new KitWriter(true), new KitWriter(), land);
    const over: number[] = [];
    for (let i = 0; i < w.position.length; i += 3) {
      const [x, y, z] = w.position.slice(i, i + 3) as [number, number, number];
      if (Math.abs(x - x0) < 2.4 && z > z0 + 0.06 && z < z0 + 4) over.push(y - land(x, z));
    }
    expect(over.length).toBeGreaterThan(50);
    expect(Math.max(...over)).toBeLessThan(0.08);
    // And one does see them.
    expect(Math.max(...over)).toBeGreaterThan(0.02);
  });

  it('costs little: the castle under 50 000 triangles, no room over 15 000', () => {
    const each = Object.fromEntries(rooms.map(({ id, w }) => [id, w.triangles]));
    expect(triangles, JSON.stringify(each)).toBeLessThan(50_000);
    expect(Object.keys(each)).toHaveLength(6);
    for (const [room, count] of Object.entries(each)) {
      expect(count, room).toBeGreaterThan(1000);
      expect(count, room).toBeLessThanOrEqual(15_000);
    }
  });
});
