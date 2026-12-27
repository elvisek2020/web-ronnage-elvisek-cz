/**
 * M6.2 world atlas painter (docs/milestones/M6.2.md §12.1): turns the baked zone scene (1 m
 * ground grid, 8 m biome grid, 4 m height field) into a watercolour map image, pixel by pixel.
 * Pure (no DOM): it fills an RGBA buffer that `atlas.ts` puts into a canvas, so it is unit-tested
 * in Node and can run in slices (`step`) without blocking a frame.
 *
 * Layers per pixel, in order: biome-tinted ground pigment → water depth (distance from the shore)
 * with ripple lines and an ink shore line → elevation tint → hill shading (light from the north
 * west, exaggerated relief) → watercolour edge pooling where ground types meet → contour lines
 * every 5 m (index lines every 25 m) → tree crowns (forest ground densely, the regions' scatter
 * grounds by their scatter density) with cast shadows → the volcano (`volcano-paint.ts`) → ember veins → watercolour blotches, paper
 * grain and a paper glaze. Structures and the old valley's tree props are vector ops on top
 * (`atlas-props.ts`); labels, waystones, the fog and markers are live overlays (`atlas.ts`).
 */
import { PARCHMENT, closedLandOf } from './atlas-closed';
import { volcanoPaintOf, type Pixel } from './volcano-paint';
import {
  BIOMES,
  GROUND_TYPES,
  decodeGroundRuns,
  decodeHeightField,
  heightFieldAt,
  type Biome,
  type DecodedHeightField,
  type GroundType,
  type ZoneScene,
} from '@ronnage/content-schema';
import {
  GROVE_FILL,
  nearMobs,
  presetFor,
  SCATTER_THIN_MARGIN_M,
  scatterCleared,
  STAND_BIOMES,
  standDensity,
} from '@ronnage/shared';
import {
  CONTOUR,
  EMBER_GLOW,
  INK,
  PAPER,
  TREE_COLORS,
  WATER_DEEP,
  WATER_DEEP_AT_M,
  WATER_LINE,
  WATER_SHALLOW,
  groundPigmentTable,
} from './atlas-palette';

/** Pixels per metre of the painted map (2 like the M4.5 raster), capped by `ATLAS_MAX_PX`. */
export const ATLAS_PX_PER_M = 2;
/** Longest edge of the painted canvas (the 1024 × 1536 m zone → 2048 × 3072 px, 25 MB). */
export const ATLAS_MAX_PX = 3072;
/** Contour interval and index-line interval (m). */
export const CONTOUR_STEP_M = 5;
export const CONTOUR_INDEX_M = 25;
/** Vertical exaggeration of the hill shading. */
const RELIEF_EXAGGERATION = 2.4;
/** The relief is painted softly: share of the shading that counts and the darkest shade (M6.4 the coast, then the whole zone). */
const RELIEF_SHARE = 0.42;
const DARKEST_SHADE = 0.66;
/** Light direction: from the north west, 38° above the horizon (unit vector towards the light). */
const LIGHT = (() => {
  const alt = (38 * Math.PI) / 180;
  const h = Math.cos(alt) / Math.SQRT2;
  return { x: -h, y: Math.sin(alt), z: -h };
})();
/** Tree crown grid (m) and the offset of the cast shadow (m, towards the south east). */
const CROWN_CELL_M = 3;
const CROWN_SHADOW_M = 0.7;
/** Shore smoothing: blur radius of the signed shore distance (cells) and the band it applies in (m). */
export const SHORE_BLUR_CELLS = 2;
export const SHORE_BAND_M = 3.5;
/** Amplitude (m) of the noise warp of ground lookups (organic edges). */
const EDGE_WARP_M = 1.4;

const NG = GROUND_TYPES.length;
const G = Object.fromEntries(GROUND_TYPES.map((type, index) => [type, index])) as Record<
  GroundType,
  number
>;
const B_VALLEY = BIOMES.indexOf('valley');

/** Painted image (RGBA, row-major, `width × height` px) of a zone at `pxPerM`. */
export interface AtlasRaster {
  readonly width: number;
  readonly height: number;
  readonly pxPerM: number;
  readonly data: Uint8ClampedArray;
}

export interface AtlasPainter {
  readonly raster: AtlasRaster;
  /** Rows painted so far. */
  readonly rowsDone: number;
  readonly done: boolean;
  /** Paints up to `rows` more rows; true when the image is complete. */
  step(rows: number): boolean;
}

export interface AtlasPaintOptions {
  pxPerM?: number;
  maxPx?: number;
}

/** Scale of the painted map for a zone of `widthM × depthM`. */
export function atlasPxPerM(
  widthM: number,
  depthM: number,
  pxPerM = ATLAS_PX_PER_M,
  maxPx = ATLAS_MAX_PX,
): number {
  const edge = Math.max(widthM, depthM, 1);
  return Math.min(pxPerM, maxPx / edge);
}

// --- small numeric helpers (integer hashing only, deterministic) ------------------------------

export function hash2(x: number, z: number, salt: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(z | 0, 0x165667b1) ^ Math.imul(salt, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4_294_967_296;
}

export function valueNoise(x: number, z: number, salt: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, salt);
  const b = hash2(ix + 1, iz, salt);
  const c = hash2(ix, iz + 1, salt);
  const d = hash2(ix + 1, iz + 1, salt);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Chamfer distance (m) of every cell to the nearest cell where `source` is 1 (two passes, 1 and
 * √2 steps). Cells with `source` 1 get 0. `cap` limits the work: values stop growing there.
 */
export function chamferDistance(
  source: Uint8Array,
  cols: number,
  rows: number,
  cellM: number,
  cap = 64,
): Float32Array {
  const d = new Float32Array(cols * rows);
  const INF = cap;
  for (let i = 0; i < d.length; i++) d[i] = source[i] ? 0 : INF;
  const s = cellM;
  const diag = cellM * Math.SQRT2;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      let v = d[i] as number;
      if (v === 0) continue;
      if (c > 0) v = Math.min(v, (d[i - 1] as number) + s);
      if (r > 0) {
        v = Math.min(v, (d[i - cols] as number) + s);
        if (c > 0) v = Math.min(v, (d[i - cols - 1] as number) + diag);
        if (c < cols - 1) v = Math.min(v, (d[i - cols + 1] as number) + diag);
      }
      d[i] = v;
    }
  }
  for (let r = rows - 1; r >= 0; r--) {
    for (let c = cols - 1; c >= 0; c--) {
      const i = r * cols + c;
      let v = d[i] as number;
      if (v === 0) continue;
      if (c < cols - 1) v = Math.min(v, (d[i + 1] as number) + s);
      if (r < rows - 1) {
        v = Math.min(v, (d[i + cols] as number) + s);
        if (c < cols - 1) v = Math.min(v, (d[i + cols + 1] as number) + diag);
        if (c > 0) v = Math.min(v, (d[i + cols - 1] as number) + diag);
      }
      d[i] = v;
    }
  }
  return d;
}

/** In-place separable box blur of a per-cell field (radius in cells, edges clamped). */
export function boxBlur(field: Float32Array, cols: number, rows: number, radius: number): void {
  if (radius <= 0) return;
  const line = new Float32Array(Math.max(cols, rows));
  const n = 2 * radius + 1;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) line[c] = field[r * cols + c] as number;
    let sum = 0;
    for (let k = -radius; k <= radius; k++)
      sum += line[Math.min(cols - 1, Math.max(0, k))] as number;
    for (let c = 0; c < cols; c++) {
      field[r * cols + c] = sum / n;
      sum +=
        (line[Math.min(cols - 1, c + radius + 1)] as number) -
        (line[Math.max(0, c - radius)] as number);
    }
  }
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) line[r] = field[r * cols + c] as number;
    let sum = 0;
    for (let k = -radius; k <= radius; k++)
      sum += line[Math.min(rows - 1, Math.max(0, k))] as number;
    for (let r = 0; r < rows; r++) {
      field[r * cols + c] = sum / n;
      sum +=
        (line[Math.min(rows - 1, r + radius + 1)] as number) -
        (line[Math.max(0, r - radius)] as number);
    }
  }
}

/** Bilinear sample of a per-cell field at (x, z) metres (values sit at cell centres). */
export function sampleField(
  field: Float32Array,
  cols: number,
  rows: number,
  cellM: number,
  x: number,
  z: number,
): number {
  const fx = Math.min(Math.max(x / cellM - 0.5, 0), cols - 1);
  const fz = Math.min(Math.max(z / cellM - 0.5, 0), rows - 1);
  const i0 = Math.min(Math.floor(fx), cols - 2 < 0 ? 0 : cols - 2);
  const j0 = Math.min(Math.floor(fz), rows - 2 < 0 ? 0 : rows - 2);
  const i1 = Math.min(i0 + 1, cols - 1);
  const j1 = Math.min(j0 + 1, rows - 1);
  const tx = fx - i0;
  const tz = fz - j0;
  const a = field[j0 * cols + i0] as number;
  const b = field[j0 * cols + i1] as number;
  const c = field[j1 * cols + i0] as number;
  const d = field[j1 * cols + i1] as number;
  return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
}

/**
 * Colour of water `dist` m from the shore on ground of the pigment (r, g, b), before the paper: shallow turquoise to
 * deep blue, ripple lines along the shore, ink at the edge. The sea beyond the zone is painted by it too
 * (`atlas-sea.ts`), so the two are one water.
 */
export function waterPigment(
  out: Float32Array,
  dist: number,
  r: number,
  g: number,
  b: number,
): void {
  const t = clamp01(dist / WATER_DEEP_AT_M);
  const deep = t * t * (3 - 2 * t);
  // The biome's own water pigment (marsh, alder) tints it a little.
  out[0] = (WATER_SHALLOW[0] + (WATER_DEEP[0] - WATER_SHALLOW[0]) * deep) * 0.75 + r * 0.25;
  out[1] = (WATER_SHALLOW[1] + (WATER_DEEP[1] - WATER_SHALLOW[1]) * deep) * 0.75 + g * 0.25;
  out[2] = (WATER_SHALLOW[2] + (WATER_DEEP[2] - WATER_SHALLOW[2]) * deep) * 0.75 + b * 0.25;
  const wash = (color: readonly [number, number, number], a: number) => {
    for (let i = 0; i < 3; i++) {
      out[i] = (out[i] as number) + ((color[i] as number) - (out[i] as number)) * a;
    }
  };
  // Ripple lines parallel to the shore, fading out towards open water.
  if (dist < 10) {
    for (const [line, alpha] of RIPPLES) {
      const w = 1 - Math.abs(dist - line) / (0.32 + line * 0.03);
      if (w > 0) wash(WATER_LINE, w * alpha);
    }
  }
  // Shore ink right at the edge.
  if (dist < 0.7) wash(INK, (1 - dist / 0.7) * 0.45);
}

const RIPPLES = [
  [1.6, 0.55],
  [4.2, 0.32],
  [8.5, 0.18],
] as const;

/** Salts of the blotches (56 m and 14 m) and of the grain. */
export const BLOTCH_SALTS = [41, 42] as const;
export const GRAIN_SALT = 43;
export const BLOTCH_CELLS_M = [56, 14] as const;

/** Large soft blotches and finer bleed of the watercolour. */
function blotchAt(x: number, z: number): number {
  const [wide, fine] = BLOTCH_CELLS_M;
  return (
    (valueNoise(x / wide, z / wide, BLOTCH_SALTS[0]) - 0.5) * 0.16 +
    (valueNoise(x / fine, z / fine, BLOTCH_SALTS[1]) - 0.5) * 0.08
  );
}

/** Writes one opaque pixel: the colour under blotches, paper grain (0–1) and the glaze of the paper. */
export function paperWash(
  data: Uint8ClampedArray,
  at: number,
  r: number,
  g: number,
  b: number,
  blotch: number,
  grain: number,
): void {
  const glaze = 0.1;
  const grit = (grain - 0.5) * 7;
  data[at] = r * (1 + blotch) * (1 - glaze) + PAPER[0] * glaze + grit;
  data[at + 1] = g * (1 + blotch) * (1 - glaze) + PAPER[1] * glaze + grit;
  data[at + 2] = b * (1 + blotch * 0.8) * (1 - glaze) + PAPER[2] * glaze + grit;
  data[at + 3] = 255;
}

/** Edge-pooling groups: neighbouring cells of different groups darken their shared edge. */
const EDGE_GROUP: Readonly<Record<GroundType, number>> = {
  grass: 1,
  heath: 1,
  forest: 2,
  dirt: 3,
  cobble: 3,
  water: 4,
  ford: 5,
  rock: 6,
  bridge: 7,
  boardwalk: 7,
  sand: 8,
  mud: 9,
  ash: 10,
  ember: 11,
  snow: 12,
  field: 13,
  salt: 14,
  tideflat: 8,
  gully: 9,
};

/** Fill of a grove whose crowns close (the woods before M4.17). */
const CLOSED_GROVE = 0.62;

/**
 * M4.17: the woods of the map as they are in the world: rare crowns where mobs live, stands with clearings between
 * them in the two dark woods. Factor on `treeDensityTable`. Pure.
 */
export function crownDensityFactor(biome: Biome, x: number, z: number): number {
  if (biome === 'valley') return 1;
  const thin = nearMobs(x, z, SCATTER_THIN_MARGIN_M) ? 0.45 : 1;
  if (!STAND_BIOMES.has(biome)) return thin;
  return 0.5 * thin + 1.1 * standDensity(biome, x, z);
}

/**
 * Tree density per (biome, ground) for one crown cell of `CROWN_CELL_M`: a wood follows the `grove`
 * fill of its region (the valley its own number, its tree props are drawn on top), other grounds the
 * share of tree kinds in the region's scatter preset. M4.17: woods are open enough to fight in, so the
 * map shows crowns with clearings, by the root of the fill: a wood must still read as one on the map.
 */
export function treeDensityTable(): Float32Array {
  const table = new Float32Array(BIOMES.length * NG);
  const slotM = 4; // scatter jitter slot (SCATTER_CELL_M / SCATTER_SUB)
  BIOMES.forEach((biome, b) => {
    GROUND_TYPES.forEach((ground, g) => {
      let density = 0;
      if (ground === 'forest') {
        const grove = presetFor(biome, ground)?.grove ?? GROVE_FILL;
        density = biome === 'valley' ? 0.55 : 0.9 * Math.sqrt(Math.min(1, grove / CLOSED_GROVE));
      } else if (biome !== 'valley') {
        const preset = presetFor(biome, ground);
        if (preset) {
          let total = 0;
          let trees = 0;
          for (const rule of preset.kinds) {
            total += rule.weight;
            if (rule.kind.startsWith('tree_')) trees += rule.weight;
          }
          const share = total > 0 ? trees / total : 0;
          density = Math.min(
            0.9,
            preset.fill * share * ((CROWN_CELL_M * CROWN_CELL_M) / (slotM * slotM)),
          );
        }
      }
      table[b * NG + g] = density;
    });
  });
  return table;
}

interface Prepared {
  cols: number;
  rows: number;
  cellM: number;
  ground: Uint8Array; // GROUND_TYPES index per 1 m cell
  edge: Uint8Array; // 1 = the cell touches another edge group
  waterDist: Float32Array; // water cells: m to the nearest land
  landDist: Float32Array; // land cells: m to the nearest water
  signed: Float32Array; // waterDist − landDist, box-blurred (smooth shore lines)
  biome: Uint8Array | null; // BIOMES index per biome cell
  biomeCols: number;
  biomeRows: number;
  biomeCellM: number;
  height: DecodedHeightField | null;
  shade: Float32Array | null; // hill-shade multiplier per height sample
}

function prepare(scene: ZoneScene): Prepared {
  const { cols, rows, cell_size_m: cellM, palette, runs } = scene.ground;
  const raw = decodeGroundRuns(runs, cols * rows);
  const paletteToType = palette.map((type) => G[type]);
  const ground = new Uint8Array(cols * rows);
  for (let i = 0; i < raw.length; i++) ground[i] = paletteToType[raw[i] as number] ?? G.grass;

  const water = new Uint8Array(cols * rows);
  const land = new Uint8Array(cols * rows);
  for (let i = 0; i < ground.length; i++) {
    const isWater = ground[i] === G.water;
    water[i] = isWater ? 1 : 0;
    land[i] = isWater ? 0 : 1;
  }
  const waterDist = chamferDistance(land, cols, rows, cellM, 40);
  const landDist = chamferDistance(water, cols, rows, cellM, 8);
  const signed = new Float32Array(cols * rows);
  for (let i = 0; i < signed.length; i++) {
    signed[i] = (waterDist[i] as number) - (landDist[i] as number);
  }
  boxBlur(signed, cols, rows, SHORE_BLUR_CELLS);

  const edge = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const group = EDGE_GROUP[GROUND_TYPES[ground[i] as number] as GroundType];
      const differs = (j: number) =>
        EDGE_GROUP[GROUND_TYPES[ground[j] as number] as GroundType] !== group;
      if (
        (c > 0 && differs(i - 1)) ||
        (c < cols - 1 && differs(i + 1)) ||
        (r > 0 && differs(i - cols)) ||
        (r < rows - 1 && differs(i + cols))
      ) {
        edge[i] = 1;
      }
    }
  }

  let biome: Uint8Array | null = null;
  let biomeCols = 1;
  let biomeRows = 1;
  let biomeCellM = Math.max(scene.width_m, scene.depth_m, 1);
  if (scene.biome) {
    try {
      const cells = decodeGroundRuns(scene.biome.runs, scene.biome.cols * scene.biome.rows);
      const map = scene.biome.palette.map((name) => Math.max(0, BIOMES.indexOf(name)));
      biome = new Uint8Array(cells.length);
      for (let i = 0; i < cells.length; i++) biome[i] = map[cells[i] as number] ?? B_VALLEY;
      biomeCols = scene.biome.cols;
      biomeRows = scene.biome.rows;
      biomeCellM = scene.biome.cell_size_m;
    } catch {
      biome = null;
    }
  }

  let height: DecodedHeightField | null = null;
  let shade: Float32Array | null = null;
  if (scene.height) {
    try {
      height = decodeHeightField(scene.height);
    } catch {
      height = null;
    }
  }
  if (height) {
    const { cols: hc, rows: hr, spacing, heights } = height;
    shade = new Float32Array(hc * hr);
    const at = (i: number, j: number) =>
      heights[Math.min(Math.max(j, 0), hr - 1) * hc + Math.min(Math.max(i, 0), hc - 1)] as number;
    for (let j = 0; j < hr; j++) {
      for (let i = 0; i < hc; i++) {
        const dx = ((at(i + 1, j) - at(i - 1, j)) / (2 * spacing)) * RELIEF_EXAGGERATION;
        const dz = ((at(i, j + 1) - at(i, j - 1)) / (2 * spacing)) * RELIEF_EXAGGERATION;
        const len = Math.sqrt(dx * dx + 1 + dz * dz);
        const lambert = (-dx * LIGHT.x + LIGHT.y - dz * LIGHT.z) / len;
        const relative = lambert / LIGHT.y; // 1 on flat ground
        shade[j * hc + i] = Math.min(
          1.28,
          Math.max(DARKEST_SHADE, 1 + (relative - 1) * RELIEF_SHARE),
        );
      }
    }
  }
  return {
    cols,
    rows,
    cellM,
    ground,
    edge,
    waterDist,
    landDist,
    signed,
    biome,
    biomeCols,
    biomeRows,
    biomeCellM,
    height,
    shade,
  };
}

/**
 * Starts painting `scene`; call `step` until it returns true (`atlas.ts` slices it over frames,
 * tests and photo mode may paint in one go with `step(Infinity)`).
 */
export function createAtlasPainter(
  scene: ZoneScene,
  options: AtlasPaintOptions = {},
): AtlasPainter {
  const k = atlasPxPerM(scene.width_m, scene.depth_m, options.pxPerM, options.maxPx);
  const width = Math.max(1, Math.round(scene.width_m * k));
  const height = Math.max(1, Math.round(scene.depth_m * k));
  const data = new Uint8ClampedArray(width * height * 4);
  const raster: AtlasRaster = { width, height, pxPerM: k, data };

  let prepared: Prepared | null = null;
  let broken = false;
  try {
    prepared = prepare(scene);
  } catch {
    broken = true;
  }
  const pigment = groundPigmentTable();
  const density = treeDensityTable();
  let row = 0;
  let prevHeights = new Float32Array(width);
  let curHeights = new Float32Array(width);
  let prevBand = new Int16Array(width);
  let curBand = new Int16Array(width);

  const biomeAt = (p: Prepared, x: number, z: number): number => {
    if (!p.biome) return B_VALLEY;
    const c = Math.min(p.biomeCols - 1, Math.max(0, Math.floor(x / p.biomeCellM)));
    const r = Math.min(p.biomeRows - 1, Math.max(0, Math.floor(z / p.biomeCellM)));
    return p.biome[r * p.biomeCols + c] as number;
  };
  const groundAt = (p: Prepared, x: number, z: number): number => {
    const c = Math.min(p.cols - 1, Math.max(0, Math.floor(x / p.cellM)));
    const r = Math.min(p.rows - 1, Math.max(0, Math.floor(z / p.cellM)));
    return p.ground[r * p.cols + c] as number;
  };

  /** Ground of the nearest non-water cell next to (x, z) (towards the pixel's corner). */
  const landNear = (p: Prepared, x: number, z: number): number => {
    const cell = p.cellM;
    const sx = x / cell - Math.floor(x / cell) < 0.5 ? -cell : cell;
    const sz = z / cell - Math.floor(z / cell) < 0.5 ? -cell : cell;
    for (const [ox, oz] of [
      [sx, 0],
      [0, sz],
      [sx, sz],
    ] as const) {
      const ground = groundAt(p, x + ox, z + oz);
      if (ground !== G.water) return ground;
    }
    return G.grass;
  };

  /**
   * Tree crown at (x, z): returns `[inside, light, shadow, biome]` packed into `crown`:
   * inside 0/1, light −1…1 (lit NW side positive), shadow 0/1 (inside a cast shadow), biome.
   */
  const crown = new Float32Array(4);
  const water = new Float32Array(3);
  const crownCols = Math.ceil(width / k / CROWN_CELL_M) + 4;
  const crownRows = Math.ceil(height / k / CROWN_CELL_M) + 4;
  const crownShare = new Float32Array(crownCols * crownRows).fill(Number.NaN);
  /** `crownDensityFactor` of a crown cell, computed once. */
  const shareOf = (gx: number, gz: number, biome: number, x: number, z: number): number => {
    const i = (gz + 2) * crownCols + gx + 2;
    const known = crownShare[i];
    if (known !== undefined && !Number.isNaN(known)) return known;
    return (crownShare[i] = crownDensityFactor(BIOMES[biome] as Biome, x, z));
  };
  const crownAt = (p: Prepared, x: number, z: number): void => {
    crown[0] = 0;
    crown[1] = 0;
    crown[2] = 0;
    crown[3] = B_VALLEY;
    const cx = Math.floor(x / CROWN_CELL_M);
    const cz = Math.floor(z / CROWN_CELL_M);
    let best = 2;
    let shadowBest = 2;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const gx = cx + dx;
        const gz = cz + dz;
        const fx = (gx + 0.15 + hash2(gx, gz, 11) * 0.7) * CROWN_CELL_M;
        const fz = (gz + 0.15 + hash2(gx, gz, 12) * 0.7) * CROWN_CELL_M;
        const b = biomeAt(p, fx, fz);
        const g = groundAt(p, fx, fz);
        const chance = density[b * NG + g] as number;
        const roll = hash2(gx, gz, 13);
        if (chance <= 0 || roll >= 0.9 || scatterCleared(fx, fz)) continue;
        if (roll >= chance * shareOf(gx, gz, b, fx, fz)) continue;
        const radius = (g === G.forest ? 1.35 : 1.05) + hash2(gx, gz, 14) * 0.8;
        const ox = (x - fx) / radius;
        const oz = (z - fz) / radius;
        const d = ox * ox + oz * oz;
        if (d < 1 && d < best) {
          best = d;
          crown[0] = 1;
          crown[1] = -(ox + oz) * 0.5 + (1 - d) * 0.25;
          crown[3] = b;
        }
        const sx = (x - CROWN_SHADOW_M - fx) / radius;
        const sz = (z - CROWN_SHADOW_M - fz) / radius;
        const sd = sx * sx + sz * sz;
        if (sd < 1 && sd < shadowBest) shadowBest = sd;
      }
    }
    if (shadowBest < 1) crown[2] = 1;
  };

  /** M6.3: closed mountain slices take the parchment of the map border. */
  const closedAt = prepared ? closedLandOf(scene) : null;
  const volcano = prepared
    ? volcanoPaintOf(
        scene,
        (x, z) => {
          const at = groundAt(prepared as Prepared, x, z);
          return at === G.ash || at === G.ember;
        },
        valueNoise,
      )
    : null;
  const own: Pixel = [0, 0, 0];

  const paintRow = (p: Prepared, py: number) => {
    const z = (py + 0.5) / k;
    const hasHeight = p.height !== null;
    const burnt = volcano?.touches(z) ? volcano : null;
    for (let px = 0; px < width; px++) {
      const x = (px + 0.5) / k;
      // Organic edges: the ground is looked up through a small noise warp (± ~0.6 cell), so
      // boundaries between ground types wobble like brush strokes instead of 1 m stairs.
      const wx = x + (valueNoise(x / 3.2, z / 3.2, 61) - 0.5) * EDGE_WARP_M;
      const wz = z + (valueNoise(x / 3.2, z / 3.2, 62) - 0.5) * EDGE_WARP_M;
      const cellIndex =
        Math.min(p.rows - 1, Math.max(0, Math.floor(wz / p.cellM))) * p.cols +
        Math.min(p.cols - 1, Math.max(0, Math.floor(wx / p.cellM)));
      let g = p.ground[cellIndex] as number;
      // Smooth shore: near the water's edge the blurred signed distance (water + / land −),
      // sampled bilinearly, decides water or land per pixel (curves instead of 1 m stairs).
      const nearShore =
        (p.waterDist[cellIndex] as number) <= SHORE_BAND_M &&
        (p.landDist[cellIndex] as number) <= SHORE_BAND_M;
      const signed = nearShore
        ? sampleField(p.signed, p.cols, p.rows, p.cellM, x, z)
        : g === G.water
          ? (p.waterDist[cellIndex] as number)
          : -(p.landDist[cellIndex] as number);
      if (nearShore) {
        if (g === G.water && signed <= 0) g = landNear(p, x, z);
        else if (g !== G.water && signed > 0 && g !== G.bridge && g !== G.boardwalk) g = G.water;
      }
      // Biomes bleed into each other along a wavy, noisy line (two warped samples averaged).
      const warpX = (valueNoise(x / 22, z / 22, 51) - 0.5) * 44;
      const warpZ = (valueNoise(x / 22, z / 22, 52) - 0.5) * 44;
      const b = biomeAt(p, x + warpX, z + warpZ);
      const b2 = biomeAt(p, x - warpZ * 0.7, z + warpX * 0.7);
      const at = (b * NG + g) * 3;
      const at2 = (b2 * NG + g) * 3;
      let r = ((pigment[at] as number) + (pigment[at2] as number)) / 2;
      let gg = ((pigment[at + 1] as number) + (pigment[at2 + 1] as number)) / 2;
      let bb = ((pigment[at + 2] as number) + (pigment[at2 + 2] as number)) / 2;
      const h = hasHeight ? heightFieldAt(p.height as DecodedHeightField, x, z) : 0;
      curHeights[px] = h;
      const band = Math.floor(h / CONTOUR_STEP_M);
      curBand[px] = band;

      if (g === G.water) {
        const dist = nearShore
          ? Math.max(0, signed)
          : sampleField(p.waterDist, p.cols, p.rows, p.cellM, x, z);
        waterPigment(water, dist, r, gg, bb);
        [r, gg, bb] = [water[0] as number, water[1] as number, water[2] as number];
      } else {
        // Ink line and damp darkening on the land side of the shore.
        const shore = nearShore
          ? Math.max(0, -signed)
          : sampleField(p.landDist, p.cols, p.rows, p.cellM, x, z);
        if (shore < 1.6) {
          const a = (1 - shore / 1.6) * 0.34;
          r += (INK[0] - r) * a;
          gg += (INK[1] - gg) * a;
          bb += (INK[2] - bb) * a;
        }
        // Elevation tint: high ground pales towards stone and sky.
        if (h > 22 && g !== G.snow) {
          const a = Math.min(0.38, (h - 22) / 140);
          r += (196 - r) * a;
          gg += (192 - gg) * a;
          bb += (182 - bb) * a;
        }
        let light = 1;
        if (p.shade && p.height) {
          const shade = (light = sampleField(
            p.shade,
            p.height.cols,
            p.height.rows,
            p.height.spacing,
            x + p.height.spacing / 2,
            z + p.height.spacing / 2,
          ));
          r *= shade;
          gg *= shade;
          bb *= shade * (shade < 1 ? 1.04 : 1); // cool shadows
        }
        if (p.edge[cellIndex]) {
          const a = 0.1 + valueNoise(x / 3, z / 3, 21) * 0.08;
          r *= 1 - a;
          gg *= 1 - a;
          bb *= 1 - a;
        }
        if (burnt) {
          own[0] = r;
          own[1] = gg;
          own[2] = bb;
          burnt.ground(own, x, z, h, light);
          [r, gg, bb] = own;
        }
        if (g === G.ember) {
          const v = valueNoise(x / 2.5, z / 2.5, 31) + valueNoise(x / 9, z / 9, 32) * 0.5;
          const vein = 1 - Math.abs(v - 0.75) / 0.09;
          if (vein > 0) {
            r += (EMBER_GLOW[0] - r) * vein;
            gg += (EMBER_GLOW[1] - gg) * vein;
            bb += (EMBER_GLOW[2] - bb) * vein;
          }
        }
        if (g === G.bridge || g === G.boardwalk) {
          const plank = Math.floor((x + z) * 2.2) & 1;
          if (plank) {
            r *= 0.88;
            gg *= 0.88;
            bb *= 0.88;
          }
        }
        // Tree crowns with cast shadows (forest ground and the regions' scatter grounds).
        if ((density[b * NG + g] as number) > 0 || p.edge[cellIndex]) {
          crownAt(p, x, z);
          if (crown[0]) {
            const tree = TREE_COLORS[BIOMES[crown[3] as number] as Biome];
            const light = crown[1] as number;
            const f = 1 + light * 0.55;
            r = tree[0] * f;
            gg = tree[1] * f;
            bb = tree[2] * f;
            if (p.shade && p.height) {
              // Crowns on a shaded slope stay darker too (softened).
              const shade = sampleField(
                p.shade,
                p.height.cols,
                p.height.rows,
                p.height.spacing,
                x + p.height.spacing / 2,
                z + p.height.spacing / 2,
              );
              const s = 1 + (shade - 1) * 0.6;
              r *= s;
              gg *= s;
              bb *= s;
            }
          } else if (crown[2]) {
            r *= 0.72;
            gg *= 0.74;
            bb *= 0.78;
          }
        }
      }

      const closed = closedAt && g !== G.water ? closedAt(x, z) : 0;
      if (closed > 0) {
        r += (PARCHMENT[0] - r) * closed;
        gg += (PARCHMENT[1] - gg) * closed;
        bb += (PARCHMENT[2] - bb) * closed;
      }

      // Contour lines (land only, not on steep cliffs where they would merge into a smear).
      if (hasHeight && g !== G.water && py > 0 && px > 0 && closed < 0.3) {
        const left = curBand[px - 1] as number;
        const up = prevBand[px] as number;
        if (band !== left || band !== up) {
          const steep =
            Math.abs(h - (curHeights[px - 1] as number)) +
            Math.abs(h - (prevHeights[px] as number));
          if (steep * k < 3.2) {
            const top = Math.max(band, left, up);
            const index = (top * CONTOUR_STEP_M) % CONTOUR_INDEX_M === 0;
            const a = index ? 0.34 : 0.13;
            r += (CONTOUR[0] - r) * a;
            gg += (CONTOUR[1] - gg) * a;
            bb += (CONTOUR[2] - bb) * a;
          }
        }
      }

      if (burnt) {
        own[0] = r;
        own[1] = gg;
        own[2] = bb;
        burnt.plume(own, x, z);
        [r, gg, bb] = own;
      }

      // Watercolour: large soft blotches, finer bleed, paper grain and a paper glaze.
      const o = (py * width + px) * 4;
      paperWash(data, o, r, gg, bb, blotchAt(x, z), hash2(px, py, GRAIN_SALT));
    }
    const swapH = prevHeights;
    prevHeights = curHeights;
    curHeights = swapH;
    const swapB = prevBand;
    prevBand = curBand;
    curBand = swapB;
  };

  const flatFill = () => {
    for (let i = 0; i < data.length; i += 4) {
      data[i] = PAPER[0];
      data[i + 1] = PAPER[1];
      data[i + 2] = PAPER[2];
      data[i + 3] = 255;
    }
  };
  if (broken) {
    flatFill();
    row = height;
  }

  return {
    raster,
    get rowsDone() {
      return row;
    },
    get done() {
      return row >= height;
    },
    step(rows) {
      if (!prepared || row >= height) return true;
      const end = Math.min(height, row + Math.max(1, Math.floor(Math.min(rows, height))));
      for (; row < end; row++) paintRow(prepared, row);
      // The look-up grids are only needed while painting.
      if (row >= height) prepared = null;
      return row >= height;
    },
  };
}
