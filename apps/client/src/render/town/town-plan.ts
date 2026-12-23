/**
 * M6.3 (docs/milestones/M6.3.md §6.1): the plan of the town kit, pure and deterministic. Owner: W3.
 *
 * - `planTownSectors` groups the town props of a scene into `TOWN_SECTOR_M` sectors (the shape of
 *   `TownSector` is fixed in `types.ts`);
 * - `planTownBuildings` gives every kit prop what needs its neighbours: an id, colours no neighbour
 *   shares and the wall stretches hidden behind attached houses.
 */
import type { MapProp } from '@ronnage/content-schema';
import { propSize } from '../props';
import { wallJoints, type WallEnd } from './wall-joints';
import { isTownKitProp, isTownSmallProp, townHash } from './town-models';
import {
  BEAM_TINTS,
  BRICK_TINTS,
  INFILL_TINTS,
  PAINT_TINTS,
  PLASTER_TINTS,
  ROOF_FAMILIES,
  ROOF_TINTS,
  STONE_TINTS,
  type RoofLook,
} from './town-palette';
import { TOWN_SECTOR_M, type TownSector } from './types';

export function planTownSectors(props: readonly MapProp[]): TownSector[] {
  const sectors = new Map<string, { sx: number; sz: number; kit: MapProp[]; small: MapProp[] }>();
  for (const prop of props) {
    const kit = isTownKitProp(prop);
    if (!kit && !isTownSmallProp(prop)) continue;
    const sx = Math.floor(prop.x / TOWN_SECTOR_M);
    const sz = Math.floor(prop.z / TOWN_SECTOR_M);
    const key = `${sx},${sz}`;
    let sector = sectors.get(key);
    if (!sector) {
      sector = { sx, sz, kit: [], small: [] };
      sectors.set(key, sector);
    }
    (kit ? sector.kit : sector.small).push(prop);
  }
  return [...sectors.values()]
    .sort((a, b) => a.sz - b.sz || a.sx - b.sx)
    .map((sector) => ({
      ...sector,
      x: (sector.sx + 0.5) * TOWN_SECTOR_M,
      z: (sector.sz + 0.5) * TOWN_SECTOR_M,
    }));
}

/** Named buildings the map writes as `town_house`: recognised by their shop sign or their place. */
export type TownRole =
  | 'house'
  | 'armoury'
  | 'alchemist'
  | 'harbour_office'
  | 'guardhouse'
  | 'fire_tower'
  | 'dovecote'
  | 'hoist_tower';
const ROLE_OF_SIGN: Readonly<Record<string, TownRole>> = {
  sign_armour: 'armoury',
  sign_potions: 'alchemist',
  sign_trade: 'harbour_office',
};
/**
 * Buildings without a sign, by their place on the plan (`tools/map-gen/src/south-town.ts`): Strážnice
 * by the north gate and three landmarks of the skyline (a fire watch, a dovecote, the hoist tower of
 * Sklad II), one per quarter.
 */
const PLACES: readonly { readonly role: TownRole; readonly x: number; readonly z: number }[] = [
  { role: 'guardhouse', x: 532.5, z: 1248.25 },
  { role: 'fire_tower', x: 573, z: 1298.75 },
  { role: 'dovecote', x: 451.5, z: 1317.25 },
  { role: 'hoist_tower', x: 466.75, z: 1382.75 },
];

/** Sides of a building: 0 = front (+z), 1 = right (+x), 2 = back, 3 = left; side frame yaw = s·90°. */
export type Side = 0 | 1 | 2 | 3;
export const SIDES: readonly Side[] = [0, 1, 2, 3];
/** Spacing of the wall samples (m) and how far in front of the wall they look for a neighbour. */
const SAMPLE_M = 0.5;
const CLEARANCE_M = 0.9;
/** Houses closer than this (m) never share a roof colour. */
const NEIGHBOUR_M = 3.5;

export interface TownBuildingPlan {
  readonly prop: MapProp;
  /** Index in the kit order of the scene, 1-based (0 = none); the shader fades by it. */
  readonly id: number;
  readonly width: number;
  readonly depth: number;
  readonly height: number;
  readonly role: TownRole;
  readonly roof: RoofLook;
  readonly wall: number;
  readonly beam: number;
  readonly paint: number;
  /** Deterministic random 0–1 of this building. */
  readonly hash: (salt: number) => number;
  /** Height (m) of the neighbour standing right in front of side `side` at `u`; 0 = free. */
  readonly coveredTo: (side: Side, u: number) => number;
  /** This side looks at the main square: it gets a door, a shop window and an awning like a front. */
  readonly onSquare: (side: Side) => boolean;
  /** Harbour and customs houses light their lamps first, before the sun is down. */
  readonly early: boolean;
  /** Garden walls: where the piece ends and which pillars it draws (`garden-wall.ts`). */
  readonly wallEnds?: readonly [WallEnd, WallEnd];
}

interface Footprint {
  readonly prop: MapProp;
  readonly cos: number;
  readonly sin: number;
  readonly hw: number;
  readonly hd: number;
  readonly height: number;
}

function footprintOf(prop: MapProp): Footprint {
  const size = propSize(prop);
  return {
    prop,
    cos: Math.cos(prop.rot),
    sin: Math.sin(prop.rot),
    hw: size.width / 2,
    hd: size.depth / 2,
    height: size.height,
  };
}

function contains(f: Footprint, x: number, z: number, grow = 0): boolean {
  const dx = x - f.prop.x;
  const dz = z - f.prop.z;
  return (
    Math.abs(dx * f.cos - dz * f.sin) <= f.hw + grow &&
    Math.abs(dx * f.sin + dz * f.cos) <= f.hd + grow
  );
}

/** Rough gap between two footprints (axis-aligned bounds, exact for right angles). */
function gap(a: Footprint, b: Footprint): number {
  const half = (f: Footprint): [number, number] => [
    Math.abs(f.cos) * f.hw + Math.abs(f.sin) * f.hd,
    Math.abs(f.sin) * f.hw + Math.abs(f.cos) * f.hd,
  ];
  const [ax, az] = half(a);
  const [bx, bz] = half(b);
  return Math.hypot(
    Math.max(Math.abs(a.prop.x - b.prop.x) - ax - bx, 0),
    Math.max(Math.abs(a.prop.z - b.prop.z) - az - bz, 0),
  );
}

const pick = <T>(list: readonly T[], roll: number): T =>
  list[Math.min(Math.floor(roll * list.length), list.length - 1)] as T;

/** The first entry from a rolled start no neighbour uses (falls back to the rolled one). */
function pickFree<T>(list: readonly T[], roll: number, used: ReadonlySet<T>): T {
  const start = Math.min(Math.floor(roll * list.length), list.length - 1);
  for (let i = 0; i < list.length; i++) {
    const candidate = list[(start + i) % list.length] as T;
    if (!used.has(candidate)) return candidate;
  }
  return list[start] as T;
}

/** Covering by its share, then a shade no neighbour has (another covering when all are taken). */
function roofOf(family: number, roll: number, used: ReadonlySet<RoofLook>): RoofLook {
  let from = 0;
  const looks = ROOF_FAMILIES.find(([share]) => family < (from += share))?.[1] ?? ROOF_TINTS;
  const look = pickFree(looks, roll, used);
  return used.has(look) ? pickFree(ROOF_TINTS, roll, used) : look;
}

const HOUSES = new Set(['town_house', 'town_hall', 'inn', 'smithy', 'warehouse', 'temple', 'shed']);

function wallTints(prop: MapProp): readonly number[] {
  if (prop.style === 'plaster') return PLASTER_TINTS;
  if (prop.style === 'brick') return BRICK_TINTS;
  if (prop.model === 'town_house' || prop.model === 'inn') return INFILL_TINTS;
  return STONE_TINTS;
}

function roleOf(f: Footprint, signs: readonly MapProp[]): TownRole {
  if (f.prop.model !== 'town_house' && f.prop.model !== 'warehouse') return 'house';
  const place = PLACES.find((p) => Math.hypot(f.prop.x - p.x, f.prop.z - p.z) < 1.5);
  if (place) return place.role;
  const sign = signs.find((s) => contains(f, s.x, s.z, 0.6));
  return (sign?.style && ROLE_OF_SIGN[sign.style]) || 'house';
}

/**
 * Whose wall a thing hangs on: id of the building whose footprint (grown by a hand's breadth) holds the point,
 * 0 = none. What hangs on a wall fades with the building (`building-fade.ts`), or it would float in the air.
 */
export function wallOwner(sectors: readonly TownSector[]): (x: number, z: number) => number {
  const footprints = sectors.flatMap((sector) => sector.kit).map(footprintOf);
  return (x, z) =>
    footprints.findIndex((f) => HOUSES.has(f.prop.model) && contains(f, x, z, 0.6)) + 1;
}

/** The main square around its fountain (half extents, m) and how far off it a front may stand. */
const SQUARE_HALF_M = { x: 23, z: 18 } as const;
const SQUARE_REACH_M = 8.5;
/** Houses this close to the quay light their lamps early (m). */
const QUAY_REACH_M = 26;

/** Whether side `side` of a building looks at the square of `fountain` with nothing in between. */
export function facesSquare(
  prop: MapProp,
  side: Side,
  fountain: Pick<MapProp, 'x' | 'z'>,
): boolean {
  const { width, depth } = propSize(prop);
  const yaw = prop.rot + (side * Math.PI) / 2;
  const [dx, dz] = [Math.sin(yaw), Math.cos(yaw)];
  const out = (side % 2 === 0 ? depth : width) / 2;
  // From the middle of the wall outwards: outside the square now, inside after a few steps.
  const inside = (reach: number): boolean =>
    Math.abs(prop.x + dx * (out + reach) - fountain.x) < SQUARE_HALF_M.x &&
    Math.abs(prop.z + dz * (out + reach) - fountain.z) < SQUARE_HALF_M.z;
  const ahead = (fountain.x - prop.x) * dx + (fountain.z - prop.z) * dz;
  return ahead > out && inside(SQUARE_REACH_M);
}

/** Plans of every kit prop of `sectors`, keyed by the prop. */
export function planTownBuildings(
  sectors: readonly TownSector[],
): ReadonlyMap<MapProp, TownBuildingPlan> {
  const kit = sectors.flatMap((sector) => sector.kit);
  const signs = sectors.flatMap((s) => s.small.filter((prop) => prop.model === 'shop_sign'));
  const footprints = kit.map(footprintOf);
  const solid = footprints.filter((f) => HOUSES.has(f.prop.model));
  const plans = new Map<MapProp, TownBuildingPlan>();
  const fountain = sectors.flatMap((s) => s.small).find((prop) => prop.model === 'fountain');
  const quays = kit.filter((prop) => prop.model === 'quay_wall' && prop.style !== 'timber');
  const joints = wallJoints(kit.filter((prop) => prop.model === 'hedge'));
  footprints.forEach((f, i) => {
    const { prop } = f;
    const hash = (salt: number) => townHash(prop, salt);
    const house = HOUSES.has(prop.model);
    const near = house ? solid.filter((o) => o !== f && gap(f, o) < NEIGHBOUR_M) : [];
    const planned = near.flatMap((o) => plans.get(o.prop) ?? []);
    const covered = SIDES.map((side) => {
      const half = side % 2 === 0 ? f.hw : f.hd;
      const out = (side % 2 === 0 ? f.hd : f.hw) + CLEARANCE_M;
      const count = Math.max(1, Math.ceil((2 * half) / SAMPLE_M));
      const yaw = prop.rot + (side * Math.PI) / 2;
      const cos = Math.cos(yaw);
      const sin = Math.sin(yaw);
      return Array.from({ length: count }, (_, k) => {
        const u = -half + ((k + 0.5) / count) * 2 * half;
        const x = prop.x + u * cos + out * sin;
        const z = prop.z - u * sin + out * cos;
        return near.reduce((top, o) => (contains(o, x, z) ? Math.max(top, o.height) : top), 0);
      });
    });
    const wallEnds = joints.get(prop);
    const free = (side: Side) => (covered[side] as number[]).every((height) => height === 0);
    const square = SIDES.map(
      (side) => house && !!fountain && free(side) && facesSquare(prop, side, fountain),
    );
    plans.set(prop, {
      ...(wallEnds ? { wallEnds } : {}),
      prop,
      id: i + 1,
      width: 2 * f.hw,
      depth: 2 * f.hd,
      height: f.height,
      role: roleOf(f, signs),
      roof: roofOf(hash(11), hash(12), new Set(planned.map((p) => p.roof))),
      wall: pickFree(wallTints(prop), hash(13), new Set(planned.map((p) => p.wall))),
      beam: pick(BEAM_TINTS, hash(14)),
      paint: pickFree<number>(PAINT_TINTS, hash(15), new Set(planned.map((p) => p.paint))),
      hash,
      onSquare: (side) => square[side] === true,
      early:
        house &&
        quays.some(
          (q) => Math.hypot(q.x - prop.x, q.z - prop.z) < QUAY_REACH_M + propSize(q).width / 4,
        ),
      coveredTo: (side, u) => {
        const list = covered[side] as number[];
        const half = side % 2 === 0 ? f.hw : f.hd;
        const k = Math.floor(((u + half) / (2 * half)) * list.length);
        return list[Math.min(Math.max(k, 0), list.length - 1)] as number;
      },
    });
  });
  return plans;
}
