/**
 * M6.2 "Větší svět": painter of the nine new regions around the old valley window
 * (docs/milestones/M6.2.md §3, bible docs/world/greenhollow-world.md). Works on the shared
 * canvas after the old valley pipeline has drawn the window; never touches window cells except
 * through `applyValleyExceptions` (the three allowed exceptions of M6.2 §3.1).
 *
 * Order (scatter MUST run after all ground painting, M6.2 §3.7):
 * biomes → natural ground → thickets → water → mountains/rim/mesa/crater → ember cracks →
 * trails → settlements → roads (bridges, fords, boardwalks) → landmarks and waystones →
 * slope rule → shared scatter (trunks blocked) → unreachable pockets blocked → checks.
 */
import {
  MAP_CELL_SIZE_M,
  type Biome,
  type GroundType,
  type PropModel,
} from '@ronnage/content-schema';
import { SCATTER_CELL_M, SCATTER_SEED, scatterCell, type ScatterInstance } from '@ronnage/shared';
import type { Canvas } from './canvas';
import {
  BIOME_INDEX,
  clamp01,
  COLS,
  distanceToRect,
  distanceToSegment,
  expand,
  GROUND_INDEX,
  inRect,
  inValley,
  nearestOnPolyline,
  pointAt,
  polylineBounds,
  polylineLength,
  ROWS,
  smoothstep,
} from './canvas';
import {
  barrowMounds,
  HEIGHT_SAMPLES,
  HEIGHT_SPACING_M,
  lakeDistance,
  MARSH_POOL_RIM,
  MARSH_POOL_WATER,
  marshPoolNoise,
  massifAdd,
  quadSlope,
  rimDepth,
  ridgeAdd,
  type HeightResult,
} from './heights';
import { rect, signRotationDeg, type Point, type Rect } from './layout';
import { fbm, hashInts, valueNoise } from './random';
import {
  BIOME_PRIORITY,
  BLACK_WATCH,
  CAULDRON,
  CHAPEL_ISLAND,
  CHAPEL_POOL,
  COBBLE_NEAR_TOWN_M,
  LAKE,
  REGIONS,
  RESPAWN_POINTS,
  RIBBON_POOL,
  RIDGES,
  ROAD_HALF_WIDTH_M,
  ROADS,
  SETTLEMENTS,
  SNOW_LINE_M,
  STAG_ISLE,
  TRAILS,
  WAYSTONE_BLOCK_RADIUS_M,
  WAYSTONE_RING_M,
  WAYSTONES,
  WORLD_MOB_AREAS,
  WORLD_SIGNPOSTS,
  WORLD_SIZE_M,
  type Road,
} from './world-layout';

/** A prop to write into the Tiled `props` layer (see ./index.ts `buildTiledMap`). */
export interface PropSpec {
  model: PropModel;
  x: number;
  z: number;
  /** Clockwise degrees as seen in Tiled. */
  rotationDeg?: number;
  scale?: number;
  width?: number;
  depth?: number;
  height?: number;
  /** Write as an axis-aligned rectangle (footprint) instead of a point. */
  rect?: boolean;
  /** `signpost` only: i18n key of the board text (string property `label_key`, M4.2). */
  labelKey?: string;
}

const round2 = (value: number) => Math.round(value * 100) / 100;
const round1 = (value: number) => Math.round(value * 10) / 10;

/** Tiled rotation (clockwise degrees) of a prop whose local +x axis follows (dx, dz). */
const alongDeg = (dx: number, dz: number) => round2((Math.atan2(dz, dx) * 180) / Math.PI);
/** Tiled rotation of a prop whose local +z axis (its "front") follows (dx, dz). */
const facingDeg = (dx: number, dz: number) => round2((-Math.atan2(dx, dz) * 180) / Math.PI);

// --- distance raster (1 m) --------------------------------------------------------------------------

/** Minimum distance (m) to registered features on a 1 m raster, capped at `max`. */
class DistanceField {
  readonly size = WORLD_SIZE_M;
  readonly d: Float32Array;

  constructor(readonly max: number) {
    this.d = new Float32Array(this.size * this.size).fill(max);
  }

  addPolyline(points: readonly Point[], extra = 0): void {
    for (let k = 0; k + 1 < points.length; k++) {
      const a = points[k] as Point;
      const b = points[k + 1] as Point;
      const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - this.max));
      const x1 = Math.min(this.size - 1, Math.ceil(Math.max(a.x, b.x) + this.max));
      const z0 = Math.max(0, Math.floor(Math.min(a.z, b.z) - this.max));
      const z1 = Math.min(this.size - 1, Math.ceil(Math.max(a.z, b.z) + this.max));
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          const dist = Math.max(0, distanceToSegment(x + 0.5, z + 0.5, a, b) - extra);
          const index = z * this.size + x;
          if (dist < (this.d[index] as number)) this.d[index] = dist;
        }
      }
    }
  }

  addRect(area: Rect, extra = 0): void {
    const x0 = Math.max(0, Math.floor(area.x0 - this.max));
    const x1 = Math.min(this.size - 1, Math.ceil(area.x1 + this.max));
    const z0 = Math.max(0, Math.floor(area.z0 - this.max));
    const z1 = Math.min(this.size - 1, Math.ceil(area.z1 + this.max));
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const dist = Math.max(0, distanceToRect(area, x + 0.5, z + 0.5) - extra);
        const index = z * this.size + x;
        if (dist < (this.d[index] as number)) this.d[index] = dist;
      }
    }
  }

  addCircle(cx: number, cz: number, radius: number): void {
    this.addRect(rect(cx, cz, cx, cz), radius);
  }

  at(x: number, z: number): number {
    const c = Math.min(this.size - 1, Math.max(0, Math.floor(x)));
    const r = Math.min(this.size - 1, Math.max(0, Math.floor(z)));
    return this.d[r * this.size + c] as number;
  }
}

// --- biomes -----------------------------------------------------------------------------------------

/** Region of a point by the rects of M6.2 §3.8 (priority order where rects overlap). */
export function biomeAtPoint(x: number, z: number, allowValley = true): Biome {
  for (const id of BIOME_PRIORITY) {
    if (id === 'valley' && !allowValley) continue;
    const region = REGIONS.find((entry) => entry.id === id);
    if (region && inRect(region.rect, x, z)) return id;
  }
  // Ridge bands and gaps: the nearest new region (never the valley).
  let best: Biome = 'glades';
  let bestDistance = Infinity;
  for (const id of BIOME_PRIORITY) {
    if (id === 'valley') continue;
    const region = REGIONS.find((entry) => entry.id === id);
    if (!region) continue;
    const d = distanceToRect(region.rect, x, z);
    if (d < bestDistance) {
      bestDistance = d;
      best = id;
    }
  }
  return best;
}

/**
 * Amplitude (m) of the domain warp that turns the region rects into organic borders. M6.2 round
 * 3: two octaves (±`BIOME_WARP_M` at a 180 m scale plus ±`BIOME_WARP_FINE_M` at 50 m; was one
 * ±26 m octave at 72 m), so ~250 m regions no longer read as a quilt of rectangles.
 */
export const BIOME_WARP_M = 45;
export const BIOME_WARP_FINE_M = 12;

/**
 * Biome of a point with organic borders: the region rects are looked up at a smoothly warped
 * position, so neighbouring regions interlock over ~50 m instead of meeting on straight lines.
 * The valley window stays exactly `valley` and the valley never leaks out of it.
 */
export function warpedBiomeAt(x: number, z: number, seed: number): Biome {
  if (inValley(x, z)) return 'valley';
  const wx =
    x +
    2 * BIOME_WARP_M * (fbm(hashInts(seed, 530), x, z, 180) - 0.5) +
    2 * BIOME_WARP_FINE_M * (fbm(hashInts(seed, 532), x, z, 50) - 0.5);
  const wz =
    z +
    2 * BIOME_WARP_M * (fbm(hashInts(seed, 531), x, z, 180) - 0.5) +
    2 * BIOME_WARP_FINE_M * (fbm(hashInts(seed, 533), x, z, 50) - 0.5);
  return biomeAtPoint(wx, wz, false);
}

function assignBiomes(canvas: Canvas, seed: number): void {
  const block = 16; // tiles per 8 m
  for (let bz = 0; bz < ROWS / block; bz++) {
    for (let bx = 0; bx < COLS / block; bx++) {
      const biome = BIOME_INDEX[warpedBiomeAt(bx * 8 + 0.25, bz * 8 + 0.25, seed)];
      for (let r = bz * block; r < (bz + 1) * block; r++) {
        canvas.biome.fill(biome, r * COLS + bx * block, r * COLS + (bx + 1) * block);
      }
    }
  }
}

// --- generator ---------------------------------------------------------------------------------------

export interface WorldPaintResult {
  props: PropSpec[];
  scatter: ScatterInstance[];
  /** Cells blocked because they were unreachable from the spawn (pockets). */
  pocketCells: number;
  /** Broken MUSTs (empty = fine); `generateGreenhollow` throws on any unless lenient. */
  problems: string[];
}

interface Ctx {
  canvas: Canvas;
  seed: number;
  heights: HeightResult;
  props: PropSpec[];
  /** Distance to roads and trails (centre lines). */
  roads: DistanceField;
  /** Distance to places that must stay open (towns, waystones, landmarks, mob areas, trails). */
  keep: DistanceField;
}

const G = GROUND_INDEX;
const biomeName = (index: number): Biome => BIOME_ORDER[index] as Biome;
const BIOME_ORDER = Object.keys(BIOME_INDEX).sort(
  (a, b) => BIOME_INDEX[a as Biome] - BIOME_INDEX[b as Biome],
);

/** Paints everything outside the valley window. Mutates the canvas; returns the new props. */
export function paintWorld(canvas: Canvas, seed: number, heights: HeightResult): WorldPaintResult {
  const roads = new DistanceField(48);
  for (const road of ROADS) roads.addPolyline(road.points);
  for (const trail of TRAILS) roads.addPolyline(trail.points);
  const keep = new DistanceField(40);
  for (const town of SETTLEMENTS) keep.addRect(town.rect);
  for (const stone of WAYSTONES) keep.addCircle(stone.x, stone.z, 0);
  for (const { area } of WORLD_MOB_AREAS) keep.addRect(area);
  for (const trail of TRAILS) keep.addPolyline(trail.points);
  for (const point of LANDMARK_POINTS) keep.addCircle(point.x, point.z, 0);

  const ctx: Ctx = { canvas, seed, heights, props: [], roads, keep };
  assignBiomes(canvas, seed);
  paintNaturalGround(ctx);
  paintWater(ctx);
  paintMountains(ctx);
  paintEmberCracks(ctx);
  paintTrails(ctx);
  paintSettlements(ctx);
  paintRoads(ctx);
  placeLandmarks(ctx);
  placeWaystones(ctx);
  placeSignposts(ctx);
  applySlopeRule(ctx);
  const scatter = applyScatter(ctx);
  const pocketCells = blockPockets(ctx);
  const problems = verifyWorld(ctx);
  return { props: ctx.props, scatter, pocketCells, problems };
}

/** Centres of landmark places that keep thickets, pools and cracks away. */
const LANDMARK_POINTS: readonly Point[] = [
  { x: 330, z: 150 },
  { x: 270, z: 300 },
  { x: 760, z: 80 },
  { x: 640, z: 240 },
  { x: 120, z: 730 },
  { x: 40, z: 900 },
  { x: 905, z: 310 },
  { x: 480, z: 720 },
  { x: 560, z: 860 },
  { x: 560, z: 980 },
  { x: 850, z: 600 },
  { x: 108, z: 560 },
];

// --- natural ground ----------------------------------------------------------------------------------

function paintNaturalGround(ctx: Ctx): void {
  const { canvas, seed } = ctx;
  const n = (k: number) => hashInts(seed, 500, k);
  canvas.forAll((index, x, z) => {
    if (inValley(x, z)) return;
    // Ground follows the same organic borders at cell resolution (the 8 m biome grid is blockier).
    const biome = warpedBiomeAt(x, z, seed);
    let ground: GroundType = 'grass';
    let blocked = 0;
    switch (biome) {
      case 'glades': {
        // Copses (remízky) of walkable forest floor on rolling grass.
        if (fbm(n(1), x, z, 38) > 0.6) ground = 'forest';
        break;
      }
      case 'heath': {
        ground = 'heath';
        if (fbm(n(2), x, z, 30) > 0.63) ground = 'grass';
        if (fbm(n(3), x, z, 17) > 0.72) ground = 'rock';
        break;
      }
      case 'lake': {
        if (fbm(n(4), x, z, 34) > 0.66) ground = 'forest';
        break;
      }
      case 'marsh': {
        ground = 'mud';
        if (fbm(n(5), x, z, 26) > 0.57) ground = 'grass';
        break;
      }
      case 'dusk_forest': {
        ground = 'forest';
        if (fbm(n(6), x, z, 34) > 0.67) ground = 'grass';
        const thicket = fbm(n(7), x, z, 44);
        if (thicket > 0.555 && thicketAllowed(ctx, x, z, 14)) blocked = 1;
        break;
      }
      case 'alder_wood': {
        ground = 'forest';
        if (fbm(n(8), x, z, 22) > 0.6) ground = 'mud';
        const west = x < 70 + 30 * valueNoise(n(9), 0, z, 60);
        const thicket = fbm(n(10), x, z, 40);
        if ((west || thicket > 0.6) && thicketAllowed(ctx, x, z, 12)) {
          ground = 'forest';
          blocked = 1;
        }
        break;
      }
      case 'highland': {
        if (fbm(n(11), x, z, 28) > 0.64) ground = 'rock';
        break;
      }
      case 'barrow_vale': {
        if (fbm(n(12), x, z, 30) > 0.7) ground = 'heath';
        break;
      }
      case 'ash_waste': {
        ground = 'ash';
        if (fbm(n(13), x, z, 24) > 0.66) ground = 'rock';
        break;
      }
      default:
        break;
    }
    canvas.ground[index] = G[ground];
    canvas.blocked[index] = blocked;
  });
  // Kamenný stůl: a ring of thicket with a gap towards the trade road (north).
  canvas.forCircle(330, 150, 13, (index) => {
    const x = ((index % COLS) + 0.5) * MAP_CELL_SIZE_M;
    const z = (Math.floor(index / COLS) + 0.5) * MAP_CELL_SIZE_M;
    const r = Math.hypot(x - 330, z - 150);
    const north = z < 150 && Math.abs(x - 330) < 3.5;
    if (r >= 8.5 && !north) {
      canvas.ground[index] = G.forest;
      canvas.blocked[index] = 1;
    } else if (r < 8.5) {
      canvas.ground[index] = G.grass;
      canvas.blocked[index] = 0;
    }
  });
}

function thicketAllowed(ctx: Ctx, x: number, z: number, roadMargin: number): boolean {
  return ctx.roads.at(x, z) > roadMargin && ctx.keep.at(x, z) > 8;
}

// --- water -------------------------------------------------------------------------------------------

function setWater(canvas: Canvas, index: number): void {
  canvas.ground[index] = G.water;
  canvas.blocked[index] = 1;
}

function paintWater(ctx: Ctx): void {
  const { canvas, seed, heights } = ctx;
  // Lake: water inside the ellipse (except the islet above the surface), sand beach around it.
  const box = rect(
    LAKE.x - LAKE.rx - 14,
    LAKE.z - LAKE.rz - 14,
    LAKE.x + LAKE.rx + 14,
    LAKE.z + LAKE.rz + 14,
  );
  canvas.forRect(box, (index, x, z) => {
    const d = lakeDistance(x, z);
    const isle = Math.hypot(x - STAG_ISLE.x, z - STAG_ISLE.z);
    if (d < 0) {
      if (isle < 14 && heights.grid.at(x, z) > LAKE.surface + 0.25) {
        canvas.ground[index] = isle < 6 ? G.grass : G.sand;
        canvas.blocked[index] = 0;
      } else setWater(canvas, index);
    } else if (d < 4 + 6 * valueNoise(hashInts(seed, 510), x, z, 18)) {
      canvas.ground[index] = G.sand;
      canvas.blocked[index] = 0;
    }
  });
  // Rivers: water in the core, sand (mud in the marsh and the alder wood) on the banks.
  for (const river of heights.rivers) {
    const margin = 8;
    canvas.forRect(polylineBounds(river.points, margin), (index, x, z) => {
      if (inValley(x, z)) return;
      const { distance, s } = nearestOnPolyline(river.points, x, z);
      const half = river.halfWidth(s);
      if (distance < half) setWater(canvas, index);
      else if (distance < half + 1.6 + 1.4 * valueNoise(hashInts(seed, 511), x, z, 9)) {
        if (canvas.ground[index] === G.water) return;
        const biome = biomeName(canvas.biome[index] as number);
        canvas.ground[index] = biome === 'marsh' || biome === 'alder_wood' ? G.mud : G.sand;
        canvas.blocked[index] = 0;
      }
    });
  }
  // Marsh pools: noisy water patches with a mud rim, never next to the causeway or a mob area core.
  canvas.forRect(rect(0, 450, 340, 760), (index, x, z) => {
    if (biomeName(canvas.biome[index] as number) !== 'marsh') return;
    if (canvas.ground[index] === G.water) return;
    const pool = marshPoolNoise(seed, x, z);
    if (pool < MARSH_POOL_RIM) return;
    if (ctx.roads.at(x, z) < 9 || ctx.keep.at(x, z) < 4) return;
    if (pool > MARSH_POOL_WATER) setWater(canvas, index);
    else canvas.ground[index] = G.mud;
  });
  // The drowned chapel stands in a pool; a small mud island carries the boardwalk's end.
  canvas.forRect(
    rect(
      CHAPEL_POOL.x - CHAPEL_POOL.rx,
      CHAPEL_POOL.z - CHAPEL_POOL.rz,
      CHAPEL_POOL.x + CHAPEL_POOL.rx,
      CHAPEL_POOL.z + CHAPEL_POOL.rz,
    ),
    (index, x, z) => {
      const e = Math.hypot(
        (x - CHAPEL_POOL.x) / CHAPEL_POOL.rx,
        (z - CHAPEL_POOL.z) / CHAPEL_POOL.rz,
      );
      if (e < 1) setWater(canvas, index);
      if (Math.hypot(x - CHAPEL_ISLAND.x, z - CHAPEL_ISLAND.z) < CHAPEL_ISLAND.r) {
        canvas.ground[index] = G.mud;
        canvas.blocked[index] = 0;
      }
    },
  );
  // Bílá stužka: the pool under the fall.
  canvas.forRect(
    rect(
      RIBBON_POOL.x - RIBBON_POOL.rx,
      RIBBON_POOL.z - RIBBON_POOL.rz,
      RIBBON_POOL.x + RIBBON_POOL.rx,
      RIBBON_POOL.z + RIBBON_POOL.rz,
    ),
    (index, x, z) => {
      const e = Math.hypot(
        (x - RIBBON_POOL.x) / RIBBON_POOL.rx,
        (z - RIBBON_POOL.z) / RIBBON_POOL.rz,
      );
      if (e < 1) setWater(canvas, index);
      else if (e < 1.25) {
        canvas.ground[index] = G.sand;
        canvas.blocked[index] = 0;
      }
    },
  );
}

// --- mountains, rim, mesa, crater --------------------------------------------------------------------

function setRock(canvas: Canvas, index: number, height: number): void {
  if (canvas.ground[index] === G.water) {
    canvas.blocked[index] = 1;
    return;
  }
  canvas.ground[index] = height > SNOW_LINE_M ? G.snow : G.rock;
  canvas.blocked[index] = 1;
}

function paintMountains(ctx: Ctx): void {
  const { canvas, seed, heights } = ctx;
  canvas.forAll((index, x, z) => {
    if (inValley(x, z)) return;
    const h = heights.grid.at(x, z);
    // Ridge bands: blocked except at the passes.
    for (const ridge of RIDGES) {
      const across = ridge.axis === 'x' ? x : z;
      const along = ridge.axis === 'x' ? z : x;
      if (across < ridge.from || across >= ridge.to) continue;
      if (along < ridge.along[0] || along >= ridge.along[1]) continue;
      if (ridge.passes.some(([p0, p1]) => along >= p0 && along < p1)) continue;
      // Open south end of Jelení hřbet tapers into the lake meadows.
      if (ridgeAdd(x, z, seed) < 1.5) continue;
      setRock(canvas, index, h);
      return;
    }
    if (massifAdd(x, z, seed) > 2.5) {
      setRock(canvas, index, h);
      return;
    }
    if (rimDepth(x, z, seed) > 0) {
      setRock(canvas, index, h);
      return;
    }
    const mesa = Math.hypot(x - BLACK_WATCH.x, z - BLACK_WATCH.z);
    if (mesa < BLACK_WATCH.footRadius + 1) {
      setRock(canvas, index, h);
      return;
    }
    const cx = x - CAULDRON.x;
    const cz = z - CAULDRON.z;
    const r = Math.hypot(cx, cz);
    if (r < CAULDRON.rimOuter) {
      const forward = cx * CAULDRON.gap.x + cz * CAULDRON.gap.z;
      const lateral = Math.abs(-cx * CAULDRON.gap.z + cz * CAULDRON.gap.x);
      const gap = forward > 0 && lateral < CAULDRON.gapHalfWidth;
      if (r < CAULDRON.floorRadius) {
        canvas.ground[index] = G.ash;
        canvas.blocked[index] = 0;
      } else if (!gap && r < CAULDRON.rimCrest + 6) setRock(canvas, index, h);
      else if (gap) {
        canvas.ground[index] = G.ash;
        canvas.blocked[index] = 0;
      }
    }
  });
}

/** Glowing cracks: thin broken lines of `ember` (always blocked) in the ash waste and the crater. */
function paintEmberCracks(ctx: Ctx): void {
  const { canvas, seed } = ctx;
  canvas.forRect(rect(640, 640, WORLD_SIZE_M, WORLD_SIZE_M), (index, x, z) => {
    if (canvas.blocked[index] || canvas.ground[index] !== G.ash) return;
    const crater = Math.hypot(x - CAULDRON.x, z - CAULDRON.z) < CAULDRON.floorRadius;
    // Thin glowing lines: distance to the 0.5 contour of a noise ≈ |v - 0.5| / |∇v|.
    const scale = crater ? 18 : 34;
    const noiseSeed = hashInts(seed, 520);
    const v = fbm(noiseSeed, x, z, scale);
    const vx = fbm(noiseSeed, x + 0.5, z, scale) - fbm(noiseSeed, x - 0.5, z, scale);
    const vz = fbm(noiseSeed, x, z + 0.5, scale) - fbm(noiseSeed, x, z - 0.5, scale);
    const gradient = Math.sqrt(vx * vx + vz * vz) + 1e-6;
    const halfWidth = crater ? 0.55 : 0.4 + 0.35 * valueNoise(hashInts(seed, 522), x, z, 23);
    if (Math.abs(v - 0.5) / gradient > halfWidth) return;
    if (valueNoise(hashInts(seed, 521), x, z, crater ? 11 : 19) < (crater ? 0.42 : 0.38)) return;
    if (ctx.roads.at(x, z) < 6 || ctx.keep.at(x, z) < (crater ? 0 : 10)) return;
    if (crater && Math.hypot(x - CAULDRON.x, z - CAULDRON.z) < 8) return;
    canvas.ground[index] = G.ember;
    canvas.blocked[index] = 1;
  });
}

// --- trails --------------------------------------------------------------------------------------------

function paintTrails(ctx: Ctx): void {
  const { canvas } = ctx;
  for (const trail of TRAILS) {
    canvas.forRect(polylineBounds(trail.points, trail.halfWidth + 1), (index, x, z) => {
      const { distance } = nearestOnPolyline(trail.points, x, z);
      if (distance > trail.halfWidth) return;
      if (canvas.ground[index] === G.water) {
        if (trail.overWater === 'ford') canvas.ground[index] = G.ford;
        else return;
      } else {
        // Gravel path: `sand` has no blocking scatter kind, so the corridor stays open.
        canvas.ground[index] = G.sand;
      }
      canvas.blocked[index] = 0;
    });
  }
}

// --- settlements ---------------------------------------------------------------------------------------

function footprint(
  ctx: Ctx,
  model: PropModel,
  area: Rect,
  height: number,
  ground: GroundType | null = null,
): void {
  ctx.canvas.paint(area, ground, 1);
  ctx.props.push({
    model,
    x: (area.x0 + area.x1) / 2,
    z: (area.z0 + area.z1) / 2,
    width: area.x1 - area.x0,
    depth: area.z1 - area.z0,
    height,
    rect: true,
  });
}

function disc(ctx: Ctx, x: number, z: number, radius: number): void {
  ctx.canvas.forCircle(x, z, radius, (index) => {
    ctx.canvas.blocked[index] = 1;
  });
}

/** A straight fence-like line prop (`fence`, `palisade`, `fortress_wall`) with its blocked line. */
function line(
  ctx: Ctx,
  model: PropModel,
  a: Point,
  b: Point,
  thickness: number,
  height: number,
): void {
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  const steps = Math.ceil(length / 0.25);
  for (let k = 0; k <= steps; k++) {
    const x = a.x + ((b.x - a.x) * k) / steps;
    const z = a.z + ((b.z - a.z) * k) / steps;
    disc(ctx, x, z, thickness / 2);
  }
  ctx.props.push({
    model,
    x: round2((a.x + b.x) / 2),
    z: round2((a.z + b.z) / 2),
    rotationDeg: alongDeg(b.x - a.x, b.z - a.z),
    width: round2(length),
    depth: thickness,
    height,
  });
}

function paintStreet(ctx: Ctx, points: readonly Point[], half: number, ground: GroundType): void {
  ctx.canvas.forRect(polylineBounds(points, half + 1), (index, x, z) => {
    if (nearestOnPolyline(points, x, z).distance > half) return;
    if (ctx.canvas.ground[index] === G.water) return;
    ctx.canvas.ground[index] = G[ground];
    ctx.canvas.blocked[index] = 0;
  });
}

function paintSettlements(ctx: Ctx): void {
  const { canvas } = ctx;
  // Clear and level every settlement rect (towns are never blocked by nature).
  for (const town of SETTLEMENTS) {
    canvas.forRect(expand(town.rect, 2), (index) => {
      if (canvas.ground[index] === G.water) return;
      canvas.blocked[index] = 0;
      const biome = biomeName(canvas.biome[index] as number);
      canvas.ground[index] = biome === 'ash_waste' ? G.ash : G.grass;
    });
  }

  // Osada Rákosná: fishermen's village by the lake (houses, square, two piers).
  canvas.paint(rect(383, 393, 399, 407), 'cobble', 0);
  paintStreet(
    ctx,
    [
      { x: 370, z: 400 },
      { x: 390, z: 400 },
    ],
    2.5,
    'cobble',
  );
  paintStreet(
    ctx,
    [
      { x: 390, z: 380 },
      { x: 390, z: 400 },
    ],
    2.5,
    'cobble',
  );
  paintStreet(
    ctx,
    [
      { x: 390, z: 400 },
      { x: 392, z: 420 },
    ],
    2.5,
    'cobble',
  );
  paintStreet(
    ctx,
    [
      { x: 398, z: 404 },
      { x: 414, z: 410 },
      { x: 432, z: 410 },
    ],
    1.5,
    'dirt',
  );
  paintStreet(
    ctx,
    [
      { x: 408, z: 414 },
      { x: 418, z: 426 },
    ],
    1.5,
    'dirt',
  );
  footprint(ctx, 'house', rect(373, 383, 383, 392), 5.2, 'dirt');
  footprint(ctx, 'house', rect(396, 383, 406, 391), 5.6, 'dirt');
  footprint(ctx, 'house', rect(373, 407, 382, 416), 5, 'dirt');
  footprint(ctx, 'house', rect(400, 394, 408, 401), 4.6, 'dirt');
  ctx.props.push({ model: 'campfire', x: 385, z: 413 });
  disc(ctx, 385, 413, 0.6);
  dock(ctx, { x: 428, z: 410 }, { x: 450, z: 410 });
  dock(ctx, { x: 414, z: 426 }, { x: 436, z: 427 });

  // Stanoviště Sedlo: stone guardhouse with a tower, walls on the north and east sides.
  canvas.paint(rect(778, 402, 806, 432), 'cobble', 0);
  footprint(ctx, 'fortress_tower', rect(799, 402.5, 806.5, 410), 12);
  footprint(ctx, 'fortress_wall', rect(776, 400, 788.5, 401.6), 5);
  footprint(ctx, 'fortress_wall', rect(795.5, 400, 808, 401.6), 5);
  footprint(ctx, 'fortress_wall', rect(806.4, 410, 808, 432), 5);
  footprint(ctx, 'tent', rect(779.3, 405.5, 782.7, 408.5), 2.4);
  footprint(ctx, 'tent', rect(800.3, 423.5, 803.7, 426.5), 2.4);
  ctx.props.push({ model: 'campfire', x: 784, z: 426 });
  disc(ctx, 784, 426, 0.6);

  // Tábor u Hlásky: palisade camp with gates north, west and south. Round 1: trampled ash floor
  // (grey, no glowing cracks) with a dirt patch around the fire; the old dirt floor read as a
  // lava-orange slab under the warm light of the waste.
  canvas.paint(rect(815, 725, 845, 755), 'ash', 0);
  canvas.paint(rect(832, 734, 838, 740), 'dirt', 0);
  const P = 0.6;
  line(ctx, 'palisade', { x: 814, z: 724.3 }, { x: 826, z: 724.3 }, P, 3);
  line(ctx, 'palisade', { x: 834, z: 724.3 }, { x: 846, z: 724.3 }, P, 3);
  line(ctx, 'palisade', { x: 845.7, z: 724 }, { x: 845.7, z: 756 }, P, 3);
  line(ctx, 'palisade', { x: 814, z: 755.7 }, { x: 834, z: 755.7 }, P, 3);
  line(ctx, 'palisade', { x: 842, z: 755.7 }, { x: 846, z: 755.7 }, P, 3);
  line(ctx, 'palisade', { x: 814.3, z: 724 }, { x: 814.3, z: 738 }, P, 3);
  line(ctx, 'palisade', { x: 814.3, z: 746 }, { x: 814.3, z: 756 }, P, 3);
  footprint(ctx, 'tent', rect(818.3, 728.5, 821.7, 731.5), 2.4);
  footprint(ctx, 'tent', rect(838.3, 729.5, 841.7, 732.5), 2.4);
  footprint(ctx, 'tent', rect(840.3, 744.5, 843.7, 747.5), 2.4);
  footprint(ctx, 'tent', rect(818.3, 749.5, 821.7, 752.5), 2.4);
  ctx.props.push({ model: 'campfire', x: 835, z: 737 });
  disc(ctx, 835, 737, 0.6);

  // Smolná huť: woodcutters' camp, fenced on three sides, open towards the trade road.
  canvas.paint(rect(457, 107, 483, 127), 'dirt', 0);
  line(ctx, 'fence', { x: 456, z: 106.2 }, { x: 484, z: 106.2 }, 0.3, 1.2);
  line(ctx, 'fence', { x: 456.2, z: 106 }, { x: 456.2, z: 112 }, 0.3, 1.2);
  line(ctx, 'fence', { x: 456.2, z: 120 }, { x: 456.2, z: 126 }, 0.3, 1.2);
  line(ctx, 'fence', { x: 483.8, z: 106 }, { x: 483.8, z: 126 }, 0.3, 1.2);
  footprint(ctx, 'house', rect(474, 108, 482, 115), 4.4, 'dirt');
  footprint(ctx, 'tent', rect(460.3, 108.5, 463.7, 111.5), 2.4);
  ctx.props.push({ model: 'campfire', x: 467, z: 120 });
  disc(ctx, 467, 120, 0.6);

  // Rákosná jih: a small outpost by the Mlžná bridge.
  canvas.paint(rect(458, 582, 482, 604), 'dirt', 0);
  footprint(ctx, 'tent', rect(458.3, 584.5, 461.7, 587.5), 2.4);
  footprint(ctx, 'tent', rect(476.3, 596.5, 479.7, 599.5), 2.4);
  ctx.props.push({ model: 'campfire', x: 478, z: 587 });
  disc(ctx, 478, 587, 0.6);
}

/** A pier: boardwalk painted under it (walkable over the water), `dock` prop along a → b. */
function dock(ctx: Ctx, a: Point, b: Point): void {
  const half = 1.5;
  ctx.canvas.forRect(polylineBounds([a, b], half + 1), (index, x, z) => {
    if (distanceToSegment(x, z, a, b) > half) return;
    ctx.canvas.ground[index] = G.boardwalk;
    ctx.canvas.blocked[index] = 0;
  });
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  ctx.props.push({
    model: 'dock',
    x: round2((a.x + b.x) / 2),
    z: round2((a.z + b.z) / 2),
    rotationDeg: facingDeg(b.x - a.x, b.z - a.z),
    width: 3,
    depth: round2(length),
    height: 0.6,
  });
}

// --- roads ----------------------------------------------------------------------------------------------

function nearTown(x: number, z: number): boolean {
  return SETTLEMENTS.some((town) => distanceToRect(town.rect, x, z) < COBBLE_NEAR_TOWN_M);
}

/** Gravel verge on both sides of a road: no scatter can stand on it (M6.2 §3.7, docs/maps.md). */
export const ROAD_VERGE_M = 1.5;

function paintRoads(ctx: Ctx): void {
  const { canvas } = ctx;
  // Verges first, so the road bands of crossing roads paint over them.
  for (const road of ROADS) {
    canvas.forRect(
      polylineBounds(road.points, ROAD_HALF_WIDTH_M + ROAD_VERGE_M + 1),
      (index, x, z) => {
        if (inValley(x, z) || canvas.blocked[index]) return;
        if (SETTLEMENTS.some((town) => inRect(expand(town.rect, 2), x, z))) return;
        const { distance } = nearestOnPolyline(road.points, x, z);
        if (distance > ROAD_HALF_WIDTH_M + ROAD_VERGE_M) return;
        const ground = canvas.ground[index] as number;
        if (
          ground === G.water ||
          ground === G.cobble ||
          ground === G.bridge ||
          ground === G.ford ||
          ground === G.boardwalk
        )
          return;
        canvas.ground[index] = G.sand;
      },
    );
  }
  for (const road of ROADS) {
    // Water crossings along the centre line (before the road paints over the water).
    const crossings = findCrossings(canvas, road);
    canvas.forRect(polylineBounds(road.points, ROAD_HALF_WIDTH_M + 1.5), (index, x, z) => {
      const { distance } = nearestOnPolyline(road.points, x, z);
      const isWater = canvas.ground[index] === G.water;
      const onBridge = isWater && distance <= ROAD_HALF_WIDTH_M + 0.75;
      if (distance > ROAD_HALF_WIDTH_M && !onBridge) return;
      if (inValley(x, z)) {
        // Valley part (M6.2 §3.1 exception 2): only dirt over natural ground, never over water.
        return;
      }
      if (isWater) {
        canvas.ground[index] =
          road.surface === 'boardwalk' || road.crossing === 'boardwalk'
            ? G.boardwalk
            : road.crossing === 'ford'
              ? G.ford
              : G.bridge;
      } else if (canvas.ground[index] === G.bridge || canvas.ground[index] === G.boardwalk) {
        // keep
      } else if (road.surface === 'boardwalk') {
        canvas.ground[index] = G.boardwalk;
      } else {
        canvas.ground[index] = nearTown(x, z) ? G.cobble : G.dirt;
      }
      canvas.blocked[index] = 0;
    });
    for (const crossing of crossings) {
      if (road.crossing !== 'bridge' || road.surface !== 'dirt') continue;
      const mid = pointAt(road.points, (crossing.s0 + crossing.s1) / 2);
      const a = pointAt(road.points, crossing.s0);
      const b = pointAt(road.points, crossing.s1);
      const length = crossing.s1 - crossing.s0 + 5;
      ctx.props.push({
        model: 'bridge',
        x: round2(mid.x),
        z: round2(mid.z),
        rotationDeg: alongDeg(b.x - a.x, b.z - a.z),
        width: round1(length),
        depth: 6,
        height: 1.2,
      });
    }
  }
}

/** Arc-length ranges where a road's centre line crosses water. */
function findCrossings(canvas: Canvas, road: Road): { s0: number; s1: number }[] {
  const length = polylineLength(road.points);
  const out: { s0: number; s1: number }[] = [];
  let start = -1;
  for (let s = 0; s <= length; s += 0.25) {
    const p = pointAt(road.points, s);
    if (inValley(p.x, p.z)) continue;
    const index = canvas.indexAt(p.x, p.z);
    const wet = index >= 0 && canvas.ground[index] === G.water;
    if (wet && start < 0) start = s;
    if (!wet && start >= 0) {
      out.push({ s0: start, s1: s });
      start = -1;
    }
  }
  if (start >= 0) out.push({ s0: start, s1: length });
  return out;
}

// --- landmarks ------------------------------------------------------------------------------------------

function rocks(
  ctx: Ctx,
  list: readonly [number, number, number][],
  model: 'rock_large' | 'rock_small' = 'rock_large',
): void {
  list.forEach(([x, z, scale], k) => {
    ctx.props.push({ model, x, z, rotationDeg: (k * 67) % 360, scale });
    disc(ctx, x, z, (model === 'rock_large' ? 1.5 : 0.5) * scale);
  });
}

function placeLandmarks(ctx: Ctx): void {
  const { canvas, props } = ctx;
  // Kamenný stůl (dolmen) inside its thicket ring.
  props.push({ model: 'standing_stone', x: 327, z: 151, rotationDeg: 8, scale: 1.2 });
  props.push({ model: 'standing_stone', x: 333.5, z: 151.5, rotationDeg: -6, scale: 1.15 });
  disc(ctx, 327, 151, 0.7);
  disc(ctx, 333.5, 151.5, 0.7);
  footprint(ctx, 'ruin_wall', rect(326.5, 149.6, 334, 151), 1.4);
  // Vyhlídka nad úžlabinou: a cairn on the knoll.
  rocks(
    ctx,
    [
      [268, 297, 1.1],
      [271.6, 296.4, 0.8],
      [270, 299.8, 0.7],
    ],
    'rock_small',
  );
  // Ostrůvek se sochou jelena.
  props.push({
    model: 'statue_stag',
    x: STAG_ISLE.x,
    z: STAG_ISLE.z,
    rotationDeg: facingDeg(1, -0.8),
  });
  disc(ctx, STAG_ISLE.x, STAG_ISLE.z, 1.2);
  // Utopená kaple: walls and an arch standing in the pool.
  footprint(ctx, 'ruin_wall', rect(99, 552, 108, 553.4), 4.6);
  props.push({
    model: 'ruin_wall',
    x: 98.6,
    z: 561,
    rotationDeg: 90,
    width: 8,
    depth: 1.3,
    height: 3.8,
  });
  disc(ctx, 98.6, 561, 0.8);
  props.push({ model: 'ruin_arch', x: 106, z: 569, rotationDeg: 0, scale: 1.15 });
  props.push({ model: 'ruin_column', x: 110, z: 551, scale: 1.1 });
  props.push({ model: 'ruin_column', x: 101.5, z: 568.5, scale: 0.8 });
  // Obří jedle.
  props.push({ model: 'tree_giant', x: 760, z: 80, rotationDeg: 23 });
  disc(ctx, 760, 80, 4);
  canvas.forCircle(760, 80, 18, (index) => {
    if (canvas.blocked[index]) return;
    canvas.ground[index] = G.forest;
  });
  disc(ctx, 760, 80, 4);
  // Poustevníkova sluj: a horseshoe of boulders opening to the west, the hermit's fire inside.
  const cave: [number, number, number][] = [];
  for (let k = 0; k < 7; k++) {
    const angle = (-115 + k * 38) * (Math.PI / 180);
    cave.push([
      round2(640 + 6.5 * Math.cos(angle)),
      round2(240 + 6.5 * Math.sin(angle)),
      round2(2.3 + 0.25 * (k % 3)),
    ]);
  }
  rocks(ctx, cave);
  props.push({ model: 'campfire', x: 638, z: 240 });
  disc(ctx, 638, 240, 0.6);
  props.push({ model: 'tree_dead', x: 650, z: 232, rotationDeg: 40, scale: 1.2 });
  disc(ctx, 650, 232, 0.5);
  // Liščí doupě.
  rocks(ctx, [
    [34, 896, 1.6],
    [38, 904.5, 1.2],
    [44.5, 906, 1],
  ]);
  props.push({ model: 'tree_twisted', x: 31, z: 906, rotationDeg: 70, scale: 1.3 });
  disc(ctx, 31, 906, 0.5);
  // Bílá stužka and the backdrop waterfalls (outside the zone: Lipový vodopád, upper ribbon).
  props.push({
    model: 'waterfall',
    x: 984,
    z: 470,
    rotationDeg: facingDeg(-1, 0),
    width: 10,
    height: 38,
  });
  props.push({
    model: 'waterfall',
    x: 120,
    z: -20,
    rotationDeg: facingDeg(0, 1),
    width: 9,
    height: 46,
  });
  props.push({
    model: 'waterfall',
    x: 1042,
    z: 468,
    rotationDeg: facingDeg(-1, 0),
    width: 14,
    height: 54,
  });
  // Vyhlídka na Hřebeni and Orlí římsa.
  rocks(
    ctx,
    [
      [904, 309, 1.2],
      [907.5, 308.4, 0.8],
      [905.5, 311.8, 0.7],
    ],
    'rock_small',
  );
  props.push({ model: 'standing_stone', x: 1005, z: 345, rotationDeg: 30, scale: 0.9 });
  disc(ctx, 1005, 345, 0.6);
  props.push({ model: 'tree_dead', x: 1004.5, z: 357, rotationDeg: 200, scale: 0.9 });
  disc(ctx, 1004.5, 357, 0.5);
  // Kamenný kruh: eight columns, open to the east and the west (the sunset shines through).
  for (let k = 0; k < 10; k++) {
    if (k === 0 || k === 5) continue;
    const angle = (k * 36 * Math.PI) / 180;
    const x = round2(480 + 11 * Math.cos(angle));
    const z = round2(720 + 11 * Math.sin(angle));
    const scale = round2(1.2 + 0.15 * (k % 3));
    props.push({ model: 'ruin_column', x, z, rotationDeg: (k * 29) % 360, scale });
    disc(ctx, x, z, 0.6 * scale);
  }
  props.push({ model: 'standing_stone', x: 480, z: 720, rotationDeg: 90, scale: 0.8 });
  disc(ctx, 480, 720, 0.5);
  // Velký oblouk (scale 4): two piers, fallen blocks around.
  props.push({ model: 'ruin_arch', x: 560, z: 860, rotationDeg: 0, scale: 4 });
  disc(ctx, 560 - 9.6, 860, 2.4);
  disc(ctx, 560 + 9.6, 860, 2.4);
  rocks(ctx, [
    [574, 868, 1.4],
    [547, 851, 1.1],
    [566, 873, 0.9],
  ]);
  // Zapomenutá mohyla: standing stones around the mound.
  for (let k = 0; k < 4; k++) {
    const angle = ((45 + k * 90) * Math.PI) / 180;
    const x = round2(560 + 7.5 * Math.cos(angle));
    const z = round2(980 + 7.5 * Math.sin(angle));
    props.push({ model: 'standing_stone', x, z, rotationDeg: k * 90 + 45, scale: 1 });
    disc(ctx, x, z, 0.6);
  }
  // Údolí mohyl: a menhir on every barrow mound (away from roads, towns and stones).
  barrowMounds(ctx.seed).forEach((mound, k) => {
    if (Math.hypot(mound.x - 560, mound.z - 980) < 1) return; // Zapomenutá mohyla has its ring.
    const x = round2(mound.x);
    const z = round2(mound.z);
    if (ctx.roads.at(x, z) < 8) return;
    if (SETTLEMENTS.some((town) => distanceToRect(town.rect, x, z) < 10)) return;
    if (WAYSTONES.some((stone) => Math.hypot(stone.x - x, stone.z - z) < 12)) return;
    props.push({
      model: 'standing_stone',
      x,
      z,
      rotationDeg: (k * 53) % 360,
      scale: round2(1 + 0.1 * (k % 4)),
    });
    disc(ctx, x, z, 0.6 * (1 + 0.1 * (k % 4)));
  });
  // Černá Hláska on its mesa (blocked).
  props.push({
    model: 'fortress_tower',
    x: BLACK_WATCH.x,
    z: BLACK_WATCH.z,
    scale: 1.35,
    rotationDeg: 12,
  });
  props.push({
    model: 'ruin_wall',
    x: 736,
    z: 596,
    rotationDeg: 70,
    width: 7,
    depth: 1.4,
    height: 3.2,
  });
  props.push({
    model: 'ruin_wall',
    x: 753,
    z: 610,
    rotationDeg: 20,
    width: 6,
    depth: 1.4,
    height: 2.4,
  });
  // Pobořená brána across the trade road.
  footprint(ctx, 'fortress_wall', rect(838, 598, 846, 602), 5);
  footprint(ctx, 'fortress_wall', rect(854, 598, 862, 602), 3.6);
  props.push({ model: 'ruin_column', x: 844.5, z: 595.5, scale: 1.2 });
  disc(ctx, 844.5, 595.5, 0.7);
  props.push({ model: 'ruin_column', x: 856, z: 605, scale: 0.9 });
  disc(ctx, 856, 605, 0.6);
  // Dead trees on the crater floor edge.
  for (const [x, z] of [
    [872, 905],
    [925, 884],
    [910, 930],
  ] as const) {
    props.push({ model: 'tree_dead', x, z, rotationDeg: (x * 7) % 360, scale: 1.3 });
    disc(ctx, x, z, 0.5);
  }
}

function placeWaystones(ctx: Ctx): void {
  const { canvas, props } = ctx;
  for (const stone of WAYSTONES) {
    if (inValley(stone.x, stone.z)) continue; // Lipovec: valley exception (./index.ts).
    canvas.forCircle(stone.x, stone.z, WAYSTONE_RING_M, (index) => {
      if (canvas.ground[index] === G.water) return;
      canvas.ground[index] = G.cobble;
      canvas.blocked[index] = 0;
    });
    // Face the stone towards the nearest road.
    let best = { d: Infinity, x: stone.x, z: stone.z + 1 };
    for (const road of ROADS) {
      const { distance, s } = nearestOnPolyline(road.points, stone.x, stone.z);
      if (distance < best.d) {
        const p = pointAt(road.points, s);
        best = { d: distance, x: p.x, z: p.z };
      }
    }
    props.push({
      model: 'waystone',
      x: stone.x,
      z: stone.z,
      rotationDeg: facingDeg(best.x - stone.x, best.z - stone.z),
    });
    disc(ctx, stone.x, stone.z, WAYSTONE_BLOCK_RADIUS_M);
  }
}

function placeSignposts(ctx: Ctx): void {
  for (const post of WORLD_SIGNPOSTS) {
    for (const board of post.boards) {
      ctx.props.push({
        model: 'signpost',
        x: post.at.x,
        z: post.at.z,
        rotationDeg: round2(signRotationDeg(post.at, board.toward)),
        labelKey: board.labelKey,
      });
    }
  }
}

// --- slope rule, scatter, pockets ----------------------------------------------------------------------

/**
 * M6.2 §3.3 step 6: every nav cell of a quad steeper than 0.15 is blocked. Round 1: the ROCK
 * paint no longer stamps whole 4 m quads (stair-step outlines on gentle slopes); each 0.5 m cell
 * turns to rock where the continuous slope at the cell (bilinear field, 1 m central differences)
 * plus a domain-warped noise passes SLOPE_ROCK_PAINT. Gentler blocked cells keep their ground
 * (grass, forest, heath…), so slopes read as grassy banks with rock where they really steepen.
 * Blocking is unchanged.
 */
function applySlopeRule(ctx: Ctx): void {
  const { canvas, heights, seed } = ctx;
  const cells = HEIGHT_SPACING_M / MAP_CELL_SIZE_M;
  const grid = heights.grid;
  for (let j = 0; j + 1 < HEIGHT_SAMPLES; j++) {
    for (let i = 0; i + 1 < HEIGHT_SAMPLES; i++) {
      if (quadSlope(grid, i, j) <= SLOPE_LIMIT) continue;
      for (let r = j * cells; r < (j + 1) * cells; r++) {
        for (let c = i * cells; c < (i + 1) * cells; c++) {
          const index = r * COLS + c;
          canvas.blocked[index] = 1;
          const ground = canvas.ground[index] as number;
          if (ground === G.water || ground === G.snow || ground === G.ember || ground === G.rock)
            continue;
          const x = (c + 0.5) * MAP_CELL_SIZE_M;
          const z = (r + 0.5) * MAP_CELL_SIZE_M;
          const gx = (grid.at(x + 1, z) - grid.at(x - 1, z)) / 2;
          const gz = (grid.at(x, z + 1) - grid.at(x, z - 1)) / 2;
          const slope = Math.hypot(gx, gz);
          const wx = x + 6 * (fbm(hashInts(seed, 540), x, z, 24) - 0.5);
          const wz = z + 6 * (fbm(hashInts(seed, 541), x, z, 24) - 0.5);
          const noise =
            0.1 * (valueNoise(hashInts(seed, 542), wx, wz, 7) - 0.5) +
            0.05 * (valueNoise(hashInts(seed, 543), wx, wz, 2.5) - 0.5);
          if (slope + noise > SLOPE_ROCK_PAINT) canvas.ground[index] = G.rock;
        }
      }
    }
  }
}
/** Continuous slope above which a blocked cell is painted rock (round 1). */
const SLOPE_ROCK_PAINT = 0.3;
/** MAX_WALKABLE_SLOPE of content-schema (0.15). */
const SLOPE_LIMIT = 0.15;

/** Ground and biome lookups of the shared scatter on the final canvas (M6.2 §3.7). */
export function scatterLookup(canvas: Canvas) {
  return {
    groundAt: (x: number, z: number): GroundType => {
      const c = 2 * Math.floor(x);
      const r = 2 * Math.floor(z);
      return GROUND_TYPES_BY_INDEX[canvas.ground[r * COLS + c] as number] as GroundType;
    },
    biomeAt: (x: number, z: number): Biome => {
      const c = 16 * Math.floor(x / 8);
      const r = 16 * Math.floor(z / 8);
      return biomeName(canvas.biome[r * COLS + c] as number);
    },
  };
}
const GROUND_TYPES_BY_INDEX = Object.keys(GROUND_INDEX).sort(
  (a, b) => GROUND_INDEX[a as GroundType] - GROUND_INDEX[b as GroundType],
);

/** The nav cells blocked by one scatter instance (empty for visual-only kinds). */
export function scatterFootprint(canvas: Canvas, tree: ScatterInstance): number[] {
  const cells: number[] = [];
  if (tree.blocks === 'trunk') {
    canvas.forRect(rect(tree.x - 0.5, tree.z - 0.5, tree.x + 0.5, tree.z + 0.5), (index) => {
      cells.push(index);
    });
  } else if (tree.blocks === 'round') {
    canvas.forCircle(tree.x, tree.z, tree.radiusM, (index) => {
      cells.push(index);
    });
  }
  return cells;
}

function applyScatter(ctx: Ctx): ScatterInstance[] {
  const { canvas } = ctx;
  const lookup = scatterLookup(canvas);
  const all: ScatterInstance[] = [];
  const cellsPerAxis = WORLD_SIZE_M / SCATTER_CELL_M;
  for (let cz = 0; cz < cellsPerAxis; cz++) {
    for (let cx = 0; cx < cellsPerAxis; cx++) {
      for (const tree of scatterCell(SCATTER_SEED, cx, cz, lookup)) {
        all.push(tree);
        for (const index of scatterFootprint(canvas, tree)) {
          const x = ((index % COLS) + 0.5) * MAP_CELL_SIZE_M;
          const z = (Math.floor(index / COLS) + 0.5) * MAP_CELL_SIZE_M;
          if (inValley(x, z))
            throw new Error(
              `map-gen: scatter ${tree.kind} at (${tree.x}, ${tree.z}) reaches into the valley window`,
            );
          canvas.blocked[index] = 1;
        }
      }
    }
  }
  return all;
}

/** Walkable cells outside the valley that nobody can reach from the spawn become blocked. */
function blockPockets(ctx: Ctx): number {
  const { canvas } = ctx;
  const reached = floodFrom(canvas, canvas.indexAt(60, 140));
  let count = 0;
  for (let index = 0; index < canvas.blocked.length; index++) {
    if (canvas.blocked[index] || reached[index]) continue;
    const x = ((index % COLS) + 0.5) * MAP_CELL_SIZE_M;
    const z = (Math.floor(index / COLS) + 0.5) * MAP_CELL_SIZE_M;
    if (inValley(x, z)) continue;
    canvas.blocked[index] = 1;
    count++;
  }
  return count;
}

export function floodFrom(canvas: Canvas, start: number): Uint8Array {
  const reached = new Uint8Array(COLS * ROWS);
  if (start < 0 || canvas.blocked[start]) return reached;
  const queue = new Int32Array(COLS * ROWS);
  let head = 0;
  let tail = 0;
  queue[tail++] = start;
  reached[start] = 1;
  while (head < tail) {
    const index = queue[head++] as number;
    const col = index % COLS;
    const visit = (next: number) => {
      if (reached[next] === 0 && canvas.blocked[next] === 0) {
        reached[next] = 1;
        queue[tail++] = next;
      }
    };
    if (col > 0) visit(index - 1);
    if (col < COLS - 1) visit(index + 1);
    if (index >= COLS) visit(index - COLS);
    if (index < COLS * (ROWS - 1)) visit(index + COLS);
  }
  return reached;
}

// --- checks ----------------------------------------------------------------------------------------------

/** Lists every broken MUST of M6.2 §3 (fix the layout, not the check). */
function verifyWorld(ctx: Ctx): string[] {
  const { canvas } = ctx;
  const reached = floodFrom(canvas, canvas.indexAt(60, 140));
  const problems: string[] = [];
  const open = (x: number, z: number) => {
    const index = canvas.indexAt(x, z);
    return index >= 0 && reached[index] === 1;
  };
  // Road centre lines are walkable and connected (sampled every metre).
  for (const road of ROADS) {
    const length = polylineLength(road.points);
    let bad = 0;
    let first = '';
    for (let s = 0; s <= length; s += 1) {
      const p = pointAt(road.points, s);
      if (!open(p.x, p.z)) {
        bad++;
        if (!first) first = `(${p.x.toFixed(1)}, ${p.z.toFixed(1)})`;
      }
    }
    if (bad > 0)
      problems.push(`road ${road.id}: ${bad} centre-line point(s) not reachable, first ${first}`);
  }
  for (const trail of TRAILS) {
    const length = polylineLength(trail.points);
    for (let s = 0; s <= length; s += 1) {
      const p = pointAt(trail.points, s);
      if (!open(p.x, p.z)) {
        problems.push(`trail ${trail.id}: (${p.x.toFixed(1)}, ${p.z.toFixed(1)}) not reachable`);
        break;
      }
    }
  }
  for (const stone of WAYSTONES) {
    canvas.forCircle(stone.x, stone.z, 4, (index) => {
      const x = ((index % COLS) + 0.5) * MAP_CELL_SIZE_M;
      const z = (Math.floor(index / COLS) + 0.5) * MAP_CELL_SIZE_M;
      if (Math.hypot(x - stone.x, z - stone.z) <= 1) return;
      if (!reached[index])
        problems.push(`waystone ${stone.id}: cell (${x}, ${z}) within 4 m not open`);
    });
  }
  for (const point of RESPAWN_POINTS) {
    if (!open(point.point.x, point.point.z)) problems.push(`respawn point ${point.id} not open`);
  }
  for (const { name, area } of WORLD_MOB_AREAS) {
    let cells = 0;
    let walk = 0;
    canvas.forRect(area, (index) => {
      cells++;
      if (reached[index]) walk++;
    });
    if (walk / cells < 0.35)
      problems.push(`mob area ${name}: only ${((100 * walk) / cells).toFixed(0)} % reachable`);
  }
  return [...new Set(problems)];
}

export { clamp01, smoothstep };
