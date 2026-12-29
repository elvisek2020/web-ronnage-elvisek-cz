/**
 * M6.2 height model of the client (docs/milestones/M6.2.md §3.3, §10.2, ADR 0039): ONE surface
 * height for terrain vertices, figures, mobs, loot, props, signposts, markers, labels, the camera
 * target and picking:
 *
 *   ground(x, z)  = heightFieldAt(field, x, z) + cosmetic(x, z)
 *   surface(x, z) = max(ground, water level)        ← `heightAt` of the world scene
 *
 * `cosmetic` is the M4.3 per-ground noise on the 1 m vertex grid (stream bed −0.6 m, ford bed,
 * flat walkways, small grain elsewhere), so the old valley (field = 0) keeps exactly its look and
 * heights. The water level of every water cell is the lowest neighbouring land minus 0.15 m (the
 * M4.3 surface offset), carried into wide water by a breadth-first fill and smoothed: rivers follow
 * their banks downhill, the lake comes out level. Without a height field everything matches M4.3
 * (`surfaceHeightAt` of terrain.ts).
 *
 * Pure and allocation-free in the hot path (`surfaceAt` runs per figure per frame); tested.
 */
import {
  BIOMES,
  decodeGroundRuns,
  decodeHeightField,
  heightFieldAt,
  type Biome,
  type DecodedHeightField,
  type GroundType,
  type ZoneScene,
} from '@ronnage/content-schema';
import { CRATER, type CollisionGrid } from '@ronnage/shared';
import {
  FLAT_TYPES,
  FORD_BED_Y,
  GROUND_HEIGHT_AMPLITUDE,
  WATER_BED_Y,
  WATER_SURFACE_Y,
  decodeGround,
  hash01,
  type GroundField,
} from './ground-palette';
import { dropHarbourBed } from './harbour-bed';
import { hasCastle, levelMoat, moatLevelAt } from './moat';
import { WATERLINE, softBed, softWater, vertexSoft } from './shore-soft';
import { BEACH_TYPES, seaFieldOf, type SeaField } from './sea-field';
import { coveredWater, groundUnderDecks } from './under-decks';
import { createReliefFieldAt, reliefWeightAt, reliefWeights } from './rock-relief';

/** Salt of the cosmetic height noise (same as terrain.ts `HEIGHT_SALT`). */
const HEIGHT_SALT = 1;
/** Smoothing passes over the water levels (rivers fall evenly between their banks). */
const WATER_SMOOTH_PASSES = 4;

/** Decoded biome grid (8 m cells), row-major palette indices. */
export interface BiomeField {
  readonly cols: number;
  readonly rows: number;
  readonly cellSize: number;
  readonly palette: readonly Biome[];
  readonly cells: Uint8Array;
}

/** The scene's biome grid, null when the map has none (everything is `valley`). */
export function decodeBiome(scene: ZoneScene): BiomeField | null {
  const grid = scene.biome;
  if (!grid) return null;
  return {
    cols: grid.cols,
    rows: grid.rows,
    cellSize: grid.cell_size_m,
    palette: grid.palette,
    cells: decodeGroundRuns(grid.runs, grid.cols * grid.rows),
  };
}

/** Biome at a world point (`valley` outside the grid or without one). */
export function biomeAt(field: BiomeField | null, x: number, z: number): Biome {
  if (!field) return 'valley';
  const col = Math.floor(x / field.cellSize);
  const row = Math.floor(z / field.cellSize);
  if (!(col >= 0 && row >= 0 && col < field.cols && row < field.rows)) return 'valley';
  return field.palette[field.cells[row * field.cols + col] as number] ?? 'valley';
}

/** Index of a biome in `BIOMES` (stable, for shader attributes and tables). */
export function biomeIndex(biome: Biome): number {
  return BIOMES.indexOf(biome);
}

/** Per-palette-index flags of the cosmetic rules (precomputed: no per-vertex allocation). */
interface PaletteRules {
  readonly water: Uint8Array;
  readonly ford: Uint8Array;
  readonly flat: Uint8Array;
  readonly amplitude: Float64Array;
}

function paletteRules(palette: readonly GroundType[]): PaletteRules {
  const n = palette.length;
  const rules = {
    water: new Uint8Array(n),
    ford: new Uint8Array(n),
    flat: new Uint8Array(n),
    amplitude: new Float64Array(n),
  };
  palette.forEach((type, i) => {
    rules.water[i] = type === 'water' ? 1 : 0;
    rules.ford[i] = type === 'ford' ? 1 : 0;
    rules.flat[i] = FLAT_TYPES.has(type) ? 1 : 0;
    rules.amplitude[i] = GROUND_HEIGHT_AMPLITUDE[type];
  });
  return rules;
}

/**
 * Cosmetic height of every vertex of the ground grid (`(cols + 1) * (rows + 1)`, row-major from
 * the NW corner), identical to M4.3 `terrainHeights` (water bed, ford bed, flat walkways, noise
 * with the largest amplitude of the touching cells) but without per-vertex allocation.
 */
export function cosmeticHeights(ground: GroundField): Float32Array {
  const { cols, rows, cells } = ground;
  const rules = paletteRules(ground.palette);
  const stride = cols + 1;
  const out = new Float32Array(stride * (rows + 1));
  for (let iz = 0; iz <= rows; iz++) {
    for (let ix = 0; ix <= cols; ix++) {
      let water = false;
      let ford = false;
      let flat = false;
      let amplitude = 0;
      for (let k = 0; k < 4; k++) {
        const col = ix - 1 + (k & 1);
        const row = iz - 1 + (k >> 1);
        if (col < 0 || row < 0 || col >= cols || row >= rows) continue;
        const p = cells[row * cols + col] as number;
        if (rules.water[p]) water = true;
        else if (rules.ford[p]) ford = true;
        else if (rules.flat[p]) flat = true;
        else amplitude = Math.max(amplitude, rules.amplitude[p] as number);
      }
      out[iz * stride + ix] = water
        ? WATER_BED_Y
        : ford
          ? FORD_BED_Y
          : flat
            ? 0
            : (hash01(ix, iz, HEIGHT_SALT) * 2 - 1) * amplitude;
    }
  }
  return out;
}

/**
 * M4.17: the bed of every water falls from the smooth waterline instead of from the corners of the 1 m
 * cells: their steps showed as a dark saw-toothed wall between the bank and the surface. In place.
 */
export function softenBanks(cosmetic: Float32Array, ground: GroundField, soft: Float32Array): void {
  const { cols, rows, cells, palette } = ground;
  const water = palette.indexOf('water');
  if (water < 0) return;
  const stride = cols + 1;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (cells[row * cols + col] !== water) continue;
      for (let k = 0; k < 4; k++) {
        const ix = col + (k & 1);
        const iz = row + (k >> 1);
        cosmetic[iz * stride + ix] = softBed(vertexSoft(soft, cols, rows, ix, iz));
      }
    }
  }
}

/** Depth of the water over the bed of a ford (m); figures stand on its stones, this much over the water. */
const FORD_DEPTH_M = 0.3;
const FORD_STEP_M = 0.1;
/** Passes that even out the level over a crossing, where the fills from both sides meet. */
const CROSSING_SMOOTH_PASSES = 14;

/**
 * M4.17: fords lie under the same surface as the water around them: every ford cell takes the level of the
 * nearest water (evened out along the ford), and the bed goes down to `FORD_DEPTH_M` below it. In place.
 */
export function floodFords(
  water: Float32Array,
  cosmetic: Float32Array,
  ground: GroundField,
  soft: Float32Array,
  fieldAt: (x: number, z: number) => number,
): void {
  const { cols, rows, cells, palette, cellSize } = ground;
  const ford = palette.indexOf('ford');
  if (ford < 0) return;
  const fords: number[] = [];
  for (let i = 0; i < cells.length; i++) if (cells[i] === ford) fords.push(i);
  const around = (i: number): number => {
    const col = i % cols;
    let sum = 0;
    let n = 0;
    for (const j of [
      col > 0 ? i - 1 : -1,
      col < cols - 1 ? i + 1 : -1,
      i - cols,
      i + cols < cells.length ? i + cols : -1,
    ]) {
      const level = j >= 0 ? (water[j] as number) : Number.NaN;
      if (Number.isNaN(level)) continue;
      sum += level;
      n++;
    }
    return n > 0 ? sum / n : Number.NaN;
  };
  let left = fords;
  while (left.length > 0) {
    const found = left.map((i) => [i, around(i)] as const).filter(([, y]) => !Number.isNaN(y));
    if (found.length === 0) break;
    for (const [i, y] of found) water[i] = y;
    left = left.filter((i) => Number.isNaN(water[i]));
  }
  // A ford without water beside it (a wet patch of road): just below the ground.
  for (const i of left) {
    const col = i % cols;
    water[i] =
      fieldAt((col + 0.5) * cellSize, ((i - col) / cols + 0.5) * cellSize) + WATER_SURFACE_Y;
  }
  for (let pass = 0; pass < CROSSING_SMOOTH_PASSES; pass++) {
    const next = fords.map((i) => ((water[i] as number) + around(i)) / 2);
    fords.forEach((i, n) => {
      if (!Number.isNaN(next[n])) water[i] = next[n] as number;
    });
  }
  const stride = cols + 1;
  for (const i of fords) {
    const col = i % cols;
    const row = (i - col) / cols;
    for (let k = 0; k < 4; k++) {
      const ix = col + (k & 1);
      const iz = row + (k >> 1);
      const deep = (vertexSoft(soft, cols, rows, ix, iz) - WATERLINE) / 0.3;
      if (deep <= 0) continue;
      const bed = (water[i] as number) - FORD_DEPTH_M * Math.min(deep, 1);
      const v = iz * stride + ix;
      cosmetic[v] = Math.min(cosmetic[v] as number, bed - fieldAt(ix * cellSize, iz * cellSize));
    }
  }
}

/**
 * M6.3: the height field of the coast already carries the sea bed, so the M4.3 stream bed (−0.6 m
 * under every water vertex) would cut a step into the beach: it fades out with the sea weight. In
 * place. Pure otherwise.
 */
export function flattenSeaBed(cosmetic: Float32Array, sea: SeaField): void {
  const { stride, row0, weight } = sea;
  const offset = row0 * stride;
  for (let i = 0; i < weight.length; i++) {
    const w = weight[i] as number;
    if (w > 0 && (cosmetic[offset + i] as number) < 0) {
      cosmetic[offset + i] = (cosmetic[offset + i] as number) * (1 - w);
    }
  }
}

/**
 * M6.3: the sea is ONE level: the median waterline of its natural shores (quays, piers and the feet of
 * the capes stand in deep water, so the lake rule of `waterLevels`, a low percentile of every shore,
 * would drain it). Rivers run down to it over the sea weight of their mouths. Rewrites the levels of
 * the sea cells in place. P1: `known` is the level a sea with a tide has at low water; the shores of its shoals would move the median. Pure otherwise.
 */
export function levelSea(
  water: Float32Array,
  sea: SeaField,
  ground: GroundField,
  fieldAt: (x: number, z: number) => number,
  known: number | null = null,
): void {
  const { cols, rows, cells, cellSize, palette } = ground;
  const waterType = palette.indexOf('water');
  const natural: number[] = [];
  const built: number[] = [];
  const weightOf = (col: number, row: number): number => {
    const i = (row - sea.row0) * sea.stride + col;
    const w = sea.weight;
    return (
      ((w[i] as number) +
        (w[i + 1] as number) +
        (w[i + sea.stride] as number) +
        (w[i + sea.stride + 1] as number)) /
      4
    );
  };
  for (let row = sea.row0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (cells[row * cols + col] !== waterType || weightOf(col, row) < 0.99) continue;
      for (const [dc, dr] of SHORE_NEIGHBOURS) {
        const c = col + dc;
        const r = row + dr;
        if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
        const type = cells[r * cols + c] as number;
        if (type === waterType) continue;
        const beach = BEACH_TYPES.has(palette[type] ?? 'water');
        (beach ? natural : built).push(fieldAt((c + 0.5) * cellSize, (r + 0.5) * cellSize));
      }
    }
  }
  const shores = natural.length > 0 ? natural : built;
  if (shores.length === 0 && known === null) return;
  shores.sort((a, b) => a - b);
  const level = known ?? (shores[Math.floor(shores.length / 2)] as number) + WATER_SURFACE_Y;
  for (let row = sea.row0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const i = row * cols + col;
      if (cells[i] !== waterType) continue;
      const w = weightOf(col, row);
      if (w > 0) water[i] = (water[i] as number) + (level - (water[i] as number)) * w;
    }
  }
}

const SHORE_NEIGHBOURS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/** The parts of the height model the water level fill reads (tests build them directly). */
export interface WaterLevelInput {
  readonly ground: GroundField;
  /** Smooth relief at a world point (0 without a height field). */
  fieldAt(x: number, z: number): number;
}

/** Water this many cells from every shore is open water (a lake), narrower water is a river. */
const OPEN_WATER_CELLS = 6;

/**
 * Lakes are level: every connected patch of open water (≥ `OPEN_WATER_CELLS` from any shore),
 * grown back by twice that many cells (it reaches the corners), takes a low percentile of its own
 * shore levels (water never stands above its low banks; an islet does not drain it), except cells
 * whose bed lies above that level (a river running into the lake keeps its bank level). Rivers (narrow) keep their nearest-bank level, so they fall
 * with the terrain. `order` = water cells in breadth-first order, shore cells (distance 0) first.
 */
function flattenOpenWater(
  cols: number,
  rows: number,
  level: Float32Array,
  distance: Int32Array,
  order: Int32Array,
  orderLength: number,
  bedOf: (cell: number) => number,
  locked: Uint8Array,
): void {
  const count = cols * rows;
  const label = new Int32Array(count).fill(-1);
  const minimum: number[] = [];
  const stack: number[] = [];
  for (let n = 0; n < orderLength; n++) {
    const seed = order[n] as number;
    if ((distance[seed] as number) < OPEN_WATER_CELLS || label[seed] !== -1) continue;
    const id = minimum.length;
    minimum.push(Number.POSITIVE_INFINITY);
    label[seed] = id;
    stack.push(seed);
    while (stack.length > 0) {
      const i = stack.pop() as number;
      const col = i % cols;
      const row = (i - col) / cols;
      const grow = (j: number) => {
        if (label[j] !== -1 || (distance[j] as number) < OPEN_WATER_CELLS) return;
        label[j] = id;
        stack.push(j);
      };
      if (col > 0) grow(i - 1);
      if (col < cols - 1) grow(i + 1);
      if (row > 0) grow(i - cols);
      if (row < rows - 1) grow(i + cols);
    }
  }
  if (minimum.length === 0) return;
  // Grow every core back towards its shores (breadth-first by layers), recording the lowest shore.
  let frontier: number[] = [];
  for (let n = 0; n < orderLength; n++) {
    const i = order[n] as number;
    if (label[i] !== -1) frontier.push(i);
  }
  for (let layer = 0; layer < OPEN_WATER_CELLS * 2 && frontier.length > 0; layer++) {
    const next: number[] = [];
    for (const i of frontier) {
      const col = i % cols;
      const row = (i - col) / cols;
      const id = label[i] as number;
      const spread = (j: number) => {
        if (distance[j] === -1 || label[j] !== -1) return;
        label[j] = id;
        next.push(j);
      };
      if (col > 0) spread(i - 1);
      if (col < cols - 1) spread(i + 1);
      if (row > 0) spread(i - cols);
      if (row < rows - 1) spread(i + cols);
    }
    frontier = next;
  }
  // The lake level: a low percentile of its shore levels (an islet or one low bank must not
  // drain the whole lake).
  const shores: number[][] = minimum.map(() => []);
  for (let n = 0; n < orderLength; n++) {
    const i = order[n] as number;
    const id = label[i] as number;
    if (id >= 0 && distance[i] === 0) (shores[id] as number[]).push(level[i] as number);
  }
  shores.forEach((list, id) => {
    if (list.length === 0) return;
    list.sort((a, b) => a - b);
    minimum[id] = list[
      Math.min(list.length - 1, Math.floor(list.length * LAKE_SHORE_PERCENTILE))
    ] as number;
  });
  for (let n = 0; n < orderLength; n++) {
    const i = order[n] as number;
    const id = label[i] as number;
    if (id < 0 || !Number.isFinite(minimum[id])) continue;
    // A river entering the lake runs above the lake level: it keeps its own (bank) level.
    if (bedOf(i) > (minimum[id] as number) - 0.05) continue;
    level[i] = minimum[id] as number;
    locked[i] = 1;
  }
}

/** Share of a lake's shore levels below its water level (robust low percentile). */
const LAKE_SHORE_PERCENTILE = 0.1;

/**
 * Water level of every ground cell (NaN on dry cells): water cells next to land take the lowest
 * neighbouring land field height + `WATER_SURFACE_Y`, the rest of each water body inherits the
 * level of the nearest such shore cell (breadth-first), open water (lakes) is levelled at its
 * lowest shore (`flattenOpenWater`), then a few smoothing passes over water cells. Ford cells stay dry
 * here (`floodFords` follows). Pure.
 */
export function waterLevels(input: WaterLevelInput): Float32Array {
  const { cols, rows, cells, palette, cellSize } = input.ground;
  const rules = paletteRules(palette);
  const count = cols * rows;
  const level = new Float32Array(count).fill(Number.NaN);
  const isWater = (i: number) => rules.water[cells[i] as number] === 1;
  // Crossings (ford, bridge, boardwalk) lie at or under the water line by design: they never
  // count as the bank that holds the water up.
  const crossing = new Uint8Array(palette.length);
  palette.forEach((type, p) => {
    crossing[p] = type === 'ford' || type === 'bridge' || type === 'boardwalk' ? 1 : 0;
  });
  const centreField = (col: number, row: number) =>
    input.fieldAt((col + 0.5) * cellSize, (row + 0.5) * cellSize);
  const queue = new Int32Array(count);
  let head = 0;
  let tail = 0;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const i = row * cols + col;
      if (!rules.water[cells[i] as number]) continue;
      let lowest = Number.POSITIVE_INFINITY;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const c = col + dx;
          const r = row + dz;
          if ((dx === 0 && dz === 0) || c < 0 || r < 0 || c >= cols || r >= rows) continue;
          const j = r * cols + c;
          if (isWater(j) || crossing[cells[j] as number]) continue;
          lowest = Math.min(lowest, centreField(c, r));
        }
      }
      if (Number.isFinite(lowest)) {
        level[i] = lowest + WATER_SURFACE_Y;
        queue[tail++] = i;
      }
    }
  }
  const shoreCount = tail;
  // Breadth-first: every water cell inherits the nearest shore level and its distance (cells).
  const distance = new Int32Array(count).fill(-1);
  for (let n = 0; n < shoreCount; n++) distance[queue[n] as number] = 0;
  while (head < tail) {
    const i = queue[head++] as number;
    const col = i % cols;
    const row = (i - col) / cols;
    const value = level[i] as number;
    const next = (distance[i] as number) + 1;
    if (col > 0) visit(i - 1);
    if (col < cols - 1) visit(i + 1);
    if (row > 0) visit(i - cols);
    if (row < rows - 1) visit(i + cols);
    function visit(n: number): void {
      if (!isWater(n) || distance[n] !== -1) return;
      level[n] = value;
      distance[n] = next;
      queue[tail++] = n;
    }
  }
  // Levelled lake cells are locked: the smoothing below must not tilt the lake.
  const locked = new Uint8Array(count);
  flattenOpenWater(
    cols,
    rows,
    level,
    distance,
    queue,
    tail,
    (i) => {
      const col = i % cols;
      return centreField(col, (i - col) / cols);
    },
    locked,
  );
  // Water bodies without any shore (a map that is all water): the field's own level.
  for (let i = 0; i < count; i++) {
    if (isWater(i) && Number.isNaN(level[i])) {
      const col = i % cols;
      level[i] = centreField(col, (i - col) / cols) + WATER_SURFACE_Y;
    }
  }
  if (tail > 0) {
    const scratch = new Float32Array(count);
    for (let pass = 0; pass < WATER_SMOOTH_PASSES; pass++) {
      scratch.set(level);
      for (let n = 0; n < tail; n++) {
        const i = queue[n] as number;
        if (locked[i]) continue;
        const col = i % cols;
        let sum = scratch[i] as number;
        let k = 1;
        const add = (j: number) => {
          if (isWater(j)) {
            sum += scratch[j] as number;
            k++;
          }
        };
        if (col > 0) add(i - 1);
        if (col < cols - 1) add(i + 1);
        if (i >= cols) add(i - cols);
        if (i + cols < count) add(i + cols);
        level[i] = sum / k;
      }
    }
  }
  // Round 2: on steep beds (a stream tumbling down a bank) the water never stands more than
  // `CASCADE_DEPTH_M` above the field: the breadth-first fill made flat sheets hang in the air
  // there (white "snow" blobs at the lake horizon); now the surface follows the cascade.
  for (let n = 0; n < tail; n++) {
    const i = queue[n] as number;
    if (locked[i]) continue;
    const col = i % cols;
    const row = (i - col) / cols;
    const x = (col + 0.5) * cellSize;
    const z = (row + 0.5) * cellSize;
    const e = 2 * cellSize;
    const slope =
      Math.hypot(
        input.fieldAt(x + e, z) - input.fieldAt(x - e, z),
        input.fieldAt(x, z + e) - input.fieldAt(x, z - e),
      ) /
      (2 * e);
    if (slope < CASCADE_SLOPE) continue;
    const cap = input.fieldAt(x, z) + CASCADE_DEPTH_M;
    if ((level[i] as number) > cap) level[i] = cap;
  }
  return level;
}

/** Bed slope from which water follows its bed (a cascade), and its depth there (m). */
const CASCADE_SLOPE = 0.12;
const CASCADE_DEPTH_M = 0.35;

/** The client's terrain height model of one zone scene (built once per scene). */
export interface TerrainHeights {
  readonly ground: GroundField;
  /** Decoded height field, null for a flat map. */
  readonly field: DecodedHeightField | null;
  readonly biome: BiomeField | null;
  /** Cosmetic vertex heights (`cosmeticHeights`). */
  readonly cosmetic: Float32Array;
  /** Cells the water runs under, below bridges and piers (`under-decks.ts`), null without any. */
  readonly covered: Uint8Array | null;
  /** The ground as the water sees it: `ground` with the covered cells as fords. */
  readonly waterGround: GroundField;
  /** Water level per ground cell (`waterLevels`, fords and covered cells by `floodFords`; NaN = dry). */
  readonly water: Float32Array;
  /** Water and fords as a soft mask per ground cell, 0.5 = the waterline (`shore-soft.ts`). */
  readonly soft: Float32Array;
  /**
   * Relief at a world point (0 without a height field): the height field, reshaped into rock forms
   * on steep unwalkable ground (round 2, `rock-relief.ts`).
   */
  readonly fieldAt: (x: number, z: number) => number;
  /** Raw (bilinear) height field, without the rock relief (0 without a height field). */
  readonly rawFieldAt: (x: number, z: number) => number;
  /** Rock relief weight 0–1 at a world point (steep rock = 1; slope rock, cliff boulders). */
  readonly rockAt: (x: number, z: number) => number;
  /** The drawn terrain: relief + cosmetic noise (stream beds included). */
  readonly groundAt: (x: number, z: number) => number;
  /** Ground or water surface, whichever is higher: where figures stand (`heightAt`). */
  readonly surfaceAt: (x: number, z: number) => number;
  /** Water level of the cell containing (x, z), NaN when it is dry. */
  readonly waterLevelAt: (x: number, z: number) => number;
  /** H1: the level of water that stands between steep banks (`moat.ts`), null elsewhere; missing = there is none. */
  readonly stillAt?: ((x: number, z: number) => number | null) | undefined;
  /** Biome at a world point. */
  readonly biomeAt: (x: number, z: number) => Biome;
  /** Ground type of the 1 m cell containing (x, z) (`grass` outside). */
  readonly groundTypeAt: (x: number, z: number) => GroundType;
  /** Upward surface normal of the drawn terrain (central differences, 0.5 m). */
  readonly normalAt: (x: number, z: number, out: { x: number; y: number; z: number }) => void;
}

/** Options of `createTerrainHeights`. */
export interface TerrainHeightsOptions {
  /**
   * The zone's collision grid (the client copy of the server nav grid): walkable cells keep the
   * raw field height exactly, the rock relief only reshapes blocked ground (`rock-relief.ts`).
   * `null` = walkability unknown (the grid failed to load): no rock relief at all, so walkable
   * ground is never lifted. Omitted = relief on all steep ground (synthetic test scenes only).
   */
  readonly collision?: CollisionGrid | null;
  /** P1: level of the zone's sea at low water (`zone.tide.sea_m[0]`); null or omitted = the sea finds its own (`levelSea`). */
  readonly seaLevelM?: number | null;
}

/** Where the tide arrives; undefined without one. */
function tidalOf({ height, tide }: ZoneScene): ((x: number, z: number) => boolean) | undefined {
  if (!height || !tide) return undefined;
  const { cols, rows, runs } = tide.rise;
  const rise = decodeGroundRuns(runs, cols * rows);
  return (x, z) =>
    (rise[Math.round(z / height.spacing_m) * cols + Math.round(x / height.spacing_m)] ?? 0) > 0;
}

/** Height model of `scene` (decodes ground, biome and height field once). */
export function createTerrainHeights(
  scene: ZoneScene,
  ground = decodeGround(scene),
  options: TerrainHeightsOptions = {},
): TerrainHeights {
  const field = scene.height ? decodeHeightField(scene.height) : null;
  const biome = decodeBiome(scene);
  const cosmetic = cosmeticHeights(ground);
  const sea = field ? seaFieldOf(ground) : null;
  const covered = coveredWater(ground, scene.props, sea, scene.floors);
  const moat = hasCastle(scene);
  const waterGround = groundUnderDecks(ground, covered);
  const soft = softWater(waterGround);
  softenBanks(cosmetic, ground, soft);
  if (sea) flattenSeaBed(cosmetic, sea);
  const { cols, rows, cellSize, cells, palette } = ground;
  const stride = cols + 1;
  const collision = options.collision;
  const relief =
    field && collision !== null ? reliefWeights(field, ground, scene.props, collision) : null;
  const rawFieldAt = field
    ? (x: number, z: number) => heightFieldAt(field, x, z)
    : (_x: number, _z: number) => 0;
  const fieldAt = field && relief ? createReliefFieldAt(field, relief) : rawFieldAt;
  const rockAt = relief
    ? (x: number, z: number) => reliefWeightAt(relief, x, z)
    : (_x: number, _z: number) => 0;
  if (sea && collision)
    dropHarbourBed(cosmetic, ground, sea, collision, rawFieldAt, tidalOf(scene));
  const water = waterLevels({ ground: waterGround, fieldAt });
  if (sea) levelSea(water, sea, ground, fieldAt, options.seaLevelM);
  if (moat) levelMoat(water, ground);
  floodFords(water, cosmetic, waterGround, soft, fieldAt);
  const fordType = palette.indexOf('ford');
  const deckType = palette.map((type) => type === 'bridge' || type === 'boardwalk');

  const cosmeticAt = (x: number, z: number): number => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return 0;
    const fx = Math.min(Math.max(x / cellSize, 0), cols);
    const fz = Math.min(Math.max(z / cellSize, 0), rows);
    const ix = Math.min(Math.floor(fx), cols - 1);
    const iz = Math.min(Math.floor(fz), rows - 1);
    const tx = fx - ix;
    const tz = fz - iz;
    const i = iz * stride + ix;
    const a = cosmetic[i] as number;
    const b = cosmetic[i + 1] as number;
    const c = cosmetic[i + stride] as number;
    const d = cosmetic[i + stride + 1] as number;
    const north = a + (b - a) * tx;
    const south = c + (d - c) * tx;
    return north + (south - north) * tz;
  };
  const groundAt = (x: number, z: number) => fieldAt(x, z) + cosmeticAt(x, z);
  const waterLevelAt = (x: number, z: number): number => {
    const col = Math.floor(x / cellSize);
    const row = Math.floor(z / cellSize);
    if (!(col >= 0 && row >= 0 && col < cols && row < rows)) return Number.NaN;
    return water[row * cols + col] as number;
  };

  return {
    ground,
    field,
    biome,
    cosmetic,
    covered,
    waterGround,
    water,
    soft,
    fieldAt,
    rawFieldAt,
    rockAt,
    groundAt,
    surfaceAt: (x, z) => {
      if (!Number.isFinite(x) || !Number.isFinite(z)) return 0;
      const base = fieldAt(x, z);
      // M4.3: never below the water surface (figures at the shore do not sink into the bed).
      let surface = Math.max(base + cosmeticAt(x, z), base + WATER_SURFACE_Y);
      if (covered && x >= 0 && z >= 0 && x < cols * cellSize && z < rows * cellSize) {
        // On the deck, not on the bed that is drawn under it.
        const cell = Math.floor(z / cellSize) * cols + Math.floor(x / cellSize);
        if (deckType[cells[cell] as number]) surface = Math.max(surface, base);
      }
      const level = waterLevelAt(x, z);
      if (level > surface) surface = level;
      if (fordType >= 0 && !Number.isNaN(level)) {
        const cell = Math.floor(z / cellSize) * cols + Math.floor(x / cellSize);
        // On the stones of a ford, not in the water between them.
        if (cells[cell] === fordType) surface = Math.max(surface, level + FORD_STEP_M);
      }
      return surface;
    },
    waterLevelAt,
    ...(moat ? { stillAt: moatLevelAt } : {}),
    biomeAt: (x, z) => biomeAt(biome, x, z),
    groundTypeAt: (x, z) => {
      const col = Math.floor(x / cellSize);
      const row = Math.floor(z / cellSize);
      if (!(col >= 0 && row >= 0 && col < cols && row < rows)) return 'grass';
      return palette[cells[row * cols + col] as number] ?? 'grass';
    },
    normalAt: (x, z, out) => {
      const e = 0.5;
      const dx = groundAt(x + e, z) - groundAt(x - e, z);
      const dz = groundAt(x, z + e) - groundAt(x, z - e);
      const nx = -dx;
      const ny = 2 * e;
      const nz = -dz;
      const length = Math.hypot(nx, ny, nz);
      out.x = nx / length;
      out.y = ny / length;
      out.z = nz / length;
    },
  };
}

/** Edge of one chunk of the far mesh (m). */
export const FAR_CHUNK_M = 256;
/** The chunk of the volcano: its crest is one sample wide, at 8 m it broke into single peaks with gaps between them. */
export const FAR_FINE = {
  x: Math.floor(CRATER.x / FAR_CHUNK_M) * FAR_CHUNK_M,
  z: Math.floor(CRATER.z / FAR_CHUNK_M) * FAR_CHUNK_M,
} as const;
/** Stride with which the far mesh is drawn at (x, z) where the preset asks for `stride`. Pure. */
export const farStrideAt = (x: number, z: number, stride: number): number =>
  x >= FAR_FINE.x && x < FAR_FINE.x + FAR_CHUNK_M && z >= FAR_FINE.z && z < FAR_FINE.z + FAR_CHUNK_M
    ? 1
    : stride;

/**
 * Round 3: height of the drawn FAR terrain mesh at a world point (`buildFarArrays`: the relief
 * field sampled every `spacing × stride` metres, bilinear in between, no cosmetic noise). Far-band
 * trees and crown shells stand on this instead of `surfaceAt`, so they never hover over convex
 * ridges where the coarse far mesh is metres lower than the detailed surface. Pure.
 */
export function farTerrainHeightAt(
  heights: TerrainHeights,
  x: number,
  z: number,
  stride = 1,
): number {
  if (!heights.field) return 0;
  const { ground } = heights;
  const widthM = ground.cols * ground.cellSize;
  const depthM = ground.rows * ground.cellSize;
  const spacing = heights.field.spacing * Math.max(1, Math.round(stride));
  if (!(spacing > 0) || !Number.isFinite(x) || !Number.isFinite(z)) return heights.fieldAt(x, z);
  const fx = Math.min(Math.max(x, 0), widthM) / spacing;
  const fz = Math.min(Math.max(z, 0), depthM) / spacing;
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const tx = fx - ix;
  const tz = fz - iz;
  const at = (i: number, j: number) =>
    heights.fieldAt(Math.min(i * spacing, widthM), Math.min(j * spacing, depthM));
  const a = at(ix, iz);
  const b = at(ix + 1, iz);
  const c = at(ix, iz + 1);
  const d = at(ix + 1, iz + 1);
  const north = a + (b - a) * tx;
  const south = c + (d - c) * tx;
  return north + (south - north) * tz;
}
