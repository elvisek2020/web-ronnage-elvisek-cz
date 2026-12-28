/**
 * H1 (docs/milestones/H1.md §10, gates 1 and 5): the walls the client draws and the cells the map closed are the same castle, and wherever one
 * stands in it, from every side one sees oneself.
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
import { createFloorField, MAX_FLOOR_STEP_M } from '@ronnage/content-schema';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { ROOF_FADE_FOCUS_LIFT_M } from '../world/roof-fade';
import {
  CASTLE_FADE_SLOTS,
  CastleCut,
  cutOf,
  givesWay,
  hidesCharacter,
  roomAt,
  type CastlePiece,
} from './castle-cut';
import { buildCastle } from './castle-masonry';
import { KitWriter, TOWN_SURFACES } from './kit-writer';

const { x: CX, z: CZ, court: COURT } = CASTLE;
const writer = new KitWriter();
const ward = new KitWriter();
const castle = buildCastle(writer, new KitWriter(true), ward, () => 29);
const { pieces, rooms } = castle;
const byId = new Map(pieces.map((piece) => [piece.id, piece]));
const floors = createFloorField(CASTLE_FLOORS);
const heightOf = (x: number, z: number) => floors.at(x, z) ?? COURT;

interface Triangle {
  readonly id: number;
  readonly p: readonly number[];
  /** Height over the ground of its building at the three corners. */
  readonly up: readonly number[];
}
const SQUARE_M = 2;
const squares = new Map<string, Triangle[]>();
let triangles = 0;
for (const { position, data, indices } of [writer, ward, ...rooms.map(({ w }) => w)].map((w) => ({
  ...{ position: w.position, data: w.data, indices: () => w.indices() },
}))) {
  const index = indices();
  for (let i = 0; i < index.length; i += 3) {
    const corners = [index[i], index[i + 1], index[i + 2]] as number[];
    const kind = TOWN_SURFACES[Math.floor((data[corners[0]! * 4] as number) / 16)];
    if (kind === 'cut') continue; // drawn only while the piece gives way
    if (position === writer.position || position === ward.position) triangles++;
    const p = corners.flatMap((v) => position.slice(3 * v, 3 * v + 3));
    const triangle: Triangle = {
      id: data[corners[0]! * 4 + 2] as number,
      p,
      up: corners.map((v) => (data[4 * v + 3] as number) / 100),
    };
    const [xs, zs] = [
      [p[0]!, p[3]!, p[6]!],
      [p[2]!, p[5]!, p[8]!],
    ];
    for (let sz = Math.floor(Math.min(...zs) / SQUARE_M); sz <= Math.max(...zs) / SQUARE_M; sz++)
      for (
        let sx = Math.floor(Math.min(...xs) / SQUARE_M);
        sx <= Math.max(...xs) / SQUARE_M;
        sx++
      ) {
        const key = `${sx},${sz}`;
        const own = squares.get(key);
        if (own) own.push(triangle);
        else squares.set(key, [triangle]);
      }
  }
}

/** Shares of the segment a → b where it runs through a triangle that `counts`. */
function hits(
  a: Vector3,
  b: Vector3,
  counts: (triangle: Triangle, y: number) => boolean = () => true,
): boolean {
  const [dx, dy, dz] = [b.x - a.x, b.y - a.y, b.z - a.z];
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (SQUARE_M / 2)));
  const seen = new Set<string>();
  for (let s = 0; s <= steps; s++) {
    const key = `${Math.floor((a.x + (dx * s) / steps) / SQUARE_M)},${Math.floor((a.z + (dz * s) / steps) / SQUARE_M)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const triangle of squares.get(key) ?? []) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = triangle.p as [
        ...[number, number, number, number, number, number, number, number, number],
      ];
      // Möller–Trumbore, both sides.
      const [e1x, e1y, e1z] = [bx - ax, by - ay, bz - az];
      const [e2x, e2y, e2z] = [cx - ax, cy - ay, cz - az];
      const [px, py, pz] = [dy * e2z - dz * e2y, dz * e2x - dx * e2z, dx * e2y - dy * e2x];
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-9) continue;
      const [tx, ty, tz] = [a.x - ax, a.y - ay, a.z - az];
      const u = (tx * px + ty * py + tz * pz) / det;
      if (u < 0 || u > 1) continue;
      const [qx, qy, qz] = [ty * e1z - tz * e1y, tz * e1x - tx * e1z, tx * e1y - ty * e1x];
      const v = (dx * qx + dy * qy + dz * qz) / det;
      if (v < 0 || u + v > 1) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) / det;
      if (t >= 0 && t <= 1 && counts(triangle, a.y + dy * t)) return true;
    }
  }
  return false;
}

/** What stands on closed cells of the plan and is not drawn here: things of the map (tools/map-gen castle.ts) and the suits (`render/castle-life`). */
const BY_THE_MAP = [...CASTLE_SOLIDS, ...CASTLE_FURNITURE].filter(
  ({ id }) => id === 'well' || id === 'lime_tree' || id.startsWith('suit'),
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

  it('what is open is free: no wall runs between two open cells, at the height of the chest', () => {
    const walled: string[] = [];
    for (const { x, z } of cells) {
      for (const [dx, dz] of [
        [0.5, 0],
        [0, 0.5],
      ] as const) {
        const place = castlePlaceAt(x + dx, z + dz);
        if (place !== 'floor' && place !== 'court') continue;
        const from = at(x, heightOf(x, z) + 1.2, z);
        const to = at(x + dx, heightOf(x + dx, z + dz) + 1.2, z + dz);
        if (hits(from, to)) walled.push(`${(x - CX).toFixed(2)}, ${(z - CZ).toFixed(2)}`);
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

/** Round the middle of the court: where one stands, for the view from every side. */
const SPOTS: Readonly<Record<string, readonly [number, number]>> = {
  vestibule: [-4, -13],
  'grand stairs': [-5, -18],
  hall: [10, -16],
  'by the door of the hall': [10, -11.5],
  kitchen: [22, -14],
  chamber: [-13, -16],
  library: [-22, -16],
  'before the hearth': [8.5, -22.8],
  'behind the counter': [22, -18],
  'by the desk': [-22, -12.8],
  'way out of the library': [-21.4, -26],
  'bunk room': [-27, 1.5],
  'court under the palace': [-14, -7],
  'court behind the tower': [26, -3],
  'court before the tower': [22, 16],
  'corner of the court': [-30, -18],
  gate: [0, 28],
  'stairs to the walls': [22, 24.5],
  'northern wall': [0, -28],
  'western wall': [-34, 0],
  'southern wall': [-20, 28],
  'eastern wall at the tower': [34, 8],
  'north-western bastion': [-34, -28],
  'north-eastern bastion': [34, -28],
  'south-western bastion': [-34, 28],
  'south-eastern bastion': [34, 28],
  'foot of the tower': [31.5, 10.3],
  'first flight': [25.5, 10.3],
  landing: [19.8, 10.3],
  'second flight': [19.7, 5.5],
  'head of the stairs': [19.7, 1.1],
  'top of the tower': [25.6, 4],
};

describe('what gives way', () => {
  const DISTANCE_M = 22;
  /** How far a hand may move the camera away; from there more gives way than the shader has places for. */
  const FAR_AWAY_M = [34, 48];
  const PITCHES = [10, 17, 30, 45, 70];
  const cameraOf = (focus: Vector3, yaw: number, pitch: number, metres = DISTANCE_M) => {
    const [a, b] = [(yaw * Math.PI) / 180, (pitch * Math.PI) / 180];
    const flat = Math.cos(b) * metres;
    return new Vector3(
      focus.x + Math.sin(a) * flat,
      focus.y + Math.sin(b) * metres,
      focus.z + Math.cos(a) * flat,
    );
  };
  const eachView = (
    fn: (name: string, camera: Vector3, focus: Vector3, view: string) => void,
    metres = DISTANCE_M,
  ) => {
    for (const [name, [x, z]] of Object.entries(SPOTS)) {
      const focus = new Vector3(CX + x, heightOf(CX + x, CZ + z), CZ + z);
      for (const pitch of PITCHES)
        for (let yaw = 0; yaw < 360; yaw += 4)
          fn(name, cameraOf(focus, yaw, pitch, metres), focus, `${name} ${yaw}/${pitch}`);
    }
  };

  it.each([DISTANCE_M, ...FAR_AWAY_M])(
    'shows the character everywhere, from 90 sides and five tilts, %i m away',
    (metres) => {
      const hidden: string[] = [];
      let views = 0;
      eachView((name, camera, focus, view) => {
        views++;
        // What the shader gets, in one step: the pieces that found a place.
        const slots = Array.from({ length: CASTLE_FADE_SLOTS }, () => new Vector3());
        new CastleCut(pieces, slots).update(camera, focus, 1);
        const cut = new Map(slots.filter(({ x }) => x !== 0).map(({ x, z }) => [x, z]));
        const chest = new Vector3(focus.x, focus.y + ROOF_FADE_FOCUS_LIFT_M + 0.3, focus.z);
        const stays = ({ id }: Triangle, y: number) => {
          const height = cut.get(id);
          return height === undefined || y - (byId.get(id) as CastlePiece).base < height;
        };
        let by = 0;
        if (hits(chest, camera, (t, y) => stays(t, y) && ((by = t.id), true)))
          hidden.push(`${view} ${by}`);
      }, metres);
      expect(views).toBe(Object.keys(SPOTS).length * 90 * PITCHES.length);
      expect(hidden.length / views, hidden.filter((_, k) => k % 25 === 0).join(' | ')).toBeLessThan(
        0.007,
      );
    },
  );

  it('never more pieces than there are places in the shader', () => {
    let most = 0;
    let where = '';
    eachView((_, camera, focus, view) => {
      const room = roomAt(focus);
      const count = pieces.filter((piece) => givesWay(piece, room, camera, focus)).length;
      if (count > most) [most, where] = [count, view];
    });
    expect(most, where).toBeLessThanOrEqual(CASTLE_FADE_SLOTS);
  });

  it('when there are more than places, those that hide the character come first, also before one that has a place', () => {
    const slots = Array.from({ length: 2 }, () => new Vector3());
    const focus = new Vector3(CX + 3.3, COURT + 0.4, CZ - 13.8);
    const camera = cameraOf(focus, 240, 10, 48);
    const ways = pieces.filter((piece) => givesWay(piece, roomAt(focus), camera, focus));
    expect(ways.length).toBeGreaterThan(CASTLE_FADE_SLOTS);
    const urgent = new Set(
      ways.filter((piece) => hidesCharacter(piece, camera, focus)).map(({ id }) => id),
    );
    expect(urgent.size).toBeGreaterThan(2);
    const other = ways.find(({ id }) => !urgent.has(id)) as CastlePiece;
    slots[0]!.set(other.id, 1, 0);
    new CastleCut(pieces, slots).update(camera, focus, 0.1);
    expect(slots.every(({ x }) => urgent.has(x))).toBe(true);
  });

  it('takes the roof from whoever is inside, and leaves the steps under whoever climbs the tower', () => {
    const inHall = new Vector3(CX + 10, COURT + 0.4, CZ - 16);
    const above = cameraOf(inHall, 0, 45);
    const roof = pieces.find(({ kind }) => kind === 'roof') as CastlePiece;
    expect(roomAt(inHall)?.id).toBe('hall');
    expect(givesWay(roof, roomAt(inHall), above, inHall)).toBe(true);
    expect(cutOf(roof, inHall)).toBe(0);
    // From the north the tower stands between: it ends under the feet of whoever is on its first flight.
    const onStairs = new Vector3(CX + 25.5, heightOf(CX + 25.5, CZ + 10.3), CZ + 10.3);
    const north = cameraOf(onStairs, 180, 35);
    const ways = pieces.filter((piece) => givesWay(piece, null, north, onStairs));
    expect(ways.length).toBeGreaterThan(0);
    for (const piece of ways.filter(({ kind }) => kind === 'mass')) {
      const top = piece.base + cutOf(piece, onStairs);
      expect(top).toBeLessThan(onStairs.y);
      expect(top).toBeGreaterThan(onStairs.y - 0.5);
    }
  });

  it('eases into its slots and gives them back', () => {
    const slots = Array.from({ length: CASTLE_FADE_SLOTS }, () => new Vector3());
    const cut = new CastleCut(pieces, slots);
    const focus = new Vector3(CX + 10, COURT + 0.4, CZ - 16);
    const camera = cameraOf(focus, 0, 45);
    cut.update(camera, focus, 0.1);
    expect(cut.count).toBeGreaterThan(0);
    expect(slots.filter(({ x }) => x !== 0)).toHaveLength(cut.count);
    expect(Math.max(...slots.map(({ y }) => y))).toBeCloseTo(0.4);
    for (let i = 0; i < 5; i++) cut.update(camera, focus, 0.1);
    expect(Math.max(...slots.map(({ y }) => y))).toBe(1);
    const away = new Vector3(CX - 300, COURT, CZ);
    for (let i = 0; i < 5; i++) cut.update(cameraOf(away, 0, 45), away, 0.1);
    expect(slots.every(({ x }) => x === 0)).toBe(true);
  });
});
