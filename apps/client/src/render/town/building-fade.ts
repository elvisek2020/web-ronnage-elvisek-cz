/**
 * M6.3 town kit (docs/milestones/M6.3.md §6.1): which buildings hide the own character. The capsule
 * from the camera to the character's chest (test of `../world/roof-fade.ts`) picks at most
 * `TOWN_FADE_SLOTS` buildings; each eases to its faded state and back over `ROOF_FADE_S`. The shader
 * then dithers everything of them above their cut (`cutHeight`). No allocation per frame.
 */
import type { MapProp } from '@ronnage/content-schema';
import type { Vector3 } from 'three';
import { propSize } from '../props';
import {
  ROOF_FADE_FOCUS_LIFT_M,
  ROOF_FADE_S,
  segmentHitsRoof,
  type RoofBox,
} from '../world/roof-fade';
import { TOWN_FADE_FLOOR_M, TOWN_FADE_SLOTS } from './town-material';
import type { TownBuildingPlan } from './town-plan';
import { TOWN_CUT_M, TOWN_GATE_CUT_M } from './types';

/** Roofs, turrets and jetties reach beyond the prop box by these. */
const ABOVE = 1.3;
const BEYOND_M = 0.6;
/** Buildings farther than this from the character never matter (m). */
const REACH_M = 45;
/** The game camera never goes farther than 40 m; a farther one looks at the town itself (m). */
const CAMERA_MAX_M = 46;
/** A house goes to the ground when the camera stands this near to its walls (m) and lower than … */
const OVER_M = 1.2;
/** … this above its floor (m): its room would fill the lower part of the screen. */
const OVER_HEIGHT_M = 9;
/** The vault of a gate, on average over its width (m); below it the passage is open. */
const VAULT_M = 4.6;
/** Half of a gate tower with its foot (m) and how far its axis stands beside the passage (`fortification.ts`). */
const TOWER_HALF_M = 2.05;
const TOWER_BESIDE_M = 1;
/** Speed at which the cut moves (m/s): from the height of a gate to a foot in one fade. */
const CUT_SPEED = (TOWN_GATE_CUT_M - TOWN_CUT_M) / ROOF_FADE_S;

export interface FadeBox extends RoofBox {
  readonly id: number;
  /** No walkable cell inside (everything but the gates). */
  readonly solid: boolean;
  /** Masonry all through (town walls): no room to look into. */
  readonly wall: boolean;
  /** Radius of a round building without its eaves (m), 0 = it has corners. */
  readonly round: number;
  /** Depth of the open porch behind the front (m): people walk under it. */
  readonly porch: number;
  /** Floor of the building (m). */
  readonly groundY: number;
  /** A gate hides somebody with its storey over the passage or with one of its towers, never as a block. */
  readonly gate: { readonly storey: RoofBox; readonly towers: readonly RoofBox[] } | null;
}

/** Buildings that stand on a circle: the corners of their prop box are open ground. */
const ROUND: ReadonlySet<string> = new Set(['windmill', 'lighthouse', 'round_tower']);
/** The camera sees past the side of a wall by this much before it counts as hidden (m). */
const SIGHT_M = 0.35;

/** The forge of the smithy and the loggia of the town hall (`special-buildings.ts`). */
const PORCH_M: Readonly<Partial<Record<string, number>>> = { smithy: 3.9, town_hall: 2.3 };

export function fadeBoxOf(plan: TownBuildingPlan, groundY: number): FadeBox {
  const { prop } = plan;
  const size = propSize(prop);
  const yMax = groundY + size.height * (prop.model === 'town_wall' ? 1.4 : ABOVE) + 1;
  return {
    id: plan.id,
    groundY,
    gate: prop.model === 'town_gate' ? gateParts(prop, groundY, yMax) : null,
    solid: prop.model !== 'town_gate',
    wall: prop.model === 'town_wall' || prop.model === 'round_tower',
    round: ROUND.has(prop.model) ? Math.min(size.width, size.depth) / 2 : 0,
    porch: PORCH_M[prop.model] ?? 0,
    x: prop.x,
    z: prop.z,
    cos: Math.cos(prop.rot),
    sin: Math.sin(prop.rot),
    // A gate is wider than its opening: two drums of 2 m stand 1 m beside it.
    halfX: size.width / 2 + (prop.model === 'town_gate' ? 3 : BEYOND_M),
    halfZ: size.depth / 2 + BEYOND_M,
    yMin: groundY + TOWN_FADE_FLOOR_M,
    yMax,
  };
}

function gateParts(prop: MapProp, groundY: number, yMax: number): NonNullable<FadeBox['gate']> {
  const { width, depth } = propSize(prop);
  const [cos, sin] = [Math.cos(prop.rot), Math.sin(prop.rot)];
  const part = (x: number, halfX: number, halfZ: number, low: number): RoofBox => ({
    x: prop.x + x * cos,
    z: prop.z - x * sin,
    cos,
    sin,
    halfX,
    halfZ,
    yMin: groundY + low,
    yMax,
  });
  const beside = width / 2 + TOWER_BESIDE_M;
  return {
    storey: part(0, width / 2, depth / 2 + 0.2, VAULT_M),
    towers: [-beside, beside].map((x) => part(x, TOWER_HALF_M, TOWER_HALF_M, TOWN_CUT_M)),
  };
}

/** The camera stands in or low over the footprint of a house. */
function cameraOver(box: FadeBox, camera: Vector3): boolean {
  if (camera.y - box.groundY > OVER_HEIGHT_M) return false;
  const dx = camera.x - box.x;
  const dz = camera.z - box.z;
  return (
    Math.abs(dx * box.cos - dz * box.sin) < box.halfX - BEYOND_M + OVER_M &&
    Math.abs(dx * box.sin + dz * box.cos) < box.halfZ - BEYOND_M + OVER_M
  );
}

/** Where a tower of a gate would still hide the character with its stump (m around the line of sight). */
const STUMP_ROOM_M = 0.6;
const stump: { -readonly [K in keyof RoofBox]: RoofBox[K] } = {
  x: 0,
  z: 0,
  cos: 1,
  sin: 0,
  halfX: 0,
  halfZ: 0,
  yMin: 0,
  yMax: 0,
};

/**
 * How much of a building in the way stays: the foot of a house, the towers of a gate up to `TOWN_GATE_CUT_M`
 * unless a stump itself stands before the character, nothing of a house the camera stands in.
 */
export function cutHeight(box: FadeBox, camera: Vector3, focus: Vector3): number {
  if (box.solid && !box.wall && cameraOver(box, camera)) return 0;
  if (!box.gate) return TOWN_CUT_M;
  const y = focus.y + ROOF_FADE_FOCUS_LIFT_M;
  for (const tower of box.gate.towers) {
    Object.assign(stump, tower);
    stump.yMax = box.groundY + TOWN_GATE_CUT_M;
    if (segmentHitsRoof(stump, camera, focus.x, y, focus.z, STUMP_ROOM_M)) return TOWN_CUT_M;
  }
  return TOWN_GATE_CUT_M;
}

/**
 * Somebody who stands right at a house, nearer than its eaves reach (`BEYOND_M`), is behind it only when the line of
 * sight runs through the walls themselves: in front of them nothing is in the way and the house stays.
 */
function beforeTheWall(box: FadeBox, camera: Vector3, focus: Vector3): boolean {
  const [dx, dz] = [focus.x - box.x, focus.z - box.z];
  const x = dx * box.cos - dz * box.sin;
  const z = dx * box.sin + dz * box.cos;
  if (Math.abs(x) > box.halfX + SIGHT_M || Math.abs(z) > box.halfZ + SIGHT_M) return false;
  const [cx, cz] = [camera.x - box.x, camera.z - box.z];
  const ux = cx * box.cos - cz * box.sin - x;
  const uz = cx * box.sin + cz * box.cos - z;
  if (box.round > 0) {
    // Nearest point of the way to the camera from the axis.
    const t = Math.min(Math.max(-(x * ux + z * uz) / Math.max(ux * ux + uz * uz, 1e-6), 0), 1);
    return Math.hypot(x + t * ux, z + t * uz) >= box.round;
  }
  // The same line against the walls (slabs of the box without its eaves).
  let [from, to] = [0, 1];
  for (const [at, step, half] of [
    [x, ux, box.halfX - BEYOND_M],
    [z, uz, box.halfZ - BEYOND_M],
  ] as const) {
    if (Math.abs(step) < 1e-9) {
      if (Math.abs(at) >= half) return true;
      continue;
    }
    const [a, b] = [(-half - at) / step, (half - at) / step];
    from = Math.max(from, Math.min(a, b));
    to = Math.min(to, Math.max(a, b));
  }
  return from >= to;
}

/** Whether a building hides the character: a gate only with what really lies in the line of sight. */
function hides(box: FadeBox, camera: Vector3, focus: Vector3, y: number): boolean {
  if (!segmentHitsRoof(box, camera, focus.x, y, focus.z, SIGHT_M)) return false;
  if (!box.gate) return !beforeTheWall(box, camera, focus);
  if (segmentHitsRoof(box.gate.storey, camera, focus.x, y, focus.z, SIGHT_M)) return true;
  for (const tower of box.gate.towers) {
    if (segmentHitsRoof(tower, camera, focus.x, y, focus.z, SIGHT_M)) return true;
  }
  return false;
}

/**
 * Nobody can stand inside a house (except in an open porch), so a focus in there is a camera looking at the house itself
 * (photo mode): it stays whole.
 */
function inside(box: FadeBox, focus: Vector3): boolean {
  const dx = focus.x - box.x;
  const dz = focus.z - box.z;
  if (box.round > 0) return Math.hypot(dx, dz) < box.round - 0.3;
  const front = dx * box.sin + dz * box.cos;
  const deep = box.halfZ - BEYOND_M - 0.3;
  return (
    Math.abs(dx * box.cos - dz * box.sin) < box.halfX - BEYOND_M - 0.3 &&
    front > -deep &&
    front < deep - box.porch
  );
}

/**
 * Writes the ids of the buildings between `camera` and the character (feet at `focus`) into `out`,
 * nearest to the character first; returns their number.
 */
export function buildingsInTheWay(
  boxes: readonly FadeBox[],
  camera: Vector3,
  focus: Vector3,
  out: Int32Array,
): number {
  if (camera.distanceTo(focus) > CAMERA_MAX_M) return 0;
  let count = 0;
  const y = focus.y + ROOF_FADE_FOCUS_LIFT_M;
  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i] as FadeBox;
    const dx = box.x - focus.x;
    const dz = box.z - focus.z;
    if (dx * dx + dz * dz > REACH_M * REACH_M) continue;
    if (box.solid && inside(box, focus)) continue;
    if (!hides(box, camera, focus, y)) continue;
    const distance = dx * dx + dz * dz;
    // Insertion into the short list, nearest first.
    let at = count;
    while (at > 0) {
      const other = boxes[out[at - 1] as number] as FadeBox;
      if ((other.x - focus.x) ** 2 + (other.z - focus.z) ** 2 <= distance) break;
      at--;
    }
    if (at >= out.length) continue;
    for (let k = Math.min(count, out.length - 1); k > at; k--) out[k] = out[k - 1] as number;
    out[at] = i;
    count = Math.min(count + 1, out.length);
  }
  for (let k = 0; k < count; k++) out[k] = (boxes[out[k] as number] as FadeBox).id;
  return count;
}

/** Eases the fade slots of the shader (`x` = id, `y` = fade, `z` = height of the cut). */
export class BuildingFade {
  private readonly wanted = new Int32Array(TOWN_FADE_SLOTS);
  private readonly byId: ReadonlyMap<number, FadeBox>;

  constructor(
    private readonly boxes: readonly FadeBox[],
    private readonly slots: readonly Vector3[],
  ) {
    this.byId = new Map(boxes.map((box) => [box.id, box]));
  }

  update(camera: Vector3, focus: Vector3, dtS: number, enabled: boolean): void {
    const count = enabled ? buildingsInTheWay(this.boxes, camera, focus, this.wanted) : 0;
    const step = Math.max(dtS, 0) / ROOF_FADE_S;
    for (const slot of this.slots) {
      if (slot.x === 0) continue;
      const keep = this.has(slot.x, count);
      slot.y = keep ? Math.min(1, slot.y + step) : Math.max(0, slot.y - step);
      if (keep) {
        const cut = this.cutOf(slot.x, camera, focus);
        const move = CUT_SPEED * Math.max(dtS, 0);
        slot.z = slot.z < cut ? Math.min(cut, slot.z + move) : Math.max(cut, slot.z - move);
      }
      if (slot.y === 0 && !keep) slot.x = 0;
    }
    for (let k = 0; k < count; k++) {
      const id = this.wanted[k] as number;
      let free: Vector3 | null = null;
      let taken = false;
      for (const slot of this.slots) {
        if (slot.x === id) taken = true;
        else if (slot.x === 0 && !free) free = slot;
      }
      if (!taken && free) free.set(id, Math.min(1, step), this.cutOf(id, camera, focus));
    }
  }

  private cutOf(id: number, camera: Vector3, focus: Vector3): number {
    const box = this.byId.get(id);
    return box ? cutHeight(box, camera, focus) : TOWN_CUT_M;
  }

  private has(id: number, count: number): boolean {
    for (let k = 0; k < count; k++) if (this.wanted[k] === id) return true;
    return false;
  }
}
