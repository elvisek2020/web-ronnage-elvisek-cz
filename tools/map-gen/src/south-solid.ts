/**
 * M6.3 stage 2, walkability audit (docs/milestones/M6.3.md §17.3): what looks solid is solid, what looks
 * open is open. The dressing of the town places its goods as visual props and later places look for free
 * cells, so this runs after ALL of it: no prop moves, only cells close (or open) under what the client
 * draws. The sizes were measured on the client's own geometry between knee and head height
 * (`apps/client/src/render/town/solid-collision.test.ts` compares both sides on the real map).
 *
 * Passable on purpose, like everywhere in the zone: bushes and reeds, thin poles (`lamp_post`, `signpost`,
 * posts of washing lines), things lower than a knee (nets, ropes, pigeons) and the cats.
 */
import { COLS, GROUND_INDEX } from './canvas';
import { rect } from './layout';
import type { SouthCtx } from './south-canvas';
import { doorOf } from './south-dressing';
import {
  buildingSize,
  FRONT_DIR,
  RIVER_BRIDGE,
  TOWN_GATES,
  TOWN_HOUSES,
  TOWN_SPECIAL,
  type TownBuilding,
} from './south-town';
import { floodFrom, type PropSpec } from './world';

/** Rect in the frame of the prop (+z = front, metres at scale 1). */
export type Footprint = readonly [x0: number, z0: number, x1: number, z1: number];

/** What a prop covers between knee and head height, by `model` or `model:style`. */
export const SOLID_FOOTPRINTS: Readonly<Record<string, Footprint>> = {
  'clutter:barrels': [-0.72, -0.45, 0.72, 0.6],
  'clutter:crates': [-0.8, -0.5, 0.8, 0.4],
  'clutter:sacks': [-0.72, -0.42, 0.72, 0.3],
  'clutter:cargo': [-1.3, -0.75, 1.3, 0.75],
  'clutter:firewood': [-1.2, -0.35, 1.2, 0.5],
  'clutter:trough': [-0.8, -0.45, 0.8, 0.35],
  'clutter:fish': [-0.8, -0.5, 0.8, 0.5],
  'clutter:buoys': [-0.7, -0.4, 0.7, 0.8],
  'clutter:ship_timber': [-1.45, -1.2, 1.45, 0.55],
  'clutter:barrel_stack': [-2.2, -0.8, 2.2, 0.8],
  'clutter:timber_stack': [-2.1, -1, 2.1, 1],
  bench: [-0.9, -0.34, 0.9, 0.25],
  net_rack: [-1.75, 0, 1.75, 0.5],
  wagon: [-0.92, -1.7, 0.92, 1.5],
  'wagon:handcart': [-0.68, -0.78, 0.68, 1.2],
  'wagon:flowers': [-0.68, -0.78, 0.68, 1.2],
  crane: [-1.5, -2.45, 1.2, 0.5],
};
/** Round things: radius at scale 1 (m). */
export const SOLID_RADII: Readonly<Record<string, number>> = {
  hay_stack: 1.4,
  bollard: 0.3,
  // 2 × 2 cells: the post with its wreaths, on a foot below the knee (./totems).
  fame_totem: 0.5,
};

const keyOf = ({ model, style }: Pick<PropSpec, 'model' | 'style'>) =>
  style ? `${model}:${style}` : model;
export const solidFootprint = (prop: Pick<PropSpec, 'model' | 'style'>): Footprint | undefined =>
  SOLID_FOOTPRINTS[keyOf(prop)];

/** Free space around the people and quest objects that goods may not take (m). */
const PEOPLE_CLEAR_M = 1.6;
/** Free square around the point before a door (half its edge, m). */
const DOOR_CLEAR_M = 0.8;
/** Largest pocket (cells) that may close behind goods. */
const MAX_POCKET_CELLS = 6;

/** Cells of a prop's footprint. */
export function solidCells({ canvas }: Pick<SouthCtx, 'canvas'>, prop: PropSpec): number[] {
  const cells: number[] = [];
  const scale = prop.scale ?? 1;
  const radius = SOLID_RADII[keyOf(prop)];
  if (radius !== undefined) {
    canvas.forCircle(prop.x, prop.z, Math.max(radius * scale, 0.36), (index) => cells.push(index));
    return cells;
  }
  const size = solidFootprint(prop);
  if (!size) return cells;
  const [x0, z0, x1, z1] = size;
  const turn = (-(prop.rotationDeg ?? 0) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const reach = scale * Math.hypot(Math.max(-x0, x1), Math.max(-z0, z1));
  canvas.forRect(
    rect(prop.x - reach, prop.z - reach, prop.x + reach, prop.z + reach),
    (index, x, z) => {
      const [dx, dz] = [x - prop.x, z - prop.z];
      const u = (dx * cos - dz * sin) / scale;
      const v = (dx * sin + dz * cos) / scale;
      if (u >= x0 && u <= x1 && v >= z0 && v <= z1) cells.push(index);
    },
  );
  return cells;
}

/** Blocks what the client draws as solid; goods that would lock a yard stay passable. */
export function blockSolids(ctx: SouthCtx, spawn: { x: number; z: number }): void {
  const { canvas, spots, props } = ctx;
  const doors = [...TOWN_SPECIAL, ...TOWN_HOUSES].map(doorOf);
  const closed: { cells: number[] }[] = [];
  for (const prop of props) {
    const cells = solidCells(ctx, prop).filter((index) => {
      // A deck is a walkable crossing by the rules of the map, and the piers are narrow.
      if (canvas.blocked[index] || canvas.ground[index] === GROUND_INDEX.boardwalk) return false;
      const x = ((index % COLS) + 0.5) / 2;
      const z = (Math.floor(index / COLS) + 0.5) / 2;
      return (
        !spots.some((spot) => Math.hypot(spot.x - x, spot.z - z) < PEOPLE_CLEAR_M) &&
        !doors.some(
          (door) => Math.abs(door.x - x) < DOOR_CLEAR_M && Math.abs(door.z - z) < DOOR_CLEAR_M,
        )
      );
    });
    for (const index of cells) canvas.blocked[index] = 1;
    if (cells.length > 0) closed.push({ cells });
  }
  // A pile may not shut a gate or a yard: the piles around a new pocket open again.
  for (let pass = 0; pass < 8; pass++) {
    const pockets = pocketCells(ctx, spawn);
    if (pockets.size === 0) return;
    let opened = false;
    for (const entry of closed) {
      const touches = entry.cells.some((index) =>
        [1, -1, COLS, -COLS].some((step) => pockets.has(index + step)),
      );
      if (!touches) continue;
      for (const index of entry.cells) canvas.blocked[index] = 0;
      entry.cells = [];
      opened = true;
    }
    if (!opened) return;
  }
}

/** Open cells of the coast in pockets of more than `MAX_POCKET_CELLS` nobody reaches. */
function pocketCells({ canvas, north }: SouthCtx, spawn: { x: number; z: number }): Set<number> {
  const reached = floodFrom(canvas, canvas.indexAt(spawn.x, spawn.z));
  const seen = new Uint8Array(canvas.blocked.length);
  const found = new Set<number>();
  for (let start = north.blocked.length; start < canvas.blocked.length; start++) {
    if (canvas.blocked[start] || reached[start] || seen[start]) continue;
    const pocket = [start];
    seen[start] = 1;
    for (let k = 0; k < pocket.length; k++) {
      for (const step of [1, -1, COLS, -COLS]) {
        const next = (pocket[k] as number) + step;
        if (canvas.blocked[next] !== 0 || seen[next]) continue;
        seen[next] = 1;
        pocket.push(next);
      }
    }
    if (pocket.length > MAX_POCKET_CELLS) for (const index of pocket) found.add(index);
  }
  return found;
}

/** The piers of a gateway take this much of its opening on each side (m); 6 m stay free. */
const GATE_PIER_M = 1.5;
/** Parapets of the stone bridge: on its edge, half a metre to both sides, and this far over the banks (m). */
const PARAPET_M = { half: 0.5, past: 1 } as const;

/**
 * Parts of buildings that are open to walk into (local frame, +z = front): the porch of the smithy with
 * its forge, anvil, trough and posts, and the loggia of the town hall behind its arches; and the corners
 * beside the apse of the temple, where only grass lies.
 */
export function openPorches(ctx: SouthCtx): void {
  const { canvas } = ctx;
  const each = (id: string, fn: (u: number, v: number, index: number) => void): void => {
    const building = TOWN_SPECIAL.find((entry) => entry.id === id) as TownBuilding;
    const { area, front } = building;
    const [dx, dz] = FRONT_DIR[front];
    canvas.forRect(area, (index, x, z) => {
      const ex = x - (area.x0 + area.x1) / 2;
      const ez = z - (area.z0 + area.z1) / 2;
      fn(ex * dz - ez * dx, ex * dx + ez * dz, index);
    });
  };
  const within = (value: number, a: number, b: number) => value > a && value < b;
  {
    const half = buildingSize(TOWN_SPECIAL.find(({ id }) => id === 'smithy')!).width / 2;
    const forge = -0.42 * half;
    each('smithy', (u, v, index) => {
      if (v < 1.7) return; // the house behind the porch and its plinth
      const solid =
        (within(u, forge - 1.45, forge + 1.45) && v < 2.85) || // the forge
        (within(u, forge + 2.1, forge + 3.1) && within(v, 2.8, 3.6)) || // the anvil
        (within(u, half - 2.5, half - 0.8) && v < 2.4) || // the trough
        (v > 4.5 && // the posts
          [0.25 - half, forge + 2.05, half * 0.52, half - 0.25].some(
            (post) => Math.abs(u - post) < 0.36,
          ));
      if (!solid) canvas.blocked[index] = 0;
    });
  }
  each('town_hall', (u, v, index) => {
    // Behind the arches: x from the clock tower to the corner; the pillars stand in the front wall.
    if (!within(u, -2.7, 7.1) || v < 3.95) return;
    const arch = (((u + 2.85) / 2.525) % 1) - 0.5;
    if (v < 5.25 || Math.abs(arch) < 0.36) canvas.blocked[index] = 0;
  });
  each('temple', (u, v, index) => {
    if (v < -5.7 && Math.hypot(u, v + 5.4) > 3.9) {
      canvas.blocked[index] = 0;
      canvas.ground[index] = GROUND_INDEX.grass;
    }
  });
}

/** Middle of the stone bridge, where its parapets lean over the paving (m along x). */
const BRIDGE_CROWN: readonly [number, number] = [632, 645.5];
/** The keeper's house at the foot of the lighthouse. */
const KEEPERS_HOUSE = { x: 708.6, z: 1435, radius: 2.9 } as const;

/**
 * Masonry that stands out of the plan of ./south-town: the parapets of the stone bridge (they run on over
 * the banks), the piers inside the gateways, the buttresses of the town hall, the house at the lighthouse.
 */
export function blockMasonry({ canvas }: SouthCtx): void {
  const { x0, x1, z0, z1 } = RIVER_BRIDGE;
  const { half, past } = PARAPET_M;
  canvas.paint(rect(x0 - past, z0 - half, x1 + past, z0 + half), null, 1);
  canvas.paint(rect(x0 - past, z1 - half, x1 + past, z1 + half), null, 1);
  const [c0, c1] = BRIDGE_CROWN;
  canvas.paint(rect(c0, z0 + half, c1, z0 + 2 * half), null, 1);
  canvas.paint(rect(c0, z1 - 2 * half, c1, z1 - half), null, 1);
  for (const { at, opening, out } of TOWN_GATES) {
    const alongX = out === 'n' || out === 's';
    for (const side of [-1, 1]) {
      const [a, b] = [side * (opening / 2 - GATE_PIER_M), side * (opening / 2)].sort(
        (p, q) => p - q,
      );
      canvas.paint(
        alongX
          ? rect(at.x + a!, at.z - 1.75, at.x + b!, at.z + 1.75)
          : rect(at.x - 1.75, at.z + a!, at.x + 1.75, at.z + b!),
        null,
        1,
      );
    }
  }
  const { area } = TOWN_SPECIAL.find(({ id }) => id === 'town_hall') as TownBuilding;
  canvas.paint(rect(area.x0 - 0.5, area.z0 - 0.5, area.x1 + 0.5, area.z1 - 1), null, 1);
  canvas.forCircle(KEEPERS_HOUSE.x, KEEPERS_HOUSE.z, KEEPERS_HOUSE.radius, (index) => {
    canvas.blocked[index] = 1;
  });
}
