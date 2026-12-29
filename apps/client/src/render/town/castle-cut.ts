/**
 * H1 (docs/milestones/H1.md §7, docs/modules/client-castle.md „Co ustoupí“): what of the castle gives way so that one sees the own character. Not
 * the rule of Kotvín (`building-fade.ts`): there nobody stands in or on a building, here one walks through rooms, on the walls and up
 * the tower. `givesWay` is the whole rule, one pure function:
 *
 * 1. **Whatever ends lower than one and a half figures over the feet of the character stays**, wherever it stands (the owner's rule, `SEE_LOW_M`): every
 *    parapet, battlement, banister and the way one walks on.
 * 2. **A piece gives way only when the line from the camera to the chest of the character runs through it**, through its real shape: a roof is the roof that is
 *    drawn, with its flared eaves, chimneys, dormers and turret (`parts`), the side of the stairs a slope, and through an open door one sees. The wall one
 *    faces, leans on or walks along with the camera behind stays; a pier that stands out of it is a piece of its own and goes alone.
 * 3. In a room there is no roof, and a wall before that room goes as well when it hides the floor just before the character.
 * 4. When the camera hangs in a house and the character is outside, the walls of that house go as well that hide the ground right beside it.
 * 5. What stands on a piece that gave way goes with it (`on`): no parapet stays in the air.
 *
 * What one stands on never gives way, and a mass (wall of the ring, bastion, tower) ends just under the feet of the character, not at the knee of
 * somebody in the court. A piece that gave way comes back only when the line is clear of it by `CLEAR_M`: nothing blinks at an edge.
 *
 * Writes the fade slots of the town material (`x` = id, `y` = fade, `z` = height of the cut). No allocation per frame.
 */
import { CASTLE, CASTLE_ROOMS } from '@ronnage/shared';
import type { Vector3 } from 'three';
import { ROOF_FADE_FOCUS_LIFT_M, ROOF_FADE_S } from '../world/roof-fade';
import { SEE_LOW_M } from '../world/see-through';
import { roofLine, type RoofShape } from './kit-parts';
import { TOWN_CUT_M } from './types';

/** How the top of a piece runs where its box would lie: as a roof, or along a flight of stairs. */
export type CastleSlope =
  /** The roof `gableRoof` draws, middle on the middle of the box: `plate` = world height of the zero of its frame. */
  | {
      readonly kind: 'roof';
      readonly ridge: 'x' | 'z';
      readonly plate: number;
      readonly shape: RoofShape;
    }
  /** World heights of the top at the western or northern end, and at the other one. */
  | { readonly kind: 'ramp'; readonly axis: 'x' | 'z'; readonly from: number; readonly to: number };

/** An opening all through a piece, along its longer side: world metres, `top` = world height. */
export interface CastleOpening {
  readonly from: number;
  readonly to: number;
  readonly top: number;
}

/** Something that stands out of a piece and goes with it, a chimney of a roof: world metres. */
export interface CastlePart {
  readonly x: number;
  readonly z: number;
  readonly halfX: number;
  readonly halfZ: number;
  readonly yMin: number;
  readonly yMax: number;
  /** Not a box but a drum, `halfX` = its radius. From the height `shoulder` on it narrows to a point at the top. */
  readonly round?: true;
  readonly shoulder?: number;
}

/** A box of world metres that can hide somebody. */
export interface CastlePiece extends CastlePart {
  /** Building id of the kit writer; unique in the castle. */
  readonly id: number;
  /**
   * `mass`: ring, bastions, tower, ends under the feet; `gate`: a mass one walks under; `wall`: of a room. Of a `roof`, the `floor` of an
   * upper room, its `things` and a `rim` (parapet, banister, a pier before a wall) nothing stays.
   */
  readonly kind: 'mass' | 'gate' | 'wall' | 'roof' | 'floor' | 'things' | 'rim';
  /** World height its cut is measured from (`BuildingFrame.y`). */
  readonly base: number;
  readonly slope?: CastleSlope;
  readonly parts?: readonly CastlePart[];
  readonly openings?: readonly CastleOpening[];
  /** The piece it stands on and goes with. */
  readonly on?: CastlePiece;
}

/** A drum of the gate and its pointed roof (./fortification), metres over the court and round the middle of the gate. */
const gateDrum = (x: number) =>
  [
    { x, z: 0, halfX: 2.05, halfZ: 2.05, yMin: 0, yMax: 8.35, round: true },
    { x, z: 0, halfX: 2.45, halfZ: 2.45, yMin: 8.35, yMax: 11.7, round: true },
    { x, z: 0, halfX: 2.75, halfZ: 2.75, yMin: 11.7, yMax: 17.2, round: true, shoulder: 11.9 },
  ] as const satisfies readonly CastlePart[];
/** The gate, metres over the court and round its middle: the masonry over the passage, the gatehouse on it and two round towers with pointed roofs. */
export const GATE_SHAPE = {
  ...{ halfX: 4.35, halfZ: 2.05, high: 9.95 },
  openings: [{ from: -2.6, to: 2.6, top: 4.6 }],
  parts: [
    { x: 0, z: 0, halfX: 2.8, halfZ: 1.8, yMin: 8, yMax: 13.5 },
    ...gateDrum(-5),
    ...gateDrum(5),
  ],
} as const satisfies {
  readonly halfX: number;
  readonly halfZ: number;
  readonly high: number;
  readonly openings: readonly CastleOpening[];
  readonly parts: readonly CastlePart[];
};

/** Heights over the court → over the sea. */
export const slopeOverSea = (slope: CastleSlope): CastleSlope => {
  const { court } = CASTLE;
  return slope.kind === 'roof'
    ? { ...slope, plate: court + slope.plate }
    : { ...slope, from: court + slope.from, to: court + slope.to };
};
/** Metres round the middle of the court and over it → of the world. */
export const partOfWorld = (part: CastlePart): CastlePart => ({
  ...{ ...part, x: CASTLE.x + part.x, z: CASTLE.z + part.z },
  ...{ yMin: CASTLE.court + part.yMin, yMax: CASTLE.court + part.yMax },
  ...(part.shoulder === undefined ? {} : { shoulder: CASTLE.court + part.shoulder }),
});

/** Pieces that give way at once: a room with its roof, or the ring, the tower and the stairs behind each other (measured: docs/milestones/H1.md §9). */
export const CASTLE_FADE_SLOTS = 20;

/** A piece that gave way comes back when the line passes it by this much (m). */
const CLEAR_M = 0.35;
/** So far under the feet a mass ends (m): the step one stands on is never cut. */
const UNDER_FEET_M = 0.25;
/** Farther than this from the middle of the court nothing gives way (m). */
const REACH_M = 90;
/** In a room one sees the floor so far before the character (m towards the camera), from this height on. */
const FLOOR_BEFORE_M = 5;
const FLOOR_SEEN_M = 0.3;
/** The grand stairs belong to the vestibule and climb this much over its floor (m). */
const STAIRS_M = 5;
const IN_ROOM_M = 2.6;
/** With the camera in the house and the character outside, so much ground to its left and right is seen as well (m). */
const BESIDE_M = 3;
/** An opening is a little smaller than it is: the head is higher than the chest (m). */
const JAMB_M = 0.1;
const LINTEL_M = 0.35;
/** A piece that gave way stays away at least so long (s): nothing blinks while one walks past a pier. */
const HOLD_S = 1;
/** On the way through a box its real shape is asked so often (m), at least and at most. */
const SAMPLE_M = 0.5;
const SAMPLES = [12, 60] as const;
/** Tiles on the ridge and boards on the edges of a roof (m). */
const RIDGE_TILES_M = 0.12;

type Room = (typeof CASTLE_ROOMS)[number];

/** The room somebody with the feet at `focus` is in. */
export function roomAt(focus: Vector3): Room | null {
  const up = focus.y - CASTLE.court;
  for (const room of CASTLE_ROOMS) {
    const { x0, z0, x1, z1, y } = room;
    if (focus.x < x0 || focus.x > x1 || focus.z < z0 || focus.z > z1) continue;
    const over = up - y;
    if (over > -1 && over < (room.id === 'vestibule' ? STAIRS_M : IN_ROOM_M)) return room;
  }
  return null;
}

const standsOn = (piece: CastlePiece, focus: Vector3): boolean =>
  Math.abs(focus.x - piece.x) < piece.halfX && Math.abs(focus.z - piece.z) < piece.halfZ;

/** A hip climbs from the edge of a roof inwards: metres along the ridge for one across it (`edgeOf` in ./kit-parts). */
const HIP_RUN = 0.72;

/** World height of the top of a piece over a point, without its `parts`. */
export function topAt(piece: CastlePiece, x: number, z: number): number {
  const { slope, yMax } = piece;
  if (!slope) return yMax;
  if (slope.kind === 'roof') {
    const { plate, shape } = slope;
    const [along, across] =
      slope.ridge === 'x' ? [x - piece.x, z - piece.z] : [piece.z - z, x - piece.x];
    // On a hip the tiles lie as low as beside the ridge where it begins (`edgeOf` in ./kit-parts).
    const end = along < 0 ? 0 : 1;
    const inside = Math.max(shape.half + shape.verge[end] - Math.abs(along), 0) / HIP_RUN;
    return (
      plate +
      roofLine(shape, Math.max(Math.abs(across), shape.hip[end] * shape.span - inside)) +
      RIDGE_TILES_M
    );
  }
  const along =
    slope.axis === 'x'
      ? (x - piece.x) / (2 * piece.halfX) + 0.5
      : (z - piece.z) / (2 * piece.halfZ) + 0.5;
  return slope.from + (slope.to - slope.from) * Math.min(1, Math.max(0, along));
}

function isOpen(piece: CastlePiece, x: number, y: number, z: number, grow: number): boolean {
  if (!piece.openings) return false;
  const at = piece.halfX > piece.halfZ ? x : z;
  for (const { from, to, top } of piece.openings)
    if (at > from + JAMB_M + grow && at < to - JAMB_M - grow && y < top - LINTEL_M - grow)
      return true;
  return false;
}

/**
 * The line from the camera to a point runs through the piece where that is higher than `low` (world height). `grow` = the piece is thicker by so much.
 */
function crosses(
  piece: CastlePiece,
  camera: Vector3,
  tx: number,
  ty: number,
  tz: number,
  low: number,
  grow = 0,
): boolean {
  if (crossesBox(piece, piece, camera, tx, ty, tz, low, grow)) return true;
  if (piece.parts)
    for (const part of piece.parts)
      if (crossesBox(part, null, camera, tx, ty, tz, low, grow)) return true;
  return false;
}

/** A point between the sides of the box lies in what is really there, where that is higher than `low`. `piece` = whose shape it is, null = the box or a drum. */
function holds(
  box: CastlePart,
  piece: CastlePiece | null,
  x: number,
  y: number,
  z: number,
  low: number,
  grow: number,
): boolean {
  if (box.round) {
    const { shoulder = box.yMax, yMax } = box;
    const narrow = Math.min(1, Math.max(0, (yMax - y) / Math.max(yMax - shoulder, 0.01)));
    if (Math.hypot(x - box.x, z - box.z) > box.halfX * narrow + grow) return false;
  }
  const top = piece ? topAt(piece, x, z) : box.yMax;
  return top > low && y <= top + grow && !(piece && isOpen(piece, x, y, z, grow));
}

/** The point lies in the shape of the piece or of its parts, thicker by `grow`: for whoever compares it with what is drawn. */
export const isIn = (piece: CastlePiece, x: number, y: number, z: number, grow = 0): boolean =>
  [piece, ...(piece.parts ?? [])].some(
    (box, i) =>
      Math.abs(x - box.x) <= box.halfX + grow &&
      Math.abs(z - box.z) <= box.halfZ + grow &&
      y >= box.yMin - grow &&
      holds(box, i === 0 ? piece : null, x, y, z, -Infinity, grow),
  );

/** `piece` = whose real shape lies in the box, null = the box is all of it. */
function crossesBox(
  box: CastlePart,
  piece: CastlePiece | null,
  camera: Vector3,
  tx: number,
  ty: number,
  tz: number,
  low: number,
  grow: number,
): boolean {
  if (box.yMax + grow <= low) return false;
  const [dx, dy, dz] = [tx - camera.x, ty - camera.y, tz - camera.z];
  const [hx, hz] = [box.halfX + grow, box.halfZ + grow];
  let from = 0;
  let to = 1;
  const halfY = (box.yMax - box.yMin) / 2;
  for (let axis = 0; axis < 3; axis++) {
    const p =
      axis === 0 ? camera.x - box.x : axis === 1 ? camera.z - box.z : camera.y - box.yMin - halfY;
    const d = axis === 0 ? dx : axis === 1 ? dz : dy;
    const half = axis === 0 ? hx : axis === 1 ? hz : halfY + grow;
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(p) > half) return false;
      continue;
    }
    const [a, b] = [(-half - p) / d, (half - p) / d];
    from = Math.max(from, Math.min(a, b));
    to = Math.min(to, Math.max(a, b));
  }
  if (from > to) return false;
  const long = (to - from) * Math.hypot(dx, dy, dz);
  const count = Math.min(SAMPLES[1], Math.max(SAMPLES[0], Math.ceil(long / SAMPLE_M)));
  for (let i = 0; i <= count; i++) {
    const t = from + ((to - from) * i) / count;
    const [x, y, z] = [camera.x + dx * t, camera.y + dy * t, camera.z + dz * t];
    if (holds(box, piece, x, y, z, low, grow)) return true;
  }
  return false;
}

/** The camera hangs in the plan of a house, under its ridge: metres round the court. */
const HOUSES = [
  { x0: -26.4, x1: 26.4, z0: -26, z1: -9.5, top: 11 },
  { x0: -32, x1: -21.8, z0: -6, z1: 9, top: 5 },
] as const;
const inHouse = (camera: Vector3): boolean => {
  const [x, y, z] = [camera.x - CASTLE.x, camera.y - CASTLE.court, camera.z - CASTLE.z];
  return HOUSES.some(({ x0, x1, z0, z1, top }) => x > x0 && x < x1 && z > z0 && z < z1 && y < top);
};

/** The line runs through the piece. A piece that is `gone` stays so until the line is well clear of it, measured before the character, never behind it. */
function hides(piece: CastlePiece, camera: Vector3, focus: Vector3, gone: boolean): boolean {
  const eye = focus.y + ROOF_FADE_FOCUS_LIFT_M;
  const low = focus.y + SEE_LOW_M;
  if (crosses(piece, camera, focus.x, eye, focus.z, low)) return true;
  if (!gone) return false;
  const [dx, dy, dz] = [camera.x - focus.x, camera.y - eye, camera.z - focus.z];
  const t = Math.min(1, (CLEAR_M * 1.5) / Math.max(Math.hypot(dx, dz), 0.01));
  return crosses(
    ...([piece, camera, focus.x + dx * t, eye + dy * t, focus.z + dz * t, low, CLEAR_M] as const),
  );
}

/** The wall stands before the floor in front of the character, in the room it is in. */
function hidesFloor(piece: CastlePiece, camera: Vector3, focus: Vector3, room: Room): boolean {
  const [dx, dz] = [camera.x - focus.x, camera.z - focus.z];
  const far = Math.max(Math.hypot(dx, dz), 0.01);
  const [ux, uz] = [dx / far, dz / far];
  const inside = (at: number, u: number, low: number, high: number) =>
    u === 0 ? Infinity : ((u > 0 ? high - FLOOR_SEEN_M : low + FLOOR_SEEN_M) - at) / u;
  const ahead = Math.min(
    ...([FLOOR_BEFORE_M, far, inside(focus.x, ux, room.x0, room.x1)] as const),
    inside(focus.z, uz, room.z0, room.z1),
  );
  if (ahead <= 0) return false;
  const y = focus.y + FLOOR_SEEN_M;
  return crosses(
    ...([piece, camera, focus.x + ux * ahead, y, focus.z + uz * ahead] as const),
    focus.y + SEE_LOW_M,
  );
}

/** The camera hangs in the house and the character is out in the court: a partition that hides the ground right beside the character fills half of the picture. */
function hidesBeside(piece: CastlePiece, camera: Vector3, focus: Vector3): boolean {
  const [dx, dz] = [camera.x - focus.x, camera.z - focus.z];
  const far = Math.max(Math.hypot(dx, dz), 0.01);
  const eye = focus.y + ROOF_FADE_FOCUS_LIFT_M;
  for (let side = -1; side <= 1; side += 2) {
    const [x, z] = [focus.x - (dz / far) * side * BESIDE_M, focus.z + (dx / far) * side * BESIDE_M];
    if (crosses(piece, camera, x, eye, z, focus.y + SEE_LOW_M)) return true;
  }
  return false;
}

/** True when the piece has to give way for a character whose feet are at `focus`; `gone` = it already did in the last picture. */
export function givesWay(
  piece: CastlePiece,
  room: Room | null,
  camera: Vector3,
  focus: Vector3,
  gone = false,
): boolean {
  const { kind, on } = piece;
  if (on && givesWay(on, room, camera, focus, gone)) return true;
  if (standsOn(piece, focus)) {
    if (kind === 'roof' && room) return true;
    if (kind === 'mass' || kind === 'things') return false;
    if (kind === 'floor' && focus.y > piece.yMin - 0.1) return false;
  }
  if (hides(piece, camera, focus, gone)) return true;
  if (kind !== 'wall') return false;
  if (room && hidesFloor(piece, camera, focus, room)) return true;
  return room === null && inHouse(camera) && hidesBeside(piece, camera, focus);
}

/**
 * Of the pieces that give way, those the character itself is behind, and its roof: they come first when there are more than places (the camera low
 * and far away). The others only open the floor of its room.
 */
export const hidesCharacter = (piece: CastlePiece, camera: Vector3, focus: Vector3): boolean =>
  piece.kind === 'roof' || piece.kind === 'rim' || hides(piece, camera, focus, true);

/** Height over its base at which a piece ends while it gives way (m). */
export function cutOf(piece: CastlePiece, focus: Vector3): number {
  const { kind, base } = piece;
  // Of a wall upstairs no stump may stay before somebody in the court.
  const goes = kind === 'roof' || kind === 'floor' || kind === 'things' || kind === 'rim';
  if (goes || focus.y < base - 1) return 0;
  return Math.max(TOWN_CUT_M, focus.y - base - UNDER_FEET_M);
}

/** What gave way, and until when it stays away. For every caller one of its own; `nowS` is a clock that only runs forward. */
export class CastleYield {
  private readonly until = new Map<CastlePiece, number>();

  isGone(
    piece: CastlePiece,
    room: Room | null,
    camera: Vector3,
    focus: Vector3,
    nowS: number,
  ): boolean {
    const until = this.until.get(piece);
    if (givesWay(piece, room, camera, focus, until !== undefined)) {
      this.until.set(piece, nowS + HOLD_S);
      return true;
    }
    if (until === undefined) return false;
    if (nowS < until) return true;
    this.until.delete(piece);
    return false;
  }

  clear(): void {
    this.until.clear();
  }
}

export class CastleCut {
  /** Pieces that gave way in this frame, for whoever measures (lab, tests). */
  count = 0;
  /** Something of a house gives way: one may look into it. */
  open = false;
  private readonly wanted: CastlePiece[] = [];
  /** So many of `wanted`, from its beginning, hide the character itself. */
  private urgent = 0;
  private clock = 0;
  private readonly yielding = new CastleYield();

  constructor(
    private readonly pieces: readonly CastlePiece[],
    private readonly slots: readonly Vector3[],
  ) {}

  /** The piece gives way now, and with it goes what hangs on it. */
  isGone(id: number): boolean {
    return this.wanted.some((piece) => piece.id === id);
  }

  update(camera: Vector3, focus: Vector3, dtS: number): void {
    const { wanted, slots } = this;
    wanted.length = 0;
    this.clock += Math.max(dtS, 0);
    this.urgent = 0;
    if (Math.abs(focus.x - CASTLE.x) < REACH_M && Math.abs(focus.z - CASTLE.z) < REACH_M) {
      const room = roomAt(focus);
      for (const piece of this.pieces) {
        if (!this.yielding.isGone(piece, room, camera, focus, this.clock)) continue;
        if (!hidesCharacter(piece, camera, focus)) wanted.push(piece);
        else wanted.splice(this.urgent++, 0, piece);
      }
    } else this.yielding.clear();
    this.count = wanted.length;
    this.open = wanted.some(({ kind }) => kind === 'roof' || kind === 'wall' || kind === 'floor');
    const step = Math.max(dtS, 0) / ROOF_FADE_S;
    for (const slot of slots) {
      if (slot.x === 0) continue;
      const piece = wanted.find(({ id }) => id === slot.x);
      slot.y = piece ? Math.min(1, slot.y + step) : Math.max(0, slot.y - step);
      if (piece) slot.z = cutOf(piece, focus);
      else if (slot.y === 0) slot.x = 0;
    }
    for (let i = 0; i < wanted.length; i++) {
      const piece = wanted[i]!;
      if (slots.some(({ x }) => x === piece.id)) continue;
      const free = slots.find(({ x }) => x === 0) ?? (i < this.urgent ? this.leastNeeded() : null);
      if (!free) return;
      free.set(piece.id, Math.min(1, step), cutOf(piece, focus));
    }
  }

  /** The place of a piece that hides nobody, for one that does; null = all of them do. */
  private leastNeeded(): Vector3 | null {
    const { slots, urgent, wanted } = this;
    return slots.find(({ x }) => !wanted.some(({ id }, i) => i < urgent && id === x)) ?? null;
  }
}
