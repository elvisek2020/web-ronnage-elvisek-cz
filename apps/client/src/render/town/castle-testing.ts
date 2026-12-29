/**
 * For the tests of the castle: every triangle the client draws of it, and lines through them. Built once per file of tests.
 */
import { CASTLE, CASTLE_FLOORS } from '@ronnage/shared';
import { createFloorField } from '@ronnage/content-schema';
import { Vector3 } from 'three';
import { buildCastle } from './castle-masonry';
import { KitWriter, TOWN_SURFACES } from './kit-writer';

const { x: CX, z: CZ, court: COURT } = CASTLE;
const writer = new KitWriter();
const ward = new KitWriter();
/** The ward stands on level land here. */
export const LAND = 29;
const castle = buildCastle(writer, new KitWriter(true), ward, () => LAND);
export const { pieces, rooms } = castle;
export const byId = new Map(pieces.map((piece) => [piece.id, piece]));
export const floors = createFloorField(CASTLE_FLOORS);
export const heightOf = (x: number, z: number) => floors.at(x, z) ?? COURT;

export interface Triangle {
  readonly id: number;
  readonly p: readonly number[];
  /** Masonry, not trim: a window frame or a nail has no back. */
  readonly solid: boolean;
}
const SQUARE_M = 2;
const squares = new Map<string, Triangle[]>();
let counted = 0;
for (const { position, data, indices, solid } of [writer, ward, ...rooms.map(({ w }) => w)].map(
  (w) => ({
    ...{ position: w.position, data: w.data, solid: w.solidIndices, indices: () => w.indices() },
  }),
)) {
  const index = indices();
  for (let i = 0; i < index.length; i += 3) {
    const corners = [index[i], index[i + 1], index[i + 2]] as number[];
    const kind = TOWN_SURFACES[Math.floor((data[corners[0]! * 4] as number) / 16)];
    if (kind === 'cut') continue; // drawn only while the piece gives way
    if (position === writer.position || position === ward.position) counted++;
    const p = corners.flatMap((v) => position.slice(3 * v, 3 * v + 3));
    const triangle: Triangle = {
      id: data[corners[0]! * 4 + 2] as number,
      p,
      solid: i < solid,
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

/** Triangles of the castle and its ward, without the rooms. */
export const triangles = counted;
/** Every triangle once. */
export const allTriangles = (): Set<Triangle> => new Set([...squares.values()].flat());

/** The segment a → b runs through a triangle that `counts` (`y` = height, `t` = share of the way where it does). */
export function hits(
  a: Vector3,
  b: Vector3,
  counts: (triangle: Triangle, y: number, t: number) => boolean = () => true,
): boolean {
  const [dx, dy, dz] = [b.x - a.x, b.y - a.y, b.z - a.z];
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (SQUARE_M / 8)));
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
      if (t >= 0 && t <= 1 && counts(triangle, a.y + dy * t, t)) return true;
    }
  }
  return false;
}

export interface FirstHit {
  /** Share of the way from a to b. */
  readonly t: number;
  readonly front: boolean;
  readonly id: number;
  readonly solid: boolean;
}

/** What a line from a to b (and on to `far` times as far) meets first, and whether it looks at its front: a back is a hole in the masonry. */
export function firstHit(a: Vector3, b: Vector3, far = 1): FirstHit | null {
  let first: FirstHit | null = null;
  const to = b.clone().sub(a).multiplyScalar(far).add(a);
  const [dx, dy, dz] = [to.x - a.x, to.y - a.y, to.z - a.z];
  hits(a, to, ({ id, p, solid }, _y, t) => {
    if (first && t >= first.t - 1e-6) return false;
    const [e1x, e1y, e1z] = [p[3]! - p[0]!, p[4]! - p[1]!, p[5]! - p[2]!];
    const [e2x, e2y, e2z] = [p[6]! - p[0]!, p[7]! - p[1]!, p[8]! - p[2]!];
    const along =
      dx * (e1y * e2z - e1z * e2y) + dy * (e1z * e2x - e1x * e2z) + dz * (e1x * e2y - e1y * e2x);
    first = { t, front: along < 0, id, solid };
    return false;
  });
  const found = first as FirstHit | null;
  return found && { ...found, t: found.t * far };
}

/** Metres round the middle of the court: a walk through every room, up every stair, all round on the walls and up the tower. */
export const WALKS: Readonly<Record<string, readonly (readonly [number, number])[]>> = {
  bridge: [
    [0, 46],
    [0, 18],
  ],
  court: [
    [-14, 18],
    [-14, 7],
    [-20, 12],
    [-28, 14],
    [-20.5, 11],
    [-20.5, -7],
    [-6, -7.8],
    [15, -7.8],
    [29, -7],
    [29, -2.5],
    [14, -2],
    [14, 18],
    [-14, 18],
  ],
  'corner of the court': [
    [-20.5, -7],
    [-29, -8],
    [-30, -20],
  ],
  'under the palace': [
    [-13.7, -9.2],
    [-13.7, -8],
    [-9, -8],
    [-9, -9.2],
    [-9, -8],
    [3, -8],
    [3, -9.2],
    [6, -8.2],
    [12.5, -8.2],
    [12.5, -9.4],
    [10, -9.4],
  ],
  'vestibule and hall': [
    [-3.7, -7],
    [-3.7, -13],
    [0, -13.3],
    [5, -13.3],
    [13.5, -13.3],
    [14, -17],
    [14, -23],
    [7, -23],
    [6, -13.3],
  ],
  kitchen: [
    [14, -13.4],
    [22, -13.4],
    [23.8, -16],
    [23.8, -19],
    [19.5, -19],
  ],
  'grand stairs': [
    [-4, -13],
    [0, -14],
    [0, -18],
    [-10, -18],
    [-13, -18],
    [-13, -13.5],
  ],
  library: [
    [-13, -18],
    [-19, -18],
    [-22, -18],
    [-21.4, -22],
    [-21.4, -28],
  ],
  'bunk room': [
    [-18, 1.5],
    [-25, 1.5],
    [-26, 7],
    [-26, -1.5],
  ],
  'western walls': [
    [-21.4, -28],
    [-34, -28],
    [-34, 28],
    [-8, 28],
  ],
  'western stairs': [
    [-28.5, 24.5],
    [-16, 24.5],
    [-16, 28],
  ],
  'eastern walls': [
    [-21.4, -28],
    [34, -28],
    [34, 28],
    [8, 28],
  ],
  'eastern stairs': [
    [28.5, 24.5],
    [16, 24.5],
    [16, 28],
  ],
  tower: [
    [34, 10.3],
    [19.8, 10.3],
    [19.7, 1.1],
    [28.5, 1.1],
    [28.5, 7.2],
    [22.4, 7.2],
    [22.4, 1.5],
  ],
};

/** The feet along a walk, every `step` metres. */
export function feetOf(walk: readonly (readonly [number, number])[], step: number): Vector3[] {
  const feet: Vector3[] = [];
  for (let i = 1; i < walk.length; i++) {
    const [[ax, az], [bx, bz]] = [walk[i - 1]!, walk[i]!];
    const count = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / step));
    for (let k = i === 1 ? 0 : 1; k <= count; k++) {
      const [x, z] = [CX + ax + ((bx - ax) * k) / count, CZ + az + ((bz - az) * k) / count];
      feet.push(new Vector3(x, heightOf(x, z), z));
    }
  }
  return feet;
}

/** What of a figure one looks for: three lines of points up its body as the camera sees it, the middle of the chest first. */
export function bodyOf(focus: Vector3, camera: Vector3): Vector3[] {
  const [dx, dz] = [camera.x - focus.x, camera.z - focus.z];
  const far = Math.max(Math.hypot(dx, dz), 0.01);
  return [0, -0.22, 0.22].flatMap((side) =>
    [1.2, 1.6, 0.8, 0.3].map(
      (up) => new Vector3(focus.x - (dz / far) * side, focus.y + up, focus.z + (dx / far) * side),
    ),
  );
}

/** Where the camera hangs: `yaw` 0 = south of the character, `pitch` over the horizon (degrees). */
export function cameraOf(focus: Vector3, yaw: number, pitch: number, metres: number): Vector3 {
  const [a, b] = [(yaw * Math.PI) / 180, (pitch * Math.PI) / 180];
  const flat = Math.cos(b) * metres;
  return new Vector3(
    focus.x + Math.sin(a) * flat,
    focus.y + Math.sin(b) * metres,
    focus.z + Math.cos(a) * flat,
  );
}
