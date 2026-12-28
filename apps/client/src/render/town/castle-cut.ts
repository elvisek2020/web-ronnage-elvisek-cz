/**
 * H1 (docs/milestones/H1.md §7, docs/modules/client-castle.md): what of the castle gives way so that one sees the own character. Not
 * the rule of Kotvín (`building-fade.ts`): there nobody stands in or on a building, here one walks through rooms, on the walls and up
 * the tower.
 *
 * - Whoever is in a room sees no roof, and a wall sinks only when it stands between the camera and the floor of that room.
 * - A mass (wall of the ring, bastion, tower) between camera and character ends just under the feet of the character, not at the knee of
 *   somebody in the court: the stairs one climbs stay, and so does the tower under them.
 * - Walls beside the lens go, too, when the camera hangs in the palace while the character is out in the court.
 * - What one stands on never gives way. Its parapet does only where the look really goes through it: not under it, not over it.
 *
 * Writes the fade slots of the town material (`x` = id, `y` = fade, `z` = height of the cut). No allocation per frame.
 */
import { CASTLE, CASTLE_ROOMS } from '@ronnage/shared';
import type { Vector3 } from 'three';
import {
  ROOF_FADE_FOCUS_LIFT_M,
  ROOF_FADE_S,
  segmentHitsRoof,
  type RoofBox,
} from '../world/roof-fade';
import { TOWN_CUT_M } from './types';

export interface CastlePiece extends RoofBox {
  /** Building id of the kit writer; unique in the castle. */
  readonly id: number;
  /**
   * `mass`: ring, bastions, tower, ends under the feet; `gate`: a mass one walks under; `wall`: of a room. Of a `roof`, the `floor` of an
   * upper room, its `things` and a `rim` (parapet, banister) nothing stays.
   */
  readonly kind: 'mass' | 'gate' | 'wall' | 'roof' | 'floor' | 'things' | 'rim';
  /** World height its cut is measured from (`BuildingFrame.y`). */
  readonly base: number;
}

/** Pieces that give way at once: a room with its roof, or the ring, the tower and the stairs behind each other (measured: docs/milestones/H1.md §9). */
export const CASTLE_FADE_SLOTS = 14;

/** The camera sees past the side of a piece by this much before it counts as hidden (m). */
const SIGHT_M = 0.35;
/** So far under the feet a mass ends (m): the step one stands on is never cut. */
const UNDER_FEET_M = 0.25;
/** Farther than this from the middle of the court nothing gives way (m). */
const REACH_M = 90;
/** Corners and middle of the floor of a room, as shares of its size. */
const SPOTS = [
  [0.08, 0.08],
  [0.92, 0.08],
  [0.92, 0.92],
  [0.08, 0.92],
  [0.5, 0.5],
] as const;
/** The grand stairs belong to the vestibule and climb this much over its floor (m). */
const STAIRS_M = 5;
const IN_ROOM_M = 2.6;
/** A wall so near to a camera that hangs in the house fills half of the picture (m). */
const BEFORE_LENS_M = 5;
/** … and so far before it across the room: the wall towards the court, where the look goes out. */
const ACROSS_ROOM_M = 13;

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

const standsOn = (piece: CastlePiece, focus: Vector3): boolean => {
  const [dx, dz] = [focus.x - piece.x, focus.z - piece.z];
  return (
    Math.abs(dx * piece.cos - dz * piece.sin) < piece.halfX &&
    Math.abs(dx * piece.sin + dz * piece.cos) < piece.halfZ
  );
};

/** Height at which the look from the eye to the camera leaves a box one stands in (world m): over its top nothing of it is in the way. */
function leavesAt(piece: CastlePiece, camera: Vector3, focus: Vector3, eye: number): number {
  const [dx, dz] = [focus.x - piece.x, focus.z - piece.z];
  const [cx, cz] = [camera.x - focus.x, camera.z - focus.z];
  const [x, z] = [dx * piece.cos - dz * piece.sin, dx * piece.sin + dz * piece.cos];
  const [vx, vz] = [cx * piece.cos - cz * piece.sin, cx * piece.sin + cz * piece.cos];
  const until = (at: number, v: number, half: number) =>
    v === 0 ? Infinity : ((v > 0 ? half : -half) - at) / v;
  const t = Math.min(until(x, vx, piece.halfX), until(z, vz, piece.halfZ), 1);
  return eye + (camera.y - eye) * t;
}

const hidesRoom = (piece: CastlePiece, camera: Vector3, room: Room): boolean =>
  SPOTS.some(([u, v]) =>
    segmentHitsRoof(
      piece,
      camera,
      room.x0 + (room.x1 - room.x0) * u,
      CASTLE.court + room.y + 0.3,
      room.z0 + (room.z1 - room.z0) * v,
      0,
    ),
  );

/** The character is outside and the camera hangs in the house: a partition beside the lens is no better than one before the character. */
const fillsPicture = (piece: CastlePiece, camera: Vector3): boolean =>
  camera.y < piece.yMax + BEFORE_LENS_M &&
  Math.abs(camera.x - piece.x) < piece.halfX + BEFORE_LENS_M &&
  piece.z - camera.z < piece.halfZ + ACROSS_ROOM_M &&
  camera.z - piece.z < piece.halfZ &&
  camera.z > CASTLE_ROOMS[0].z0 &&
  camera.z < CASTLE_ROOMS[0].z1;

/** True when the piece has to give way for a character whose feet are at `focus`. */
export function givesWay(
  piece: CastlePiece,
  room: Room | null,
  camera: Vector3,
  focus: Vector3,
): boolean {
  const { kind } = piece;
  if (kind === 'roof' && room && standsOn(piece, focus)) return true;
  if ((kind === 'mass' || kind === 'things') && standsOn(piece, focus)) return false;
  if (kind === 'floor' && standsOn(piece, focus) && focus.y > piece.yMin - 0.1) return false;
  const eye = focus.y + ROOF_FADE_FOCUS_LIFT_M;
  if (kind === 'rim' && standsOn(piece, focus))
    return leavesAt(piece, camera, focus, eye) < piece.yMax + SIGHT_M;
  if (segmentHitsRoof(piece, camera, focus.x, eye, focus.z, SIGHT_M)) return true;
  if (room === null && kind === 'wall' && fillsPicture(piece, camera)) return true;
  return room !== null && kind === 'wall' && hidesRoom(piece, camera, room);
}

/**
 * Of the pieces that give way, those the character itself is behind, and its roof: they come first when there are more than places (the camera low
 * and far away). The others only open the floor of its room.
 */
export const hidesCharacter = (piece: CastlePiece, camera: Vector3, focus: Vector3): boolean =>
  piece.kind === 'roof' ||
  piece.kind === 'rim' ||
  segmentHitsRoof(piece, camera, focus.x, focus.y + ROOF_FADE_FOCUS_LIFT_M, focus.z, SIGHT_M);

/** Height over its base at which a piece ends while it gives way (m). */
export function cutOf(piece: CastlePiece, focus: Vector3): number {
  const { kind, base } = piece;
  // Of a wall upstairs no stump may stay before somebody in the court.
  const goes = kind === 'roof' || kind === 'floor' || kind === 'things' || kind === 'rim';
  if (goes || focus.y < base - 1) return 0;
  return Math.max(TOWN_CUT_M, focus.y - base - UNDER_FEET_M);
}

export class CastleCut {
  /** Pieces that gave way in this frame, for whoever measures (lab, tests). */
  count = 0;
  /** Something of a house gives way: one may look into it. */
  open = false;
  private readonly wanted: CastlePiece[] = [];
  /** So many of `wanted`, from its beginning, hide the character itself. */
  private urgent = 0;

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
    this.urgent = 0;
    if (Math.abs(focus.x - CASTLE.x) < REACH_M && Math.abs(focus.z - CASTLE.z) < REACH_M) {
      const room = roomAt(focus);
      for (const piece of this.pieces) {
        if (!givesWay(piece, room, camera, focus)) continue;
        if (!hidesCharacter(piece, camera, focus)) wanted.push(piece);
        else wanted.splice(this.urgent++, 0, piece);
      }
    }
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
