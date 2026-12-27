/**
 * M6.3 heights of the zone with the southern coast (docs/milestones/M6.3.md §4.1–4.2, ADR 0052), M6.4 over its whole width
 * and without a seam (docs/milestones/M6.4.md §3.3): 257 × 513 samples every 4 m (P1). Rows 0–256 are the samples of the old
 * land. Rows 257–512 are the coast and the sea, built in this order:
 *
 * the old land runs out under the coast (`regionBase` plus what the roads and hills did to its last row) into the level of
 * the slice → river → settlements → roads → lighthouse rock → beach, cliffs and sea bed → Hraniční vrchy and the mountains
 * of the two edges → Stříbrný pád → plateau, quay and piers → the bottom of the sea that falls dry (./tide)
 * → beds of the salt pans and the drift round the wreck.
 *
 * Every clamp is a cone gentler than `OPEN_QUAD_SLOPE`, so open land stays walkable; what is
 * steeper (hills, cliffs, lighthouse rock, quay) is blocked by the slope rule.
 */
import { HEIGHT_FIELD_OFFSET_M, HEIGHT_FIELD_SCALE } from '@ronnage/content-schema';
import {
  distanceToRect,
  expand,
  lerp,
  nearestOnPolyline,
  pointAt,
  polylineBounds,
  polylineLength,
  smoothstep,
} from './canvas';
import {
  gradeLimitBelow,
  HEIGHT_SAMPLES,
  HEIGHT_SPACING_M,
  profileAt,
  quantise,
  regionBase,
  type HeightResult,
  type Profile,
} from './heights';
import { eastBorder, borderHillAdd, westBorder } from './border-hills';
import { EAST_TERRACES, eastLevel, eastSteps } from './east';
import { rect, type Point } from './layout';
import { PASS_ROADS_SOUTH } from './pass-roads';
import { fbm, hashInts, valueNoise } from './random';
import {
  BEACON_ROCK,
  HILLS,
  SILVER_FALLS,
  SOUTH_ROADS,
  SOUTH_WAYSTONES,
  SOUTH_Z0,
  ZONE_DEPTH_M,
  ZONE_HEIGHT_ROWS,
  ZONE_WIDTH_M,
} from './south-layout';
import { southSeed, type SouthShape } from './south-shape';
import {
  PIER_DECK_M,
  PIER_END_Z,
  PIERS_X,
  QUAY_EDGE_Z,
  RIVER_BRIDGE,
  SUBURB,
  TOWN_PLATEAU_M,
} from './south-town';
import type { HeightSamples, SouthRoad } from './south-types';
import { tideBed } from './tide';
import { TIDE_Z0 } from './tide-layout';
import type { TideShape } from './tide-shape';
import { WEST_TERRACES, westBed, westLevel } from './west';
import { PASS_CUT_M, RIM } from './world-layout';

export function heightSamples(cols: number, rows: number, samples: Uint16Array): HeightSamples {
  const get = (i: number, j: number) =>
    (samples[j * cols + i] as number) / HEIGHT_FIELD_SCALE - HEIGHT_FIELD_OFFSET_M;
  return {
    cols,
    rows,
    samples,
    get,
    at(x, z) {
      const fx = Math.min(Math.max(x / HEIGHT_SPACING_M, 0), cols - 1);
      const fz = Math.min(Math.max(z / HEIGHT_SPACING_M, 0), rows - 1);
      const i = Math.min(Math.floor(fx), cols - 2);
      const j = Math.min(Math.floor(fz), rows - 2);
      const top = lerp(get(i, j), get(i + 1, j), fx - i);
      return lerp(top, lerp(get(i, j + 1), get(i + 1, j + 1), fx - i), fz - j);
    },
  };
}

/** Steepness of the quad (i, j): largest edge difference over the spacing (as `quadSlope`). */
export function sampleSlope(field: HeightSamples, i: number, j: number): number {
  const h00 = field.get(i, j);
  const h10 = field.get(i + 1, j);
  const h01 = field.get(i, j + 1);
  const h11 = field.get(i + 1, j + 1);
  return (
    Math.max(Math.abs(h10 - h00), Math.abs(h01 - h00), Math.abs(h11 - h10), Math.abs(h11 - h01)) /
    HEIGHT_SPACING_M
  );
}

/** The road from Kupecká soutěska falls evenly and lies on the level of the town from this z on. */
const PASS_FOOT_Z = 1221;
/** A pass road never falls faster than this south of z 1024: where the land drops faster it lies on a low bank. */
const PASS_FALL = 0.078;
/**
 * The coast takes over from the old land within this distance of z 1024 (m), by slice: long enough that the way down from
 * the ash country stays a slope one walks. The old regions end after 110 m; beyond `OLD_LAND_M` their level goes on as it is there.
 */
const JOIN_M = { west: 140, vale: 116, east: 144 } as const;
const OLD_LAND_M = 92;
/** Half width of the blend between two slices (m). */
const SLICE_BLEND_M = 48;

/** Land at the shore (m): the client draws the sea 0.15 m below its lowest shore = −1.0 m. */
const SHORE_M = -0.85;
const BEACH_SLOPE = 0.11;
const SEA_BED_SLOPE = 0.14;
const SEA_BED_M = -6;
/** Bank level of the river from the bridge downwards, and the depth of its bed. */
const RIVER_BANK_M = 0.35;
const RIVER_DEPTH_M = 0.55;
const RIVER_MOUTH_DEPTH_M = 1.6;
/** Flat core of a road (covers every quad its band touches) and the reach of its cone. */
const ROAD_CORE_M = 8.5;
const ROAD_REACH_M = 70;
const PASS_REACH_M = 120;
/** Reach of a cut at z 1024, equal to that of the old land (`PASS_CUT_M`), and the way over which it widens (m). */
const CUT_WIDENS_M = 60;
/** The land inside the walls (and 6 m around them) is exactly the plateau. */
const PLATEAU = rect(430, 1226, 622, QUAY_EDGE_Z);
const PLATEAU_REACH_M = 110;

/** Pulls `h` towards `target`: exact within `core`, then a cone of `slope`, fading out at `reach`. */
function pull(
  h: number,
  target: number,
  d: number,
  core: number,
  reach: number,
  slope: number,
): number {
  if (d <= core) return target;
  if (d >= reach) return h;
  const room = slope * (d - core);
  const clamped = Math.min(Math.max(h, target - room), target + room);
  const fade = core + (reach - core) * 0.45;
  return d <= fade ? clamped : lerp(clamped, h, smoothstep((d - fade) / (reach - fade)));
}

/** Raw heights (m) of the coast: rows j ≥ `HEIGHT_SAMPLES` of the zone field. */
class CoastGrid {
  readonly h = new Float64Array(HEIGHT_SAMPLES * ZONE_HEIGHT_ROWS);

  forBox(
    area: { x0: number; z0: number; x1: number; z1: number },
    fn: (index: number, x: number, z: number) => void,
  ): void {
    const i0 = Math.max(0, Math.floor(area.x0 / HEIGHT_SPACING_M));
    const i1 = Math.min(HEIGHT_SAMPLES - 1, Math.ceil(area.x1 / HEIGHT_SPACING_M));
    const j0 = Math.max(HEIGHT_SAMPLES, Math.floor(area.z0 / HEIGHT_SPACING_M));
    const j1 = Math.min(ZONE_HEIGHT_ROWS - 1, Math.ceil(area.z1 / HEIGHT_SPACING_M));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        fn(j * HEIGHT_SAMPLES + i, i * HEIGHT_SPACING_M, j * HEIGHT_SPACING_M);
      }
    }
  }

  /** `fn` returns the new height of every sample of the area. */
  map(
    area: { x0: number; z0: number; x1: number; z1: number },
    fn: (h: number, x: number, z: number) => number,
  ): void {
    this.forBox(area, (index, x, z) => {
      this.h[index] = fn(this.h[index] as number, x, z);
    });
  }

  at(x: number, z: number): number {
    const fx = Math.min(Math.max(x / HEIGHT_SPACING_M, 0), HEIGHT_SAMPLES - 1);
    const fz = Math.min(Math.max(z / HEIGHT_SPACING_M, HEIGHT_SAMPLES), ZONE_HEIGHT_ROWS - 1);
    const i = Math.min(Math.floor(fx), HEIGHT_SAMPLES - 2);
    const j = Math.min(Math.floor(fz), ZONE_HEIGHT_ROWS - 2);
    const at = (di: number, dj: number) => this.h[(j + dj) * HEIGHT_SAMPLES + i + di] as number;
    const top = lerp(at(0, 0), at(1, 0), fx - i);
    return lerp(top, lerp(at(0, 1), at(1, 1), fx - i), fz - j);
  }
}

const COAST_AREA = rect(0, SOUTH_Z0, ZONE_WIDTH_M, ZONE_DEPTH_M);
const around = (x: number, z: number, r: number) => rect(x - r, z - r, x + r, z + r);

export function buildZoneHeights(
  north: HeightResult,
  seed: number,
  shape: SouthShape,
  /** Null = the bed of the sea before P1 (./solid-testing). */
  tide: TideShape | null,
): HeightSamples {
  const cols = HEIGHT_SAMPLES;
  const rows = ZONE_HEIGHT_ROWS;
  const samples = new Uint16Array(cols * rows);
  samples.set(north.samples);
  const old = heightSamples(cols, HEIGHT_SAMPLES, north.samples);

  const grid = new CoastGrid();
  baseLand(grid, old, seed);
  const cutBed = carveRiver(grid, shape);
  levelSettlements(grid, seed);
  carveRoads(grid, old);
  raiseBeaconRock(grid);
  cutBed();
  shapeShore(grid, shape);
  raiseMountains(grid, seed, shape);
  raiseFalls(grid, seed);
  buildHarbour(grid);
  if (tide)
    grid.map(rect(0, TIDE_Z0, ZONE_WIDTH_M, ZONE_DEPTH_M), (h, x, z) =>
      tideBed(tide, h, x, z, -shape.coastDistance(x, z)),
    );
  // Behind the tide: the sand piled against the Bludice stays.
  grid.map(COAST_AREA, westBed);
  for (let k = HEIGHT_SAMPLES * cols; k < samples.length; k++) {
    samples[k] = quantise(grid.h[k] as number);
  }
  return heightSamples(cols, rows, samples);
}

/** Level of the meadows of Kotvín: rolling farmland that sinks to the sea, with a few named hills. */
function valeLevel(x: number, z: number, seed: number): number {
  const rolling = 0.8 + 5.4 * fbm(southSeed(seed, 11), x, z, 150);
  const apron = 5.5 * (1 - smoothstep((z - 1036) / 160));
  let h = rolling * lerp(1, 0.42, smoothstep((z - 1220) / 150)) + apron;
  for (const hill of HILLS) {
    const t = Math.hypot(x - hill.x, z - hill.z) / hill.radius;
    if (t < 1) h += (hill.height * (1 + Math.cos(Math.PI * t))) / 2;
  }
  return h;
}

/**
 * 1. The land of the three slices, blended over ~100 m, and the old land that runs out under it: its own level goes on
 * south of z 1024, with what its roads and stones did to its last row, and gives way to the coast.
 */
function baseLand(grid: CoastGrid, old: HeightSamples, seed: number): void {
  const edge = SOUTH_Z0;
  const left = Array.from({ length: HEIGHT_SAMPLES }, (_, i) => {
    const x = i * HEIGHT_SPACING_M;
    const last = HEIGHT_SAMPLES - 1;
    // Without the hills: they are raised at the end, on both sides of the line.
    return (
      old.get(i, last) - borderHillAdd(x, edge, seed) - rimAt(x, old) - regionBase(x, edge, seed)
    );
  });
  grid.map(COAST_AREA, (_h, x, z) => {
    const west = 1 - smoothstep((x - westBorder(z, seed) + SLICE_BLEND_M) / (2 * SLICE_BLEND_M));
    const east = smoothstep((x - eastBorder(z, seed) + SLICE_BLEND_M) / (2 * SLICE_BLEND_M));
    const vale = 1 - west - east;
    const coast =
      (west > 0 ? west * westLevel(x, z, seed) : 0) +
      (vale > 0 ? vale * valeLevel(x, z, seed) : 0) +
      (east > 0 ? east * eastLevel(x, z, seed) : 0);
    const join = west * JOIN_M.west + vale * JOIN_M.vale + east * JOIN_M.east;
    const t = smoothstep((z - edge) / join);
    if (t >= 1) return coast;
    const rest =
      (left[Math.round(x / HEIGHT_SPACING_M)] as number) * (1 - smoothstep((z - edge) / 56));
    return lerp(regionBase(x, Math.min(z, edge + OLD_LAND_M), seed) + rest, coast, t);
  });
}

/**
 * 4. Stříbrnice: falls to the town, then runs level with the meadows into the bay. Returns the cut of
 * its bed, to be repeated after the cones of the town and the roads have pulled at the land.
 */
function carveRiver(grid: CoastGrid, shape: SouthShape): () => void {
  const step = 0.01;
  const values: number[] = [];
  let low = Infinity;
  const area = rect(540, SOUTH_Z0, 740, 1450);
  // The old land stands high beside the falls: the sides of the valley climb faster there, or its rim is a cliff.
  const sides = (z: number) => 0.09 + 0.13 * (1 - smoothstep((z - 1080) / 64));
  // Bank level by course share t: monotone along the bed, from the pool of the falls to the sea.
  const bed: number[][] = Array.from({ length: Math.round(1 / step) + 1 }, () => []);
  grid.forBox(area, (index, x, z) => {
    const { distance, half, t } = shape.river(x, z);
    if (distance <= half + 3) bed[Math.round(t / step)]?.push(grid.h[index] as number);
  });
  for (const heights of bed) {
    const mean = heights.reduce((sum, h) => sum + h, 0) / Math.max(1, heights.length);
    if (heights.length > 0) low = Math.min(low, mean);
    values.push(low);
  }
  for (let k = 0; k < values.length; k++) {
    const t = k * step;
    const calm = smoothstep((t - 0.3) / 0.2);
    const level = lerp(values[k] as number, RIVER_BANK_M, calm);
    values[k] = lerp(level, SHORE_M, smoothstep((t - 0.72) / 0.28));
  }
  const course = 380;
  const limited = gradeLimitBelow(values, step * course, 0.06);
  const profile: Profile = { step, values: limited };
  grid.map(area, (h, x, z) => {
    // The last row of the old land knows nothing of the river: its valley opens behind the fall.
    const opens = smoothstep((z - SOUTH_Z0 - 6) / 34);
    const { distance, half, t } = shape.river(x, z);
    const near = pull(h, profileAt(profile, t), distance, half + 2, 80, sides(z));
    // On the inside of a bend the nearest point of the river jumps, and so did the land: a step in the
    // middle of a meadow. Away from the banks the level is the mean over a stretch of the course.
    const blend = smoothstep((distance - half - 6) / 14);
    if (blend === 0) return lerp(h, near, opens);
    let sum = 0;
    for (let k = -4; k <= 4; k++) {
      const other = shape.river(x, z + 6 * k);
      sum += pull(h, profileAt(profile, other.t), distance, half + 2, 80, sides(z));
    }
    return lerp(h, lerp(near, sum / 9, blend), opens);
  });
  const cut = () =>
    grid.map(area, (h, x, z) => {
      const { distance, half, t } = shape.river(x, z);
      // Under the stone bridge the samples of its deck stay at bank level (figures walk on the
      // field); right beside it the bed is cut again, so the water reaches both faces.
      if (distance > half || (z > RIVER_BRIDGE.z0 - 1 && z < RIVER_BRIDGE.z1 + 1)) return h;
      // Below the bridge it sinks under the sea level, so the tide water reaches the town.
      // Only its middle: a deep edge would drag the bank, and with it the water level, down.
      const tide = smoothstep((t - 0.7) / 0.16) * smoothstep((half - distance) / 3.5);
      const depth = lerp(RIVER_DEPTH_M, RIVER_MOUTH_DEPTH_M, tide);
      return Math.min(h, profileAt(profile, t) - depth);
    });
  cut();
  return cut;
}

/** 5. The plateau of the town and the gentle terrace of Zářečí (0.8 ± 0.2 m). */
function levelSettlements(grid: CoastGrid, seed: number): void {
  grid.map(COAST_AREA, (h, x, z) =>
    pull(h, TOWN_PLATEAU_M, distanceToRect(PLATEAU, x, z), 2, PLATEAU_REACH_M, 0.055),
  );
  grid.map(COAST_AREA, (h, x, z) => {
    const level = 0.8 + 0.4 * (valueNoise(southSeed(seed, 12), x, z, 26) - 0.5);
    return pull(h, level, distanceToRect(SUBURB, x, z), 0, 46, 0.07);
  });
  for (const { area, level, core, reach } of [...WEST_TERRACES, ...EAST_TERRACES]) {
    grid.map(expand(area, reach), (h, x, z) =>
      pull(h, level, distanceToRect(area, x, z), core, reach, 0.08),
    );
  }
  for (const { id, x: cx, z: cz } of SOUTH_WAYSTONES) {
    // The mound of Brodec and the outermost dune have their own level (./tide-shape).
    if (id === 'kotvin' || cz >= TIDE_Z0) continue;
    const level = grid.at(cx, cz);
    grid.map(around(cx, cz, 60), (h, x, z) =>
      pull(h, level, Math.hypot(x - cx, z - cz), 9, 60, 0.08),
    );
  }
}

/** 4. Roads, cut into the land (grade ≤ 0.08): those through the hills start at the level the old land gives them. */
function carveRoads(grid: CoastGrid, old: HeightSamples): void {
  const harbour = PASS_ROADS_SOUTH[0] as SouthRoad;
  const last = HEIGHT_SAMPLES - 1;
  // The pass roads again at the end: the cones of their side roads may not bend their even grade, nor they
  // that of the way up from Zářečí.
  const again = [
    ...PASS_ROADS_SOUTH.slice(1),
    ...SOUTH_ROADS.filter(({ id }) => id === 'cliff_road'),
  ];
  for (const [round, { id, points }] of [...SOUTH_ROADS, ...again, harbour].entries()) {
    // The second time only behind the pass: beside z 1024 one cut must do, as in the old land.
    const second = round >= SOUTH_ROADS.length;
    const first = points[0] as Point;
    const pass = first.z === SOUTH_Z0;
    const level = pass ? old.at(first.x, last * HEIGHT_SPACING_M) : 0;
    const step = 2;
    const length = polylineLength(points);
    const raw: number[] = [];
    for (let s = 0; s <= length + step; s += step) {
      const p = pointAt(points, Math.min(length, s));
      // The bridge deck lies at bank level, not in the bed.
      const h = grid.at(p.x, p.z);
      raw.push(p.x > RIVER_BRIDGE.x0 && p.x < RIVER_BRIDGE.x1 ? RIVER_BANK_M : h);
    }
    if (pass) raw[0] = level;
    const profile: Profile = {
      step,
      values: gradeLimitBelow(raw, step, pass ? 0.08 : 0.07).map((h, k) =>
        pass ? Math.max(h, level - PASS_FALL * k * step) : h,
      ),
    };
    const even = id === harbour.id;
    const wide = even ? PASS_REACH_M : ROAD_REACH_M;
    grid.map(polylineBounds(points, wide), (h, x, z) => {
      const { distance, s } = nearestOnPolyline(points, x, z);
      // The road to the port runs south: its level by z alone has no jump where the line bends.
      const target = even
        ? Math.max(
            TOWN_PLATEAU_M,
            lerp(level, TOWN_PLATEAU_M, (z - SOUTH_Z0) / (PASS_FOOT_Z - SOUTH_Z0)),
          )
        : profileAt(profile, s);
      if (!pass) return pull(h, target, distance, ROAD_CORE_M, wide, 0.07);
      // At z 1024 the cut is the one of the old land, then it opens into the land.
      const t = smoothstep((z - SOUTH_Z0) / CUT_WIDENS_M);
      const cut = pull(
        h,
        target,
        distance,
        ROAD_CORE_M,
        lerp(PASS_CUT_M, wide, t),
        lerp(0.08, even ? 0.06 : 0.07, t),
      );
      return second ? lerp(h, cut, smoothstep((z - SOUTH_Z0 - 12) / 100)) : cut;
    });
  }
}

/** 4. The rock of Vraní oko: a flat top, a gentle climb from the land, cliffs to the sea. */
function raiseBeaconRock(grid: CoastGrid): void {
  const { x: cx, z: cz, flat, height, fall } = BEACON_ROCK;
  grid.map(around(cx, cz, flat + height / fall + 4), (h, x, z) => {
    const d = Math.max(0, Math.hypot(x - cx, z - cz) - flat);
    return d === 0 ? height : Math.max(h, height - fall * d);
  });
}

/** 3. Beach (6–14 m of sand), shore and sea bed; the lighthouse rock and Vraní útesy drop steeply instead. */
function shapeShore(grid: CoastGrid, shape: SouthShape): void {
  grid.map(rect(0, 1370, ZONE_WIDTH_M, ZONE_DEPTH_M), (h, x, z) => {
    const d = shape.coastDistance(x, z);
    if (d <= 0) return Math.min(h, Math.max(SEA_BED_M, SHORE_M + SEA_BED_SLOPE * d));
    const { x: cx, z: cz } = BEACON_ROCK;
    const rock = 1 - smoothstep((Math.hypot(x - cx, z - cz - 8) - 20) / 20);
    const cliffs = smoothstep((x - 752) / 40);
    return Math.min(h, SHORE_M + lerp(BEACH_SLOPE, 1.4, Math.max(rock, cliffs)) * d);
  });
}

/** Height (m) of the rim of the old land in its last row, at its western and eastern end (the hills not counted). */
function rimAt(x: number, old: HeightSamples): number {
  const side = Math.min(x, ZONE_WIDTH_M - x);
  if (side >= RIM_FOOT_M) return 0;
  const foot = x < ZONE_WIDTH_M / 2 ? RIM_FOOT_M : ZONE_WIDTH_M - RIM_FOOT_M;
  return old.at(x, SOUTH_Z0) - old.at(foot, SOUTH_Z0);
}
/** The rim of the edges reaches this far into the last row of the old land (m). */
const RIM_FOOT_M = 44;

/** 2. Hraniční vrchy (one function on both sides of z 1024) and the mountains of the edges, down to the sea as capes. */
function raiseMountains(grid: CoastGrid, seed: number, shape: SouthShape): void {
  const s = (k: number) => southSeed(seed, k);
  grid.map(COAST_AREA, (h, x, z) => {
    const depth = shape.rim(x, z);
    let rise = 0;
    if (depth > -10) {
      const shore = shape.coastDistance(x, z);
      const ridged = 1 - Math.abs(2 * fbm(s(14), x, z, 46) - 1);
      const wild = 30 + 30 * ridged * ridged + 12 * (valueNoise(s(15), x, z, 15) - 0.5);
      // At z 1024 the rim of the old land (./heights `raiseMountains`).
      const same = lerp(RIM.rise[0], RIM.rise[1], fbm(hashInts(seed, 72), x, z, 70));
      const mass = lerp(same, wild, smoothstep((z - SOUTH_Z0) / 50));
      const cape = shore <= 0 ? 0 : 0.35 + 0.65 * smoothstep((shore - 6) / 90);
      rise = mass * smoothstep((depth + 10) / 30) * cape * smoothstep(shore / 10);
    }
    return h + rise + borderHillAdd(x, z, seed) + eastSteps(x, z, seed);
  });
}

/** Crest of the cliff over the lip of the fall (m), and the slope of the stream above it. */
const FALLS_CREST_M = 3.2;
const FALLS_STREAM_SLOPE = 0.6;
/** The lip lies this far north of the foot (one step of the height grid, so the cliff is steep). */
const FALLS_LIP_BACK_M = 4;

/**
 * Stříbrný pád: a cliff behind the pool and a notch in its crest. The stream comes down a gully that
 * bends to the east, so from the pool one sees where the water comes from.
 */
function raiseFalls(grid: CoastGrid, seed: number): void {
  const { x: cx, z: cz, height, poolRadius } = SILVER_FALLS;
  const foot = grid.at(cx, cz + poolRadius + 6);
  const lipZ = cz - FALLS_LIP_BACK_M;
  grid.map(rect(cx - 32, SOUTH_Z0 + 8, cx + 32, cz + 2 * poolRadius), (h, x, z) => {
    const side = 1 - smoothstep((Math.abs(x - cx) - 12) / 18);
    if (z > cz - 1) {
      const pool = 1 - smoothstep((Math.hypot(x - cx, z - cz - 6) - poolRadius) / 8);
      return lerp(h, Math.min(h, foot), pool);
    }
    const crest =
      foot + height + FALLS_CREST_M + 2.4 * (valueNoise(southSeed(seed, 44), x, z, 9) - 0.4);
    const cliff = lerp(h, Math.max(h, z > lipZ ? foot : crest), side);
    const up = lipZ - z;
    const middle = cx + 4 * smoothstep((up - 4) / 8);
    const bed = foot + height - 0.4 + FALLS_STREAM_SLOPE * Math.max(0, up);
    const off = Math.abs(x - middle);
    const bank = bed + 0.3 * off + 0.35 * Math.max(0, off - 4);
    // The gully runs out where the ridge itself is steep.
    return lerp(Math.min(cliff, bank), cliff, smoothstep((up - 14) / 6));
  });
}

/** Bed of the harbour beside the quay and the piers (m). */
const HARBOUR_BED_M = -4;

/** 5, 7, 8. Exact heights of the town: plateau, quay edge and the ramps and decks of the piers. */
function buildHarbour(grid: CoastGrid): void {
  grid.map(rect(432, 1228, 620, QUAY_EDGE_Z), () => TOWN_PLATEAU_M);
  grid.map(rect(436, QUAY_EDGE_Z + 4, 616, ZONE_DEPTH_M), (h, x, z) => {
    for (const pier of PIERS_X) {
      // The bed falls away right behind the end wall, or a slab of ground shows past the planks.
      if (Math.abs(x - pier) > HEIGHT_SPACING_M || z > PIER_END_Z) continue;
      return Math.max(PIER_DECK_M, TOWN_PLATEAU_M - 0.15 * (z - QUAY_EDGE_Z));
    }
    // Dredged beside the masonry: a shallow bed shows through the clear water as pale wedges.
    const beside =
      z <= QUAY_EDGE_Z + 2 * HEIGHT_SPACING_M ||
      (z <= PIER_END_Z + HEIGHT_SPACING_M &&
        PIERS_X.some((pier) => Math.abs(x - pier) <= 2 * HEIGHT_SPACING_M));
    return Math.min(beside ? HARBOUR_BED_M : -1.8, h);
  });
}
