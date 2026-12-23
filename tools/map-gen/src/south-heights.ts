/**
 * M6.3 heights of the zone with the southern coast (docs/milestones/M6.3.md §4.1–4.2, ADR 0052):
 * 257 × 385 samples every 4 m. Rows 0–256 are the quantised samples of the frozen north block; only
 * samples at z ≥ `PASS_HEIGHT_Z0` in the corridor of the open pass are lowered (never raised). Rows
 * 257–384 are the coast, built in this order:
 *
 * rolling base with hills → river → town and suburb → roads (the pass road falls on one even grade
 * and its fan carries the land) → lighthouse rock → beach and sea bed → closed slices and the
 * southern face of the rim → Stříbrný pád → plateau, quay and piers.
 *
 * Every clamp is a cone gentler than `OPEN_QUAD_SLOPE`, so open land stays walkable; what is
 * steeper (rim, capes, river cliff, lighthouse rock, quay) is blocked by the slope rule.
 */
import {
  HEIGHT_FIELD_OFFSET_M,
  HEIGHT_FIELD_SCALE,
  MAP_CELL_SIZE_M,
} from '@ronnage/content-schema';
import {
  type Canvas,
  clamp01,
  COLS,
  distanceToRect,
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
  type HeightResult,
  type Profile,
} from './heights';
import { rect } from './layout';
import { fbm, valueNoise } from './random';
import {
  BEACON_ROCK,
  HILLS,
  LANDSLIDE_Z,
  OPEN_QUAD_SLOPE,
  PASS_CORRIDOR_M,
  PASS_HEIGHT_Z0,
  PASS_ROAD,
  SCARP_WIDTH_M,
  SILVER_FALLS,
  SOUTH_ROADS,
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

/** Height samples of the whole zone (row-major, `cols` × `rows`, every 4 m). */
export interface HeightSamples {
  readonly cols: number;
  readonly rows: number;
  /** Quantised samples (the PNG contents). */
  readonly samples: Uint16Array;
  /** Height (m) of sample (i, j), read back from the quantised value. */
  get(i: number, j: number): number;
  /** Bilinear height at (x, z), clamped to the field. */
  at(x: number, z: number): number;
}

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

/** Fall of the pass road: from the old valley floor to the gate on one even grade (≤ 0.08). */
const PASS_GRADE = 0.0765;
/** Half width (m) of the level floor of the cutting: road, verges and a little room beside them. */
export const PASS_FLOOR_M = 7;
/**
 * Side of the cutting (§4.1 rule 3): level on the floor, 65 m at 28 m = the crest of the old rim. The
 * floor is 2 m wider on each side than first planned: on the 4 m grid 5 m left less than a road.
 */
export const passWall = (d: number): number => {
  const out = d - PASS_FLOOR_M;
  return out <= 0 ? 0 : 1.2 * out + 0.09 * out * out;
};

/** The shoulders south of the rim open wider than the cutting itself. */
const softShoulder = (d: number): number => {
  const out = d - PASS_FLOOR_M;
  return out <= 0 ? 0 : 0.7 * out + 0.03 * out * out;
};

/**
 * Two or three ledges in the southern face: shelves of a few metres between steep steps, tilted and
 * broken by noise, so the rim is no curtain. Only what is clearly above the land takes part.
 */
function ledged(
  ridge: number,
  land: number,
  s: (k: number) => number,
  x: number,
  z: number,
): number {
  const above = ridge - land;
  if (above < 6) return ridge;
  const step = 15 + 8 * valueNoise(s(37), x, 0, 74);
  const tilt = 9 * (valueNoise(s(38), x, z, 47) - 0.5) + 4 * (valueNoise(s(39), x, z, 15) - 0.5);
  const q = (above + tilt) / step;
  const floor = Math.floor(q);
  const shelf = (floor + smoothstep((q - floor - 0.46) / 0.5)) * step - tilt;
  return land + lerp(above, shelf, 0.78 * smoothstep((above - 6) / 10));
}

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

/**
 * Cells that were walkable stay walkable, so the corridor may not make their quads steep: lowers the
 * higher sample of every such quad edge until it is ≤ `OPEN_QUAD_SLOPE` (z ≥ `PASS_HEIGHT_Z0` only,
 * never raises anything).
 */
function easeOpenQuads(samples: Uint16Array, cols: number, northCanvas: Canvas): void {
  const j0 = PASS_HEIGHT_Z0 / HEIGHT_SPACING_M;
  const step = Math.floor(OPEN_QUAD_SLOPE * HEIGHT_SPACING_M * HEIGHT_FIELD_SCALE);
  const cells = HEIGHT_SPACING_M / MAP_CELL_SIZE_M;
  const open: [number, number][] = [];
  for (let j = j0 - 1; j + 1 < HEIGHT_SAMPLES; j++) {
    for (let i = 0; i + 1 < cols; i++) {
      if (nearestOnPolyline(PASS_ROAD.points, i * 4 + 2, j * 4 + 2).distance > PASS_CORRIDOR_M + 4)
        continue;
      let walkable = false;
      for (let k = 0; k < cells * cells && !walkable; k++) {
        const c = i * cells + (k % cells);
        const r = j * cells + Math.floor(k / cells);
        walkable = northCanvas.blocked[r * COLS + c] === 0;
      }
      if (walkable) open.push([i, j]);
    }
  }
  for (let pass = 0, changed = true; changed && pass < 64; pass++) {
    changed = false;
    const ease = (a: number, b: number) => {
      const ha = samples[a] as number;
      const hb = samples[b] as number;
      const high = ha > hb ? a : b;
      const low = Math.min(ha, hb);
      if (Math.abs(ha - hb) <= step || high < j0 * cols) return;
      samples[high] = low + step;
      changed = true;
    };
    for (const [i, j] of open) {
      const at = j * cols + i;
      ease(at, at + 1);
      ease(at, at + cols);
      ease(at + 1, at + cols + 1);
      ease(at + cols, at + cols + 1);
    }
  }
}

/** Level of the pass road at z ≥ `PASS_HEIGHT_Z0` (it ends on the plateau in the gate). */
function passLevel(old: HeightSamples): (z: number) => number {
  const length = polylineLength(PASS_ROAD.points);
  let x0 = 0;
  for (let s = 0; s <= length; s += 0.5) {
    const p = pointAt(PASS_ROAD.points, s);
    x0 = p.x;
    if (p.z >= PASS_HEIGHT_Z0) break;
  }
  const top = old.at(x0, PASS_HEIGHT_Z0);
  return (z) => Math.max(TOWN_PLATEAU_M, top - PASS_GRADE * (z - PASS_HEIGHT_Z0));
}

export function buildZoneHeights(
  north: HeightResult,
  northCanvas: Canvas,
  seed: number,
  shape: SouthShape,
): HeightSamples {
  const cols = HEIGHT_SAMPLES;
  const rows = ZONE_HEIGHT_ROWS;
  const samples = new Uint16Array(cols * rows);
  samples.set(north.samples);
  const old = heightSamples(cols, HEIGHT_SAMPLES, north.samples);
  const road = passLevel(old);
  const passDistance = (x: number, z: number) => nearestOnPolyline(PASS_ROAD.points, x, z).distance;

  // The corridor through the old rim: only lowered.
  for (let j = Math.ceil(PASS_HEIGHT_Z0 / HEIGHT_SPACING_M); j < HEIGHT_SAMPLES; j++) {
    for (let i = 0; i < cols; i++) {
      const z = j * HEIGHT_SPACING_M;
      const d = passDistance(i * HEIGHT_SPACING_M, z);
      if (d > PASS_CORRIDOR_M) continue;
      const h = Math.min(old.get(i, j), road(z) + passWall(d));
      samples[j * cols + i] = Math.min(samples[j * cols + i] as number, quantise(h));
    }
  }
  easeOpenQuads(samples, cols, northCanvas);

  const grid = new CoastGrid();
  baseLand(grid, seed);
  const cutBed = carveRiver(grid, shape);
  levelSettlements(grid, seed);
  carveRoads(grid, road);
  raiseBeaconRock(grid);
  cutBed();
  shapeShore(grid, shape);
  raiseMountains(grid, old, seed, shape, road, passDistance);
  raiseFalls(grid, seed);
  buildHarbour(grid);
  for (let k = HEIGHT_SAMPLES * cols; k < samples.length; k++) {
    samples[k] = quantise(grid.h[k] as number);
  }
  return heightSamples(cols, rows, samples);
}

/** 1. Rolling farmland that sinks from the foot of the ridge to the sea, with a few named hills. */
function baseLand(grid: CoastGrid, seed: number): void {
  grid.map(COAST_AREA, (_h, x, z) => {
    const rolling = 0.8 + 5.4 * fbm(southSeed(seed, 11), x, z, 150);
    const apron = 5.5 * (1 - smoothstep((z - 1036) / 160));
    let h = rolling * lerp(1, 0.42, smoothstep((z - 1220) / 150)) + apron;
    for (const hill of HILLS) {
      const t = Math.hypot(x - hill.x, z - hill.z) / hill.radius;
      if (t < 1) h += (hill.height * (1 + Math.cos(Math.PI * t))) / 2;
    }
    return h;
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
    const { distance, half, t } = shape.river(x, z);
    const near = pull(h, profileAt(profile, t), distance, half + 2, 80, 0.09);
    // On the inside of a bend the nearest point of the river jumps, and so did the land: a step in the
    // middle of a meadow. Away from the banks the level is the mean over a stretch of the course.
    const blend = smoothstep((distance - half - 6) / 14);
    if (blend === 0) return near;
    let sum = 0;
    for (let k = -4; k <= 4; k++) {
      const other = shape.river(x, z + 6 * k);
      sum += pull(h, profileAt(profile, other.t), distance, half + 2, 80, 0.09);
    }
    return lerp(near, sum / 9, blend);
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
}

/** 4. Roads: the pass road on its even grade, the others cut into the land (grade ≤ 0.07). */
function carveRoads(grid: CoastGrid, passRoad: (z: number) => number): void {
  // The pass road again at the end: the cones of its side roads may not bend its even grade.
  for (const { id, points } of [...SOUTH_ROADS, PASS_ROAD]) {
    const pass = id === PASS_ROAD.id;
    const step = 2;
    const length = polylineLength(points);
    const raw: number[] = [];
    for (let s = 0; s <= length + step; s += step) {
      const p = pointAt(points, Math.min(length, s));
      // The bridge deck lies at bank level, not in the bed.
      const h = grid.at(p.x, p.z);
      raw.push(p.x > RIVER_BRIDGE.x0 && p.x < RIVER_BRIDGE.x1 ? RIVER_BANK_M : h);
    }
    const profile: Profile = { step, values: pass ? raw : gradeLimitBelow(raw, step, 0.07) };
    const reach = pass ? PASS_REACH_M : ROAD_REACH_M;
    grid.map(polylineBounds(points, reach), (h, x, z) => {
      const { distance, s } = nearestOnPolyline(points, x, z);
      // The pass road runs south: its level by z alone has no jump where the line bends.
      const target = pass ? passRoad(Math.max(z, PASS_HEIGHT_Z0)) : profileAt(profile, s);
      return pull(h, target, distance, ROAD_CORE_M, reach, pass ? 0.06 : 0.07);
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

/** 3. Beach (6–14 m of sand), shore and sea bed; the lighthouse rock drops steeply instead. */
function shapeShore(grid: CoastGrid, shape: SouthShape): void {
  grid.map(rect(100, 1370, 800, ZONE_DEPTH_M), (h, x, z) => {
    const d = shape.coastDistance(x, z);
    if (d <= 0) return Math.min(h, Math.max(SEA_BED_M, SHORE_M + SEA_BED_SLOPE * d));
    const { x: cx, z: cz } = BEACON_ROCK;
    const rock = 1 - smoothstep((Math.hypot(x - cx, z - cz - 8) - 20) / 20);
    return Math.min(h, SHORE_M + lerp(BEACH_SLOPE, 1.4, rock) * d);
  });
}

/**
 * Stage 2 (walkability audit): the open land ends at a low scarp, not at an invisible line in a wood that
 * climbs gently. `inside` = distance behind the edge of the walkable land (m).
 */
function scarp(s: (k: number) => number, x: number, z: number, inside: number): number {
  if (inside <= 0) return 0;
  // The landslide at the end of the salt road is steep on its own and carries the rubble.
  const slide = x < 400 ? smoothstep((Math.abs(z - LANDSLIDE_Z) - 14) / 10) : 1;
  return slide * (3 + 1.8 * valueNoise(s(46), x, z, 17)) * smoothstep(inside / SCARP_WIDTH_M);
}

/**
 * 2 + 6. The southern face of the rim (it starts at the old edge row 256, so there is no seam) and the
 * closed slices: mountains from a wandering foot line, lower towards the bay, capes at the shore.
 */
function raiseMountains(
  grid: CoastGrid,
  old: HeightSamples,
  seed: number,
  shape: SouthShape,
  road: (z: number) => number,
  passDistance: (x: number, z: number) => number,
): void {
  const s = (k: number) => southSeed(seed, k);
  const last = HEIGHT_SAMPLES - 1;
  grid.map(COAST_AREA, (base, x, z) => {
    let h = base;
    const inside = Math.max(shape.west(z) - x, x - shape.east(z));
    if (inside > -2) {
      const shore = shape.coastDistance(x, z);
      if (shore > 0) {
        // A warped distance: spurs and gullies instead of a wall along the foot line.
        const wx = 26 * (fbm(s(13), x, z, 44) - 0.5) * clamp01(inside / 24);
        const d = Math.max(0, inside + wx + 2);
        const ridged = 1 - Math.abs(2 * fbm(s(14), x, z, 58) - 1);
        const mass = 0.62 + 0.76 * fbm(s(15), x, z, 150);
        const body = smoothstep((d - 5) / 88) * (30 + 40 * ridged * ridged) * mass;
        const talus = 3.2 * smoothstep(d / 18);
        const cape = 0.3 + 0.7 * smoothstep((shore - 10) / 130);
        h += (talus + body * cape) * smoothstep(shore / 16);
        h += scarp(s, x, z, inside) * smoothstep(shore / 5);
      }
    }
    // The rim: mirrored, its crest wandering a little south of the old edge.
    const foot = shape.ridgeFoot(x);
    if (z < foot + 24) {
      // Spurs and gullies down the slope, and peaks just south of the old edge.
      const gully = 1 - Math.abs(2 * fbm(s(16), x, z * 0.35, 30) - 1);
      const flat = clamp01((z - SOUTH_Z0) / (foot - SOUTH_Z0));
      // Buttresses: whole stretches of the face step forward, others fall back into bays.
      const buttress = 1.3 * (valueNoise(s(18), x, 0, 41) - 0.5);
      const t = clamp01(flat + (2.1 * (0.62 - gully) - buttress) * flat * (1 - flat));
      const top = old.get(x / HEIGHT_SPACING_M, last);
      // Peaks and crags right behind the old edge break its level line, seen from the town.
      const crag = valueNoise(s(17), x, 0, 38) ** 1.6 * (0.55 + 0.9 * valueNoise(s(19), x, z, 13));
      const crest = 46 * crag * 4 * flat * (1 - flat) ** 3;
      // Steep under the crest, running out into a scree slope at the foot.
      const fallen = lerp(smoothstep(t), 1 - (1 - t) ** 2.4, 0.6);
      const ridge = lerp(Math.max(top, h) + crest, h, fallen);
      h = Math.max(h + scarp(s, x, z, foot - z), ledged(ridge, h, s, x, z));
      const gap = passDistance(x, z);
      h = Math.min(
        h,
        road(z) + lerp(passWall(gap), softShoulder(gap), smoothstep((z - 1030) / 22)),
      );
    }
    return h;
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
