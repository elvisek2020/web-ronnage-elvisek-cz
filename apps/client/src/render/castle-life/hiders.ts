/**
 * H1 (docs/modules/client-castle-life.md „Co ustoupí“): walls of the castle give way so that one sees the own character (`town/castle-cut.ts`). What stands on such a wall
 * or hangs on it must not stay in the air: here is which masonry each of them belongs to. The rule itself is asked, never copied. Pure.
 */
import { CASTLE } from '@ronnage/shared';
import type { Vector3 } from 'three';
import {
  GATE_SHAPE,
  partOfWorld,
  type CastlePiece,
  type CastleYield,
  type roomAt,
} from '../town/castle-cut';
import type { Sight } from './sights';

const { court, halfX, halfZ, walk } = CASTLE;
type Room = ReturnType<typeof roomAt>;

/** Metres round the middle of the court, heights over it. */
const piece = (
  kind: CastlePiece['kind'],
  [x0, x1, z0, z1]: readonly [number, number, number, number],
  [low, high]: readonly [number, number],
): CastlePiece => ({
  ...{ id: 0, kind, base: court },
  ...{ x: CASTLE.x + (x0 + x1) / 2, z: CASTLE.z + (z0 + z1) / 2 },
  ...{ halfX: (x1 - x0) / 2, halfZ: (z1 - z0) / 2 },
  ...{ yMin: court + low, yMax: court + high },
});

/** Low enough to be the foot of a wall that was cut (m). */
const LOW_M = 0.6;
const BASTION_M = 4.3;
/** Middle of the pieces of a wall is never farther than this from what hangs on it (m). */
const HALF_WALL_M = 6;
const PARAPET_THICK_M = 0.5;

/** The gate with the lantern under its arch and the orders on its pier. */
export const GATE_PIECES = [
  {
    ...piece(
      'gate',
      [
        ...([-GATE_SHAPE.halfX, GATE_SHAPE.halfX] as const),
        ...([halfZ - GATE_SHAPE.halfZ, halfZ + GATE_SHAPE.halfZ] as const),
      ],
      [LOW_M, GATE_SHAPE.high],
    ),
    parts: GATE_SHAPE.parts.map((part) => partOfWorld({ ...part, z: halfZ + part.z })),
    openings: GATE_SHAPE.openings.map(({ from, to, top }) => ({
      ...{ from: CASTLE.x + from, to: CASTLE.x + to, top: court + top },
    })),
  },
] as const;
/** The bastion under a fire. `at` in world metres. */
export function bastionPieces(at: { readonly x: number; readonly z: number }): CastlePiece[] {
  const [x, z] = [Math.sign(at.x - CASTLE.x) * halfX, Math.sign(at.z - CASTLE.z) * halfZ];
  const box = [x - BASTION_M, x + BASTION_M, z - BASTION_M, z + BASTION_M] as const;
  const on = piece('mass', box, [LOW_M, walk]);
  return [on, { ...piece('rim', box, [walk, walk + 1.7]), on }];
}

/** Only the parapet it is built into, not the way before it: whoever stands there and looks at it still sees it. */
export function sightPieces({ at }: Pick<Sight, 'at'>): CastlePiece[] {
  const [x, z] = [at.x - CASTLE.x, at.z - CASTLE.z];
  const onBastion = Math.abs(x) > halfX - BASTION_M && Math.abs(z) > halfZ - BASTION_M;
  const [mass] = onBastion ? bastionPieces(at) : [wallOf(x, z)];
  const alongX = Math.abs(z) > halfZ + 1 && !onBastion;
  const out = Math.sign(alongX ? z : x);
  const strip = (middle: number) =>
    [middle + out * 0.02, middle + out * PARAPET_THICK_M].sort((a, b) => a - b);
  const [from, to] = strip(alongX ? z : x) as [number, number];
  const box = alongX
    ? ([x - HALF_WALL_M, x + HALF_WALL_M, from, to] as const)
    : ([from, to, z - HALF_WALL_M, z + HALF_WALL_M] as const);
  return [mass!, { ...piece('rim', box, [walk, walk + 1.75]), on: mass! }];
}
/** The wall of the ring under a point of its parapet. */
function wallOf(x: number, z: number): CastlePiece {
  const [mx, mz] = [Math.sign(x) * halfX, Math.sign(z) * halfZ];
  const box =
    Math.abs(z) > halfZ
      ? ([x - HALF_WALL_M, x + HALF_WALL_M, mz - 2, mz + 2] as const)
      : ([mx - 2, mx + 2, z - HALF_WALL_M, z + HALF_WALL_M] as const);
  return piece('mass', box, [LOW_M, walk]);
}

/** One of the pieces is out of the way now, and what is on it with it. `yielding` is the memory of whoever asks, `nowS` its clock. */
export function isGone(
  yielding: CastleYield,
  pieces: readonly CastlePiece[],
  room: Room,
  camera: Vector3,
  focus: Vector3,
  nowS: number,
): boolean {
  let gone = false;
  // Every one of them is asked: each remembers for itself.
  for (const one of pieces) gone = yielding.isGone(one, room, camera, focus, nowS) || gone;
  return gone;
}
