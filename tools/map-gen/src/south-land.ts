/**
 * M6.3 painter of the open land of the coast (docs/milestones/M6.3.md §4.3): meadows, copses, the
 * wooded feet of the mountains, sea, beach, river, fields, orchards, avenues, roads and the places
 * outside the walls (farm, mill, Zářečí, lighthouse). The town itself: ./south.ts, its small props:
 * ./south-dressing.ts. Everything here is pure painting on the zone canvas at z ≥ 1024, except the
 * pass road (corridor rule of §4.1).
 */
import type { PropModel } from '@ronnage/content-schema';
import {
  cropAt,
  groveCore,
  groveDensity,
  SCATTER_CLEARINGS,
  SCATTER_SEED,
  scatterCleared,
  type CropKind,
} from '@ronnage/shared';
import {
  BIOME_INDEX,
  COLS,
  distanceToRect,
  distanceToSegment,
  expand,
  GROUND_INDEX,
  inRect,
  nearestOnPolyline,
  pointAt,
  polylineBounds,
} from './canvas';
import { rect, type Point } from './layout';
import { fbm, hashInts, hashString, valueNoise } from './random';
import {
  AVENUES,
  FIELDS,
  ORCHARDS,
  SILVER_FALLS,
  SOUTH_ROADS,
  SOUTH_Z0,
  ZONE_DEPTH_M,
  SCARP_WIDTH_M,
  ZONE_WIDTH_M,
  type SouthField,
} from './south-layout';
import { PASS_FLOOR_M } from './south-heights';
import { southSeed } from './south-shape';
import { corridorDistance, disc, round2, type SouthCtx } from './south-canvas';
import { RIVER_BRIDGE, SUBURB, TOWN_HOUSES, insideWalls } from './south-town';
import { ROAD_HALF_WIDTH_M } from './world-layout';

const G = GROUND_INDEX;
/** Verge beside a road (`sand`, no scatter). */
export const VERGE_M = 1.5;

/** Distance (m) to the nearest road of the coast. */
export function roadDistance(x: number, z: number): number {
  let best = Infinity;
  for (const road of SOUTH_ROADS) {
    best = Math.min(best, nearestOnPolyline(road.points, x, z).distance);
  }
  return best;
}

// --- natural ground, sea, river -----------------------------------------------------------------------

/** Biomes (8 m blocks): the old ones reach a few metres over the edge, under the rock of the rim. */
export function paintBiomes(ctx: SouthCtx): void {
  const { canvas, seed } = ctx;
  const block = 16;
  const lastNorth = (SOUTH_Z0 * 2 - 1) * COLS;
  for (let bz = SOUTH_Z0 / 8; bz < ZONE_DEPTH_M / 8; bz++) {
    for (let bx = 0; bx < COLS / block; bx++) {
      const reach = 4 + 14 * valueNoise(southSeed(seed, 20), bx * 8, 0, 40);
      const old = bz * 8 + 4 - SOUTH_Z0 < reach;
      const biome = old
        ? (canvas.biome[lastNorth + bx * block] as number)
        : BIOME_INDEX.harbor_vale;
      for (let r = bz * block; r < (bz + 1) * block; r++) {
        canvas.biome.fill(biome, r * COLS + bx * block, r * COLS + (bx + 1) * block);
      }
    }
  }
}

/** Meadows with copses, wooded mountain feet, rock of the closed slices and the rim, sea, beach. */
export function paintNaturalGround(ctx: SouthCtx): void {
  const { canvas, seed, shape } = ctx;
  const n = (k: number) => southSeed(seed, k);
  const coast = Array.from({ length: COLS }, (_, c) => shape.coast((c + 0.5) / 2));
  const foot = Array.from({ length: COLS }, (_, c) => shape.ridgeFoot((c + 0.5) / 2));
  let rowZ = Number.NaN;
  let west = 0;
  let east = 0;
  canvas.forRect(rect(0, SOUTH_Z0, ZONE_WIDTH_M, ZONE_DEPTH_M), (index, x, z) => {
    const col = index % COLS;
    if (z !== rowZ) {
      rowZ = z;
      west = shape.west(z);
      east = shape.east(z);
    }
    const shoreZ = coast[col] as number;
    if (z > shoreZ) {
      canvas.ground[index] = G.water;
      canvas.blocked[index] = 1;
      return;
    }
    // How deep the cell lies in the open land (< 0 = in the mountains).
    const side = Math.min(x - west, east - x);
    const rim = z - (foot[col] as number);
    if (side < -70) {
      canvas.ground[index] = G.rock;
      canvas.blocked[index] = 1;
      return;
    }
    const inland = Math.min(side, rim);
    const edge = 16 * fbm(n(21), x, z, 26);
    if (inland < 0) {
      // Forest climbs the feet of the mountains and frays out into bare rock.
      // The southern face of the rim keeps woods on its lower third and grass on its ledges: its steep
      // cells turn to rock in the slope rule.
      const wooded = inland > -4 - 1.6 * edge || (rim < 0 && rim > -26 - 0.6 * edge && side > -12);
      // The scarp at the edge of the open land is bare: blocked ground has to look blocked.
      canvas.ground[index] =
        inland > -SCARP_WIDTH_M
          ? G.rock
          : wooded
            ? G.forest
            : rim < 0 && side > -30
              ? G.grass
              : G.rock;
      canvas.blocked[index] = 1;
      return;
    }
    canvas.blocked[index] = 0;
    let ground: number = G.grass;
    if (inland < edge - 5 && shoreZ - z > 12) ground = G.forest;
    else if (isCopse(x, z, 0.3 * (valueNoise(n(22), x, z, 9) - 0.5))) ground = G.forest;
    // One beach from the tower at the river mouth to the rock of the lighthouse.
    const beach = 6 + 9 * valueNoise(n(23), x, z, 19) + (x > 616 && x < 700 ? 2.5 : 0);
    // The shore distance along z is close enough: the coast runs mostly east–west.
    if (shoreZ - z < beach) ground = G.sand;
    canvas.ground[index] = ground;
  });
}

/** Forest floor under the groves of the shared scatter; it thins out towards the clearings. */
function isCopse(x: number, z: number, ragged: number): boolean {
  const core = groveCore(groveDensity(SCATTER_SEED, x, z)) + ragged;
  if (core < 0.4) return false;
  let clearing = Infinity;
  for (const area of SCATTER_CLEARINGS) clearing = Math.min(clearing, distanceToRect(area, x, z));
  return core > 0.4 + 0.8 * (1 - clearing / 14) && !scatterCleared(x, z);
}

export function paintRiver(ctx: SouthCtx): void {
  const { canvas, seed, shape } = ctx;
  canvas.forRect(rect(560, SOUTH_Z0 + 30, 720, 1450), (index, x, z) => {
    if (canvas.ground[index] === G.water) return;
    const { distance, half, t } = shape.river(x, z);
    const pool = Math.hypot(x - SILVER_FALLS.x, z - SILVER_FALLS.z - 6);
    // The face of the fall starts at its foot: water cells on it would climb the cliff.
    const water =
      distance <= half && z > SILVER_FALLS.z + 0.6
        ? true
        : pool <= SILVER_FALLS.poolRadius && z > SILVER_FALLS.z + 0.6;
    if (water) {
      canvas.ground[index] = G.water;
      canvas.blocked[index] = 1;
      return;
    }
    // Gravel at the pool and the mouth.
    const bank = distance - half;
    if (canvas.blocked[index]) return;
    if (pool < SILVER_FALLS.poolRadius + 2 || (t > 0.9 && bank < 4)) canvas.ground[index] = G.sand;
    // Ferns in the spray around the pool (no trees there: a clearing of the scatter).
    else if (pool < SILVER_FALLS.poolRadius + 7 + 7 * valueNoise(southSeed(seed, 29), x, z, 6))
      canvas.ground[index] = G.forest;
    // Everywhere else a ragged band of gravel and mud between the water and the meadow.
    else if (bank < 0.9 + 1.7 * valueNoise(southSeed(seed, 24), x, z, 7)) {
      canvas.ground[index] = valueNoise(southSeed(seed, 25), x, z, 13) > 0.46 ? G.sand : G.mud;
    }
  });
}

// --- fields, orchards, avenues ------------------------------------------------------------------------

/** Signed distance to a convex polygon with clockwise corners (z down): > 0 inside. */
export function polygonInset(points: readonly Point[], x: number, z: number): number {
  let inset = Infinity;
  for (let k = 0; k < points.length; k++) {
    const a = points[k] as Point;
    const b = points[(k + 1) % points.length] as Point;
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    inset = Math.min(inset, ((b.x - a.x) * (z - a.z) - (b.z - a.z) * (x - a.x)) / length);
  }
  return inset;
}

export function paintFields(ctx: SouthCtx): void {
  const { canvas, seed } = ctx;
  for (const field of FIELDS) {
    canvas.forRect(polylineBounds(field.points, 1), (index, x, z) => {
      const ragged = 1.6 * (valueNoise(southSeed(seed, 26), x, z, 5) - 0.5);
      if (polygonInset(field.points, x, z) + ragged < 0) return;
      if (canvas.blocked[index] || canvas.ground[index] === G.sand) return;
      canvas.ground[index] = G.field;
    });
  }
}

/** A tree of the map (trunk 1 × 1 m) where nothing stands in its way. */
export function plantTree(
  ctx: SouthCtx,
  model: Extract<PropModel, 'tree_oak' | 'tree_birch' | 'tree_pine' | 'bush'>,
  x: number,
  z: number,
  scale: number,
): boolean {
  const { canvas, props } = ctx;
  if (!ctx.isFree(x, z, model === 'bush' ? 0.8 : 1.2)) return false;
  const rotationDeg = hashInts(ctx.seed, 930, Math.round(x * 4), Math.round(z * 4)) % 360;
  if (model !== 'bush') {
    canvas.paint(rect(x - 0.5, z - 0.5, x + 0.5, z + 0.5), null, 1);
  }
  props.push({ model, x: round2(x), z: round2(z), rotationDeg, scale: round2(scale) });
  return true;
}

/** 0–1 from a tag and two numbers (stable: never an index into a list that may change). */
export const roll = (seed: number, tag: string, a: number, b = 0): number =>
  hashInts(seed, 931, hashString(tag), a, b) / 4_294_967_296;

export function plantFields(ctx: SouthCtx): void {
  const { seed } = ctx;
  for (const field of FIELDS) {
    for (const edge of field.fences) fenceField(ctx, field, edge);
    for (const edge of field.hedgerows) plantHedgerow(ctx, field, edge);
    placeStacks(ctx, field);
  }
  for (const orchard of ORCHARDS) {
    for (let r = 0; r < orchard.rows; r++) {
      for (let c = 0; c < orchard.columns; c++) {
        const jitter = (k: number) => 1.4 * (roll(seed, orchard.id, r * 100 + c, k) - 0.5);
        const x = orchard.origin.x + orchard.along.x * c + orchard.across.x * r + jitter(0);
        const z = orchard.origin.z + orchard.along.z * c + orchard.across.z * r + jitter(1);
        if (roll(seed, orchard.id, r * 100 + c, 2) < 0.08) continue; // a gap
        if (ctx.spots.some((spot) => Math.hypot(spot.x - x, spot.z - z) < 3)) continue;
        plantTree(ctx, 'tree_oak', x, z, 0.56 + 0.16 * roll(seed, orchard.id, r * 100 + c, 3));
      }
    }
  }
  for (const avenue of AVENUES) {
    const road = SOUTH_ROADS.find((entry) => entry.id === avenue.road);
    if (!road) continue;
    for (let s = avenue.from, k = 0; s <= avenue.to; s += 11.5, k++) {
      const a = pointAt(road.points, s - 0.5);
      const b = pointAt(road.points, s + 0.5);
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      const nx = -(b.z - a.z) / length;
      const nz = (b.x - a.x) / length;
      for (const sideOf of [-1, 1]) {
        const off = sideOf * (5.8 + 0.6 * roll(seed, avenue.road, k, sideOf));
        const x = (a.x + b.x) / 2 + nx * off;
        const z = (a.z + b.z) / 2 + nz * off;
        if (roadDistance(x, z) < 5) continue; // a fork
        plantTree(ctx, 'tree_oak', x, z, 1 + 0.25 * roll(seed, avenue.road, k, sideOf + 5));
      }
    }
  }
}

function plantHedgerow(ctx: SouthCtx, field: SouthField, edge: number): void {
  const a = field.points[edge] as Point;
  const b = field.points[(edge + 1) % field.points.length] as Point;
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  // Outward normal of a clockwise polygon.
  const nx = (b.z - a.z) / length;
  const nz = -(b.x - a.x) / length;
  for (let s = 2, k = 0; s < length - 1; k++) {
    const r = (salt: number) => roll(ctx.seed, `${field.id}:${edge}`, k, salt);
    const off = 2 + 1.2 * r(0);
    const x = a.x + ((b.x - a.x) * s) / length + nx * off;
    const z = a.z + ((b.z - a.z) * s) / length + nz * off;
    const kind = r(1) < 0.34 ? (r(2) < 0.6 ? 'tree_oak' : 'tree_birch') : 'bush';
    if (roadDistance(x, z) > 5) {
      plantTree(ctx, kind, x, z, kind === 'bush' ? 0.8 + 0.5 * r(3) : 0.75 + 0.4 * r(3));
    }
    s += kind === 'bush' ? 2.4 + 2 * r(4) : 4 + 2.5 * r(4);
  }
}

/** Hay stacks in groups on the stubble (then on ploughed land), never closer than 5 m, and a wagon. */
function placeStacks(ctx: SouthCtx, field: SouthField): void {
  const box = polylineBounds(field.points, 0);
  const placed: Point[] = [];
  const spotFor = (salt: number, kinds: readonly CropKind[], clear: number): Point | null => {
    const x = round2(box.x0 + (box.x1 - box.x0) * roll(ctx.seed, field.id, salt, 40));
    const z = round2(box.z0 + (box.z1 - box.z0) * roll(ctx.seed, field.id, salt, 41));
    const { kind, inset } = cropAt(x, z);
    if (!kinds.includes(kind) || inset < 1.6 || polygonInset(field.points, x, z) < 3) return null;
    if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < clear)) return null;
    return ctx.isFree(x, z, 1.8) ? { x, z } : null;
  };
  for (const kinds of [['stubble'], ['stubble', 'plough']] as const) {
    for (let salt = 0; salt < 160 && placed.length < field.stacks; salt++) {
      const at = spotFor(salt, kinds, 5);
      if (!at) continue;
      placed.push(at);
      const scale = round2(1.15 + 0.5 * roll(ctx.seed, field.id, salt, 42));
      disc(ctx.canvas, at.x, at.z, 1.1 * scale);
      ctx.props.push({
        model: 'hay_stack',
        ...at,
        rotationDeg: Math.round(360 * roll(ctx.seed, field.id, salt, 43)),
        scale,
      });
    }
  }
  if (!field.wagon) return;
  for (let salt = 200; salt < 320; salt++) {
    const at = spotFor(salt, ['stubble', 'plough'], 4);
    if (!at) continue;
    const rotationDeg = Math.round(360 * roll(ctx.seed, field.id, salt, 43));
    ctx.props.push({ model: 'wagon', ...at, rotationDeg, scale: 1.1 });
    return;
  }
}

/** A fence along an edge of a field with a gap in its middle, clear of trees and roads. */
function fenceField(ctx: SouthCtx, field: SouthField, edge: number): void {
  const a = field.points[edge] as Point;
  const b = field.points[(edge + 1) % field.points.length] as Point;
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  const at = (s: number): Point => ({
    x: a.x + ((b.x - a.x) * s) / length + (1.1 * (b.z - a.z)) / length,
    z: a.z + ((b.z - a.z) * s) / length - (1.1 * (b.x - a.x)) / length,
  });
  for (const [from, to] of [
    [1, length / 2 - 2.5],
    [length / 2 + 2.5, length - 1],
  ] as const) {
    const [p, q] = [at(from), at(to)];
    const steps = Math.ceil(to - from);
    let free = true;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const x = p.x + (q.x - p.x) * t;
      const z = p.z + (q.z - p.z) * t;
      if (!ctx.isFree(x, z, 0.5) || roadDistance(x, z) < 4.5) free = false;
    }
    if (free) fence(ctx, p, q);
  }
}

// --- roads --------------------------------------------------------------------------------------------

/** Road bands (dirt, gravel verge) of the coast and through the pass; the stone bridge. */
export function paintRoads(ctx: SouthCtx): void {
  const { canvas, seed } = ctx;
  const keep = new Set<number>([G.cobble, G.bridge, G.boardwalk]);
  for (const road of SOUTH_ROADS) {
    canvas.forRect(polylineBounds(road.points, 5), (index, x, z) => {
      const d = nearestOnPolyline(road.points, x, z).distance;
      // The verge frays a little; the road band keeps its width (rules of content-build).
      const verge = VERGE_M + (z >= SOUTH_Z0 ? valueNoise(southSeed(seed, 27), x, z, 4) - 0.3 : 0);
      if (d > ROAD_HALF_WIDTH_M + Math.max(verge, 1)) return;
      const ground = canvas.ground[index] as number;
      if (keep.has(ground) || ground === G.water) return;
      if (z < SOUTH_Z0 && ground === G.dirt) return;
      if (z >= SOUTH_Z0 && ctx.built[index]) return; // houses, towers
      canvas.ground[index] = d <= ROAD_HALF_WIDTH_M ? G.dirt : G.sand;
      canvas.blocked[index] = 0;
    });
  }
  // The rim inside the cutting of the pass opens (the slope rule closes its steep sides again).
  canvas.forRect(rect(440, 960, 560, SOUTH_Z0 + 60), (index, x, z) => {
    const d = corridorDistance(x, z);
    if (d > PASS_FLOOR_M) return;
    canvas.blocked[index] = 0;
    if (canvas.ground[index] === G.rock) canvas.ground[index] = d < 4.4 ? G.sand : G.rock;
  });
}

export function placeBridge(ctx: SouthCtx): void {
  // The paving of the bridge runs on for some metres and breaks up into the dirt road.
  for (const [end, dir] of [
    [RIVER_BRIDGE.x0, -1],
    [RIVER_BRIDGE.x1, 1],
  ] as const) {
    const area = rect(end - 9, RIVER_BRIDGE.z0 - 0.5, end + 9, RIVER_BRIDGE.z1 + 0.5);
    ctx.canvas.forRect(area, (index, x, z) => {
      const out = (x - end) * dir;
      if (out < 0 || ctx.canvas.ground[index] === G.water || ctx.built[index]) return;
      const fray = 5 + 5.4 * (valueNoise(southSeed(ctx.seed, 28), x, z, 1.7) - 0.4);
      if (out < 4.5 || out < fray) ctx.canvas.ground[index] = G.cobble;
    });
  }
  ctx.canvas.paint(RIVER_BRIDGE, 'bridge', 0);
  ctx.props.push({
    model: 'bridge',
    style: 'stone_base',
    x: (RIVER_BRIDGE.x0 + RIVER_BRIDGE.x1) / 2,
    z: (RIVER_BRIDGE.z0 + RIVER_BRIDGE.z1) / 2,
    width: RIVER_BRIDGE.x1 - RIVER_BRIDGE.x0,
    depth: RIVER_BRIDGE.z1 - RIVER_BRIDGE.z0,
    height: 1.4,
  });
}

// --- places outside the walls ---------------------------------------------------------------------------

/** A fence along a → b (≤ 12 m pieces, blocked line), like the fences of the north. */
export function fence(ctx: SouthCtx, a: Point, b: Point): void {
  const { canvas, props } = ctx;
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  canvas.forRect(polylineBounds([a, b], 1), (index, x, z) => {
    if (distanceToSegment(x, z, a, b) <= 0.3) canvas.blocked[index] = 1;
  });
  const count = Math.ceil(length / 12);
  for (let k = 0; k < count; k++) {
    const t = (k + 0.5) / count;
    props.push({
      model: 'fence',
      x: round2(a.x + (b.x - a.x) * t),
      z: round2(a.z + (b.z - a.z) * t),
      rotationDeg: round2((Math.atan2(b.z - a.z, b.x - a.x) * 180) / Math.PI),
      width: round2(length / count),
      depth: 0.3,
      height: 1.2,
    });
  }
}

/** The farm at the salt road, the yard of the windmill, gardens of Zářečí, the lighthouse rock. */
export function dressOutskirts(ctx: SouthCtx): void {
  const { canvas, props, seed } = ctx;
  const push = (
    model: PropModel,
    x: number,
    z: number,
    rotationDeg = 0,
    extra: Partial<(typeof props)[number]> = {},
  ) => {
    if (!ctx.isFree(x, z, 0.6)) return;
    if (model === 'hay_stack') disc(canvas, x, z, 1.1);
    props.push({ model, x, z, ...(rotationDeg ? { rotationDeg } : {}), ...extra });
  };
  // Farm: yard between the house, the barn and the fence; the track joins the salt road.
  fence(ctx, { x: 393, z: 1258 }, { x: 425, z: 1257 });
  fence(ctx, { x: 393, z: 1258 }, { x: 393, z: 1293 });
  fence(ctx, { x: 393, z: 1293 }, { x: 405, z: 1294 });
  fence(ctx, { x: 412, z: 1294 }, { x: 425, z: 1293 });
  push('hay_stack', 420, 1262.5, 20);
  push('hay_stack', 422.5, 1266, 80, { scale: 0.85 });
  push('hay_stack', 397, 1289, 45, { scale: 1.1 });
  push('wagon', 414.5, 1284, 25);
  push('clutter', 410.6, 1268.5, 0, { style: 'sacks' });
  push('clutter', 417, 1273.4, 180, { style: 'barrels' });
  for (const [x, z] of [
    [398.5, 1279],
    [398.5, 1282.5],
  ] as const) {
    gardenBed(ctx, x, z, 6, 1.8, 'cabbage');
  }
  plantTree(ctx, 'tree_oak', 419, 1288, 0.95);
  // Mill: the sacks wait beside the door, the miller's cart stands on the lane.
  push('clutter', 417.6, 1196.4, 90, { style: 'sacks' });
  push('clutter', 416.5, 1187, 90, { style: 'sacks' });
  push('wagon', 423, 1196.5, 70);
  push('hay_stack', 404.5, 1199.5, 10);
  push('hay_stack', 402.5, 1185.5, 130, { scale: 0.9 });
  push('bench', 418.5, 1183.5, 30);
  // Zářečí: a vegetable patch and a fruit tree behind every house, fences towards the meadows.
  for (const house of TOWN_HOUSES) {
    if (!inRect(expand(SUBURB, 2), house.area.x0, house.area.z0)) continue;
    const back = house.front === 's' ? -1 : 1;
    const edge = house.front === 's' ? house.area.z0 : house.area.z1;
    const cx = (house.area.x0 + house.area.x1) / 2;
    const r = (salt: number) => roll(seed, house.id, salt);
    gardenBed(ctx, cx - 1.6, edge + back * 3, 3.6, 1.6, r(1) < 0.6 ? 'cabbage' : 'flowers');
    plantTree(ctx, 'tree_oak', cx + 3, edge + back * 3.4, 0.55 + 0.15 * r(2));
    const doorSide = r(3) < 0.5 ? -1 : 1;
    push(
      'clutter',
      round2(cx + doorSide * 3),
      round2((house.front === 's' ? house.area.z1 : house.area.z0) - back * 0.8),
      house.front === 's' ? 0 : 180,
      { style: r(4) < 0.5 ? 'crates' : 'barrels' },
    );
  }
  fence(ctx, { x: 655, z: 1285.5 }, { x: 676, z: 1283.5 });
  fence(ctx, { x: 678, z: 1283.5 }, { x: 691, z: 1280.5 });
  fence(ctx, { x: 655, z: 1341 }, { x: 684, z: 1342.5 });
  push('bench', 681.5, 1306.8, 180);
  push('lamp_post', 654, 1303.2);
  push('lamp_post', 680, 1301.6);
  push('clothes_line', 687, 1324, 90, { width: 5, height: 2.15 });
  // Vraní oko: a lamp at the door, a bench over the bay, driftwood and boulders on the rock.
  push('lamp_post', 703.4, 1418);
  push('bench', 717.5, 1428, 270);
  push('clutter', 708.5, 1421.5, 200, { style: 'barrels' });
  for (const [x, z, scale] of [
    [698.5, 1431, 1.1],
    [722.5, 1434.5, 1.3],
    [724, 1424, 0.9],
  ] as const) {
    if (!ctx.isFree(x, z, 1)) continue;
    disc(canvas, x, z, 1.5 * scale);
    props.push({ model: 'rock_large', x, z, rotationDeg: Math.round(x * 7) % 360, scale });
  }
}

/** A blocked vegetable or flower bed (`width` along x) where the ground is free. */
export function gardenBed(
  ctx: SouthCtx,
  x: number,
  z: number,
  width: number,
  depth: number,
  style: 'cabbage' | 'flowers' | 'wheat',
): boolean {
  const area = rect(x - width / 2, z - depth / 2, x + width / 2, z + depth / 2);
  if (!ctx.isFreeRect(area, 0.6)) return false;
  // Dark garden earth in the town; outside it belongs to the fields around it.
  ctx.canvas.paint(area, insideWalls(x, z) ? 'dirt' : 'field', 1);
  ctx.props.push({ model: 'garden_bed', style, x: round2(x), z: round2(z), width, depth });
  return true;
}
