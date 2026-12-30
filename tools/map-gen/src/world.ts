/**
 * M6.2 "Větší svět": painter of the nine new regions around the old valley window
 * (docs/milestones/M6.2.md §3, bible docs/world/greenhollow-world.md). Works on the shared
 * canvas after the old valley pipeline has drawn the window; never touches window cells except
 * through `applyValleyExceptions` (the three allowed exceptions of M6.2 §3.1).
 *
 * Order (scatter MUST run after all ground painting, M6.2 §3.7):
 * biomes → natural ground → water → mountains/rim/mesa/crater → ember cracks →
 * trails → settlements → roads (bridges, fords, boardwalks) → landmarks and waystones →
 * slope rule → shared scatter (trunks blocked) → unreachable pockets blocked → checks.
 */
import {
  MAP_CELL_SIZE_M,
  MAX_WALKABLE_SLOPE,
  type Biome,
  type GroundType,
  type PropModel,
} from '@ronnage/content-schema';
import {
  CRATER,
  CRATER_CRACK_M,
  craterCrack,
  SCATTER_CELL_M,
  SCATTER_SEED,
  scatterCell,
  type ScatterInstance,
} from '@ronnage/shared';
import { placeAshCamps } from './ash-camps';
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
  marshPoolNoise,
  massifAdd,
  quadSlope,
  rimDepth,
  type HeightResult,
} from './heights';
import { FLOOD_STARTS } from './flood-starts';
import { rect, signRotationDeg, type Point, type Rect } from './layout';
import { ROCK_SLOPE, rockFray, slopeAt, WALK_SLOPE } from './slope-rule';
import { settleDecks } from './decks';
import { coastGroundAt, coastRegionAt, JOIN_BAND_Z } from './join-land';
import type { PropSpec } from './prop-spec';
import { isWatchFloor, placeWatchTop, WATCH_TOWER, WATCH_WALLS } from './watch-top';
import { fbm, hashInts, valueNoise } from './random';
import { warpedBiomeAt, worldDistances, type DistanceField } from './regions';
import { valleyGrassAt, woodEdgeAt } from './rim-hills';
import { coastZ } from './south-layout';
import { southSeed } from './south-shape';
import {
  ALDER_CAMP,
  BLACK_WATCH,
  CAULDRON,
  CHAPEL_ISLAND,
  CHAPEL_POOL,
  COBBLE_NEAR_TOWN_M,
  LAKE,
  PIERS,
  RESPAWN_POINTS,
  RIBBON_OUTLET,
  RIBBON_POOL,
  ROAD_HALF_WIDTH_M,
  ROADS,
  SETTLEMENTS,
  SNOW_LINE_M,
  RIVER_FORDS,
  STAG_FORD,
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

const round2 = (value: number) => Math.round(value * 100) / 100;
const round1 = (value: number) => Math.round(value * 10) / 10;

/** Tiled rotation (clockwise degrees) of a prop whose local +x axis follows (dx, dz). */
const alongDeg = (dx: number, dz: number) => round2((Math.atan2(dz, dx) * 180) / Math.PI);
/** Tiled rotation of a prop whose local +z axis (its "front") follows (dx, dz). */
const facingDeg = (dx: number, dz: number) => round2((-Math.atan2(dx, dz) * 180) / Math.PI);

function assignBiomes(canvas: Canvas, seed: number): void {
  const block = 16; // tiles per 8 m
  for (let bz = 0; bz < ROWS / block; bz++) {
    for (let bx = 0; bx < COLS / block; bx++) {
      const biome =
        BIOME_INDEX[
          // M6.4: south of z ~950 the regions of the coast come up between the old ones (./join-land).
          coastRegionAt(bx * 8 + 4, bz * 8 + 4, seed) ??
            warpedBiomeAt(bx * 8 + 0.25, bz * 8 + 0.25, seed)
        ];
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
  /** M6.3: `canvas.blocked` right before the scatter (the coast opens removed trunks again). */
  blockedBeforeScatter: Uint8Array;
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
  /** Cells closed as a mountain (ridge, massif, rim, mesa, crater rim): the slope rule may open their foot. */
  mountain: Uint8Array;
  /** M6.4: 1 = something built stands here (house, tent, wall, palisade); no later paving opens it. */
  built: Uint8Array;
}

const G = GROUND_INDEX;
const biomeName = (index: number): Biome => BIOME_ORDER[index] as Biome;
const BIOME_ORDER = Object.keys(BIOME_INDEX).sort(
  (a, b) => BIOME_INDEX[a as Biome] - BIOME_INDEX[b as Biome],
);

/** Paints everything outside the valley window. Mutates the canvas; returns the new props. */
export function paintWorld(canvas: Canvas, seed: number, heights: HeightResult): WorldPaintResult {
  const { roads, keep } = worldDistances();

  const ctx: Ctx = {
    canvas,
    seed,
    heights,
    props: [],
    roads,
    keep,
    mountain: new Uint8Array(canvas.blocked.length),
    built: new Uint8Array(canvas.blocked.length),
  };
  assignBiomes(canvas, seed);
  paintNaturalGround(ctx);
  paintWater(ctx);
  paintMountains(ctx);
  paintEmberCracks(ctx);
  paintTrails(ctx);
  paintSettlements(ctx);
  paintRoads(ctx);
  settleDecks(canvas, ctx.props);
  placeLandmarks(ctx);
  placeAlderCamp(ctx);
  placeAshCamps(ctx);
  placeWatchTop(ctx);
  placeWaystones(ctx);
  placeSignposts(ctx);
  paintCraterNet(ctx);
  applySlopeRule(ctx);
  paintWornPaths(ctx);
  const blockedBeforeScatter = canvas.blocked.slice();
  const scatter = applyScatter(ctx);
  const pocketCells = blockPockets(ctx);
  const problems = verifyWorld(ctx);
  return { props: ctx.props, scatter, pocketCells, problems, blockedBeforeScatter };
}

// --- natural ground ----------------------------------------------------------------------------------

/** Natural ground of an old region at a point. M6.4: also south of z 1024, where these regions run out (./south-land). */
export function naturalGroundOf(biome: Biome, x: number, z: number, seed: number): GroundType {
  const n = (k: number) => hashInts(seed, 500, k);
  let ground: GroundType = 'grass';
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
      break;
    }
    case 'alder_wood': {
      ground = 'forest';
      if (fbm(n(8), x, z, 22) > 0.6) ground = 'mud';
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
  return ground;
}

function paintNaturalGround({ canvas, seed }: Ctx): void {
  canvas.forAll((index, x, z) => {
    if (inValley(x, z)) return;
    // Ground follows the same organic borders at cell resolution (the 8 m biome grid is blockier).
    canvas.blocked[index] = 0;
    if (z > JOIN_BAND_Z[0] - 5) {
      // M6.4: the same fray over the borders as on the coast (./south-land).
      const fray = 9 * (fbm(southSeed(seed, 21), x, z, 13) - 0.5);
      const coast = coastRegionAt(x + fray, z + fray, seed);
      if (coast) {
        canvas.ground[index] = G[coastGroundAt(coast, x, z, seed, coastZ(x))];
        return;
      }
    }
    const biome = warpedBiomeAt(x, z, seed);
    canvas.ground[index] = valleyGrassAt(x, z, seed)
      ? G.grass
      : G[woodEdgeAt(x, z, seed, biome) ?? naturalGroundOf(biome, x, z, seed)];
  });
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
      if (isle < STAG_ISLE.land) {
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
  // Marsh pools: noisy water patches (./pools) in patches of mud, never next to the causeway or a mob area.
  canvas.forRect(rect(0, 430, 364, 800), (index, x, z) => {
    if (biomeName(canvas.biome[index] as number) !== 'marsh') return;
    if (canvas.ground[index] === G.water || marshPoolNoise(seed, x, z) < MARSH_POOL_RIM) return;
    if (ctx.roads.at(x, z) >= 9 && ctx.keep.at(x, z) >= 4) canvas.ground[index] = G.mud;
  });
  for (const pool of heights.pools) {
    for (const { x, z } of pool.cells) setWater(canvas, canvas.indexAt(x, z));
  }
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
  // Bílá stužka: the pool under the fall and its outlet to the Bystřina.
  canvas.forRect(polylineBounds(RIBBON_OUTLET.points, 6), (index, x, z) => {
    const { distance } = nearestOnPolyline(RIBBON_OUTLET.points, x, z);
    if (distance < RIBBON_OUTLET.halfWidth) setWater(canvas, index);
    else if (distance < RIBBON_OUTLET.halfWidth + 2 && canvas.ground[index] !== G.water) {
      canvas.ground[index] = G.sand;
      canvas.blocked[index] = 0;
    }
  });
  canvas.forRect(
    rect(
      RIBBON_POOL.x - RIBBON_POOL.rx * 1.25,
      RIBBON_POOL.z - RIBBON_POOL.rz * 1.25,
      RIBBON_POOL.x + RIBBON_POOL.rx * 1.25,
      RIBBON_POOL.z + RIBBON_POOL.rz * 1.25,
    ),
    (index, x, z) => {
      const e = Math.hypot(
        (x - RIBBON_POOL.x) / RIBBON_POOL.rx,
        (z - RIBBON_POOL.z) / RIBBON_POOL.rz,
      );
      if (e < 1) setWater(canvas, index);
      else if (e < 1.25 && x < RIBBON_POOL.cliff - 6 && canvas.ground[index] !== G.water) {
        canvas.ground[index] = G.sand;
        canvas.blocked[index] = 0;
      }
    },
  );
}

// --- mountains, rim, mesa, crater --------------------------------------------------------------------

function setRock({ canvas, mountain }: Ctx, index: number, height: number): void {
  if (canvas.ground[index] === G.water) {
    canvas.blocked[index] = 1;
    return;
  }
  mountain[index] = 1;
  canvas.ground[index] = height > SNOW_LINE_M ? G.snow : G.rock;
  canvas.blocked[index] = 1;
}

function paintMountains(ctx: Ctx): void {
  const { canvas, seed, heights } = ctx;
  canvas.forAll((index, x, z) => {
    if (inValley(x, z)) return;
    const h = heights.walked.at(x, z);
    if (massifAdd(x, z, seed) > 2.5) {
      setRock(ctx, index, h);
      return;
    }
    if (rimDepth(x, z, seed) > 0) {
      setRock(ctx, index, h);
      return;
    }
    const mesa = Math.hypot(x - BLACK_WATCH.x, z - BLACK_WATCH.z);
    if (isWatchFloor(x, z)) {
      canvas.ground[index] = G.ash;
      canvas.blocked[index] = 0;
      return;
    }
    if (mesa < BLACK_WATCH.footRadius + 1) {
      setRock(ctx, index, h);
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
      } else if (!gap && r < CAULDRON.rimCrest + 6) setRock(ctx, index, h);
      else if (gap) {
        canvas.ground[index] = G.ash;
        canvas.blocked[index] = 0;
      }
    }
  });
}

/** Glowing cracks: thin broken lines of `ember` in the ash waste, open to walk over (M4.17). */
function paintEmberCracks(ctx: Ctx): void {
  const { canvas, seed } = ctx;
  canvas.forRect(rect(640, 640, WORLD_SIZE_M, WORLD_SIZE_M), (index, x, z) => {
    if (canvas.blocked[index] || canvas.ground[index] !== G.ash) return;
    if (Math.hypot(x - CAULDRON.x, z - CAULDRON.z) < CAULDRON.floorRadius) return; // `paintCraterNet`
    // Thin glowing lines: distance to the 0.5 contour of a noise ≈ |v - 0.5| / |∇v|.
    const scale = 34;
    const noiseSeed = hashInts(seed, 520);
    const v = fbm(noiseSeed, x, z, scale);
    const vx = fbm(noiseSeed, x + 0.5, z, scale) - fbm(noiseSeed, x - 0.5, z, scale);
    const vz = fbm(noiseSeed, x, z + 0.5, scale) - fbm(noiseSeed, x, z - 0.5, scale);
    const gradient = Math.sqrt(vx * vx + vz * vz) + 1e-6;
    const halfWidth = 0.4 + 0.35 * valueNoise(hashInts(seed, 522), x, z, 23);
    if (Math.abs(v - 0.5) / gradient > halfWidth) return;
    if (valueNoise(hashInts(seed, 521), x, z, 19) < 0.38) return;
    if (ctx.roads.at(x, z) < 6 || ctx.keep.at(x, z) < 10) return;
    canvas.ground[index] = G.ember;
  });
}

/** M4.17: the net of cracks on the floor of Popelný kotel and out through its gap (`craterCrack` of @ronnage/shared). */
function paintCraterNet(ctx: Ctx): void {
  const { canvas } = ctx;
  const { x: cx, z: cz } = CAULDRON;
  const { reach } = CRATER;
  canvas.forRect(rect(cx - reach, cz - reach, cx + reach, cz + reach), (index, x, z) => {
    if (canvas.blocked[index]) return;
    const ground = canvas.ground[index];
    if (ground !== G.ash && ground !== G.dirt && ground !== G.sand) return;
    const { distance, alive } = craterCrack(x, z);
    if (distance < CRATER_CRACK_M && alive >= 0.5) canvas.ground[index] = G.ember;
  });
}

/**
 * Paths people trod, on open ground only and without a cut in the land. `eagle_path`: from
 * Vyhlídka na Hřebeni round the massif to Orlí římsa (M4.17: nobody could tell that one gets there), with cairns.
 */
export const WORN_PATHS: readonly {
  id: string;
  points: readonly Point[];
  /** M4.18: without gaps, also through heather: the path is there to be found. */
  whole?: true;
}[] = [
  {
    id: 'eagle_path',
    points: [
      { x: 906, z: 315 },
      { x: 924, z: 319 },
      { x: 958, z: 318 },
      { x: 980, z: 324 },
      { x: 991, z: 334 },
      { x: 997, z: 346 },
    ],
  },
  {
    // M4.18: from the trade road between two standing stones to the front of the table.
    id: 'stone_table_path',
    whole: true,
    points: [
      { x: 331, z: 132 },
      { x: 330.6, z: 141 },
      { x: 330, z: 147.5 },
    ],
  },
  {
    // M4.18: from the road over Návrší up to the cairn.
    id: 'vista_path',
    whole: true,
    points: [
      { x: 258, z: 324 },
      { x: 263, z: 313 },
      { x: 269.5, z: 303 },
    ],
  },
  {
    // M6.4: from the trade road up to the cairn of Vyhlídka na Hřebeni.
    id: 'ridge_vista_path',
    points: [
      { x: 791, z: 384 },
      { x: 800, z: 376 },
      { x: 811, z: 374.5 },
    ],
  },
];

function paintWornPaths(ctx: Ctx): void {
  const { canvas, seed } = ctx;
  const natural = new Set<number>([G.grass, G.forest, G.sand, G.rock]);
  for (const { points, whole } of WORN_PATHS) {
    canvas.forRect(polylineBounds(points, 3), (index, x, z) => {
      const ground = canvas.ground[index] as number;
      if (canvas.blocked[index] || !(natural.has(ground) || (whole && ground === G.heath))) return;
      const { distance } = nearestOnPolyline(points, x, z);
      if (distance > 0.75 + 0.9 * valueNoise(hashInts(seed, 527), x, z, 6)) return;
      if (!whole && valueNoise(hashInts(seed, 528), x, z, 4) < 0.16) return;
      canvas.ground[index] = G.dirt;
    });
  }
}

// --- trails --------------------------------------------------------------------------------------------

function paintTrails(ctx: Ctx): void {
  const { canvas } = ctx;
  for (const trail of [...TRAILS, ...RIVER_FORDS]) {
    canvas.forRect(polylineBounds(trail.points, trail.halfWidth + 1), (index, x, z) => {
      const { distance } = nearestOnPolyline(trail.points, x, z);
      if (distance > trail.halfWidth) return;
      if (canvas.ground[index] === G.water) {
        if (trail.overWater === 'ford') canvas.ground[index] = G.ford;
        else return;
      } else {
        // Gravel path: `sand` has no blocking scatter kind, so the corridor stays open.
        canvas.ground[index] = G[trail.ground ?? 'sand'];
        ctx.mountain[index] = 0;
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
  ctx.canvas.forRect(area, (index) => {
    ctx.mountain[index] = 0;
    ctx.built[index] = 1;
  });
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
    ctx.mountain[index] = 0;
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
    ctx.canvas.forCircle(x, z, thickness / 2, (index) => {
      ctx.built[index] = 1;
    });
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
  for (const pier of PIERS) dock(ctx, pier.a, pier.b);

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
        canvas.ground[index] =
          road.id === 'cauldron_road' && fadesOut(ctx, road, x, z) ? G.ash : G.sand;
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
      } else if (road.id === 'cauldron_road' && fadesOut(ctx, road, x, z)) {
        canvas.ground[index] = G.ash;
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

/** The last metres of a road that runs out into the open: more and more gaps. */
function fadesOut(ctx: Ctx, road: Road, x: number, z: number): boolean {
  const { s } = nearestOnPolyline(road.points, x, z);
  const left = (polylineLength(road.points) - s - 3) / 24;
  return valueNoise(hashInts(ctx.seed, 523), x, z, 1.3) > left;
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
  // Kamenný stůl (dolmen) in a ring of trees and bushes. M4.18: open to the trade road in the north over 45° to each side
  // (nobody saw the gap of 26°), two standing stones as its gate, and the slab short enough to walk round.
  for (let k = 1; k < 13; k++) {
    const angle = ((-90 + 26 + (k * (360 - 52)) / 13) * Math.PI) / 180;
    const x = round2(330 + (k % 2 ? 11.8 : 10.6) * Math.cos(angle));
    const z = round2(150 + (k % 2 ? 11.8 : 10.6) * Math.sin(angle));
    const bush = k % 3 === 1;
    props.push({
      model: bush ? 'bush' : k % 3 === 0 ? 'tree_oak' : 'tree_birch',
      x,
      z,
      rotationDeg: (k * 97) % 360,
      scale: round2(bush ? 1.3 : 1.05 + 0.1 * (k % 4)),
    });
    if (!bush) disc(ctx, x, z, 0.5);
  }
  // Its two legs stand in one line with the slab: no corner behind it catches anybody.
  props.push({ model: 'standing_stone', x: 327.7, z: 150.3, rotationDeg: 8, scale: 1.2 });
  props.push({ model: 'standing_stone', x: 332.3, z: 150.3, rotationDeg: -6, scale: 1.15 });
  disc(ctx, 327.7, 150.3, 0.7);
  disc(ctx, 332.3, 150.3, 0.7);
  footprint(ctx, 'ruin_wall', rect(327.5, 149.6, 332.5, 151), 1.4);
  for (const [x, turn] of [
    [326, 14],
    [335, -10],
  ] as const) {
    props.push({ model: 'standing_stone', x, z: 141, rotationDeg: turn, scale: 1.3 });
    disc(ctx, x, 141, 0.7);
  }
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
  // Kamenná lávka: two markers at the water's edge and two on the islet show where to step in.
  const length = polylineLength(STAG_FORD.points);
  let edge = 0;
  while (lakeDistance(pointAt(STAG_FORD.points, edge).x, pointAt(STAG_FORD.points, edge).z) > 1.5)
    edge += 0.25;
  for (const [end, next] of [
    [pointAt(STAG_FORD.points, edge), pointAt(STAG_FORD.points, edge + 1)],
    [pointAt(STAG_FORD.points, length), pointAt(STAG_FORD.points, length - 1)],
    // M4.18: the same marks at the fords of the rivers.
    ...RIVER_FORDS.flatMap(({ points }) => {
      const far = polylineLength(points);
      return [
        [pointAt(points, 0), pointAt(points, 1)],
        [pointAt(points, far), pointAt(points, far - 1)],
      ] as const;
    }),
  ] as const) {
    for (const side of [-1, 1]) {
      const x = round2(end.x - side * 2.6 * (next.z - end.z));
      const z = round2(end.z + side * 2.6 * (next.x - end.x));
      props.push({ model: 'standing_stone', x, z, rotationDeg: side * 12, scale: 0.8 });
      disc(ctx, x, z, 0.5);
    }
  }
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
  // Vyhlídka na Hřebeni (M6.4: over Sedlo, where one sees the lake), and the first cairn of the way to Orlí římsa.
  rocks(
    ctx,
    [
      [814, 376, 1.3],
      [817.4, 375.2, 0.9],
      [815.4, 379, 0.75],
    ],
    'rock_small',
  );
  rocks(
    ctx,
    [
      [904, 309, 1.2],
      [905.1, 309.5, 0.8],
    ],
    'rock_small',
  );
  // Cairns along the worn path north of the massif: on the meadow, at the turn and above on the ledge.
  for (const [x, z] of [
    [955, 314.5],
    [987.5, 327.5],
    [996, 341],
  ] as const) {
    rocks(
      ctx,
      [
        [x, z, 1.25],
        [x + 1.1, z + 0.5, 0.8],
      ],
      'rock_small',
    );
  }
  // Kotelní průrva: two charred slabs lean over the way into the crater, seen from the waste.
  for (const side of [-1, 1]) {
    const { gap } = CAULDRON;
    const x = round2(CAULDRON.x + gap.x * 66 - side * gap.z * 8.8);
    const z = round2(CAULDRON.z + gap.z * 66 + side * gap.x * 8.8);
    props.push({ model: 'standing_stone', x, z, rotationDeg: 27 + side * 9, scale: 2.6 });
    disc(ctx, x, z, 1.3);
  }
  // The corner where the ridge narrows the way into Kupecká soutěska: closed, but hardly steep yet.
  rocks(ctx, [[502.6, 997.8, 1.2]], 'rock_large');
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
  // Černá Hláska on its mesa; what else stands up there: ./watch-top.
  props.push(WATCH_TOWER, ...WATCH_WALLS);
  // Pobořená brána across the trade road.
  footprint(ctx, 'fortress_wall', rect(838, 598, 846, 602), 5);
  footprint(ctx, 'fortress_wall', rect(854, 598, 862, 602), 3.6);
  props.push({ model: 'ruin_column', x: 844.5, z: 595.5, scale: 1.2 });
  disc(ctx, 844.5, 595.5, 0.7);
  props.push({ model: 'ruin_column', x: 856, z: 605, scale: 0.9 });
  disc(ctx, 856, 605, 0.6);
  // Dead trees at the foot of the crater rim (M4.17: off the floor, where the elite is fought).
  for (const [x, z] of [
    [865.5, 906],
    [929.5, 881],
    [911, 933],
  ] as const) {
    props.push({ model: 'tree_dead', x, z, rotationDeg: (x * 7) % 360, scale: 1.3 });
    disc(ctx, x, z, 0.5);
  }
}

/** M4.17: tents, fire, wagon and goods around the stone of the alder wood, on trodden ground. */
function placeAlderCamp(ctx: Ctx): void {
  const { canvas, props } = ctx;
  const { person, fire, tents, wagon, goods } = ALDER_CAMP;
  canvas.forRect(expand(ALDER_CAMP.rect, 3), (index, x, z) => {
    const ragged = 9.5 + 3 * (valueNoise(hashInts(ctx.seed, 524), x, z, 5) - 0.5);
    if (Math.hypot(x - person.x, z - person.z) > ragged) return;
    if (canvas.ground[index] === G.sand) return; // the verge of the road
    canvas.ground[index] = G.dirt;
  });
  for (const tent of tents) footprint(ctx, 'tent', tent, 2.4);
  footprint(ctx, 'wagon', wagon, 1.8);
  props.push({ model: 'campfire', x: fire.x, z: fire.z });
  disc(ctx, fire.x, fire.z, 0.6);
  goods.forEach(({ x, z, style }, k) => {
    props.push({ model: 'clutter', style, x, z, rotationDeg: 35 + 80 * k });
    disc(ctx, x, z, 0.7);
  });
}

function placeWaystones(ctx: Ctx): void {
  const { canvas, props } = ctx;
  for (const stone of WAYSTONES) {
    if (inValley(stone.x, stone.z)) continue; // Lipovec: valley exception (./index.ts).
    canvas.forCircle(stone.x, stone.z, WAYSTONE_RING_M, (index) => {
      // M6.4: the ring of `hlaska` opened eight metres of the palisade behind it.
      if (canvas.ground[index] === G.water || ctx.built[index]) return;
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
 * M4.17 §2 W3, the rule of the coast for the old land (./slope-rule): open ground closes, as rock, only where the
 * drawn ground is steep; the foot of a mountain opens where its rock is flat. Paved ground keeps its look and
 * closes only in a quad content-build refuses.
 */
function applySlopeRule(ctx: Ctx): void {
  const { canvas, heights, seed, mountain } = ctx;
  const grid = heights.walked;
  const cells = HEIGHT_SPACING_M / MAP_CELL_SIZE_M;
  const fray = [540, 541, 542, 543].map((k) => hashInts(seed, k)) as [
    number,
    number,
    number,
    number,
  ];
  const paved = new Set<number>([G.dirt, G.cobble, G.bridge, G.boardwalk, G.ford]);
  for (let j = 0; j + 1 < HEIGHT_SAMPLES; j++) {
    for (let i = 0; i + 1 < HEIGHT_SAMPLES; i++) {
      const steepest = quadSlope(grid, i, j);
      for (let r = j * cells; r < (j + 1) * cells; r++) {
        for (let c = i * cells; c < (i + 1) * cells; c++) {
          const index = r * COLS + c;
          const ground = canvas.ground[index] as number;
          const x = (c + 0.5) * MAP_CELL_SIZE_M;
          const z = (r + 0.5) * MAP_CELL_SIZE_M;
          if (ground === G.water || inValley(x, z)) continue;
          const tooSteep = steepest > MAX_WALKABLE_SLOPE;
          if (mountain[index]) {
            if (ground === G.rock && !tooSteep && slopeAt(grid, x, z) < ROCK_SLOPE) {
              canvas.blocked[index] = 0;
              // Popelný kotel: the floor is ash up to the wall.
              if (Math.hypot(x - CAULDRON.x, z - CAULDRON.z) < CAULDRON.rimOuter)
                canvas.ground[index] = G.ash;
            }
            continue;
          }
          // Gentle quads cannot hold a steep cell (the gradient is at most √2 of the steepest edge).
          if (canvas.blocked[index] || steepest < 0.2) continue;
          if (
            !tooSteep &&
            (paved.has(ground) || slopeAt(grid, x, z) + rockFray(fray, x, z, 0.1) <= WALK_SLOPE)
          )
            continue;
          canvas.blocked[index] = 1;
          canvas.ground[index] = G.rock;
        }
      }
    }
  }
}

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

/**
 * Walkable cells outside the valley that nobody can reach from the spawn become blocked. M6.4: ground that goes on over the
 * southern edge may be reached from the coast, so it is not decided here but over the whole zone (./south `blockPockets`).
 */
function blockPockets(ctx: Ctx): number {
  const { canvas } = ctx;
  const reached = new Uint8Array(canvas.blocked.length);
  for (const { x, z } of FLOOD_STARTS) floodFrom(canvas, canvas.indexAt(x, z), reached);
  const last = COLS * (canvas.rows - 1);
  for (let col = 0; col < COLS; col++) {
    if (!canvas.blocked[last + col] && !reached[last + col]) floodFrom(canvas, last + col, reached);
  }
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

const SIDES = [-1, 1, -COLS, COLS] as const;
/** One queue for every flood. */
let floodQueue = new Int32Array(0);

/** Marks every open cell connected with `start` (in `reached`, when given). */
export function floodFrom(
  canvas: Canvas,
  start: number,
  reached: Uint8Array = new Uint8Array(canvas.blocked.length),
): Uint8Array {
  if (start < 0 || canvas.blocked[start]) return reached;
  if (floodQueue.length < canvas.blocked.length) floodQueue = new Int32Array(canvas.blocked.length);
  const queue = floodQueue;
  const { blocked } = canvas;
  let head = 0;
  let tail = 0;
  queue[tail++] = start;
  reached[start] = 1;
  while (head < tail) {
    const index = queue[head++] as number;
    const col = index % COLS;
    // No closure in here: this runs for every open cell of the zone, a dozen times.
    for (let side = 0; side < 4; side++) {
      const next = index + (SIDES[side] as number);
      if ((side === 0 && col === 0) || (side === 1 && col === COLS - 1)) continue;
      if (next < 0 || next >= blocked.length || reached[next] || blocked[next]) continue;
      reached[next] = 1;
      queue[tail++] = next;
    }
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

export type { PropSpec } from './prop-spec';
export { clamp01, smoothstep };
export { BIOME_WARP_FINE_M, BIOME_WARP_M, biomeAtPoint, warpedBiomeAt } from './regions';
