/**
 * M6.2 world terrain geometry (docs/milestones/M6.2.md §10.2): lazy near tiles of 64 m at 1 m (2 m
 * farther out) with skirts against cracks, plus one far mesh of the whole height field. Pure
 * geometry maths (tested); the tile manager and materials live in `world-terrain.ts` and
 * `terrain-world-material.ts`.
 *
 * Per vertex the tiles carry (all compact, normalised bytes except position/normal):
 * - `color`  : the blended flat ground colour × brightness jitter (the `low` look, and the tint the
 *              textured shader shifts each texture channel by);
 * - `splatA`/`splatB`: weights of up to 8 texture channels (one channel per distinct terrain
 *              texture, `TerrainChannelPlan`), so the 15 ground types fit 8 samplers;
 * - `terrainMisc`: x = snow, y = ember, z = wet ground, w = walkway share (no slope rock on roads).
 */
import { GROUND_TYPES, type GroundType, type WorldVisuals } from '@ronnage/content-schema';
import {
  Box3,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Sphere,
  Uint8BufferAttribute,
  Uint16BufferAttribute,
  Uint32BufferAttribute,
  Vector3,
} from 'three';
import { contactFactor, type ContactShadow } from './contact-shadow';
import { CROP_KINDS, cropAt } from '@ronnage/shared';
import { CROP_COLORS } from './crop-model';
import { GROUND_COLORS, hash01 } from './ground-palette';
import { standFloor } from './stand-floor';
import { REGIONS_FROM_Z, REGION_COLORS, regionShare, type RegionShare } from './region-ground';
import { seaFieldOf, type SeaField } from './sea-field';
import { SOUTH_FROM_Z } from './south-look';
import type { TerrainHeights } from './terrain-heights';
import { insidePaving, type TownPaving } from './town-paving';

/** Edge of one near tile (m); a multiple of the 4 m height-field spacing. */
export const TERRAIN_TILE_M = 64;
/** Most texture channels (samplers) of the terrain shader. */
export const TERRAIN_CHANNELS = 8;
/** Skirt drop below the tile edge (m per metre of vertex step). */
const SKIRT_DROP_M = 1.5;
/** Relative brightness jitter of vertex colours (±), same as the M4.3 terrain. */
const COLOR_JITTER = 0.07;
/** Round 2 lushness: curvature span (m) and gain (per 1/m). */
const LUSH_SPAN_M = 6;
const LUSH_GAIN = 40;
/** Salt of the brightness jitter (terrain.ts `COLOR_SALT`). */
const COLOR_SALT = 2;

/**
 * Round 4 wet shore band: ground within `SHORE_WET_CELLS` cells of water and at most
 * `SHORE_WET_RISE_M` above its level darkens (wet), fading with the distance (0–1). Pure.
 */
const SHORE_WET_CELLS = 3;
const SHORE_WET_RISE_M = 0.9;
const SHORE_DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
] as const;
export function shoreWetness(heights: TerrainHeights, ix: number, iz: number, y: number): number {
  const { cols, rows } = heights.ground;
  const water = heights.water;
  for (let d = 1; d <= SHORE_WET_CELLS; d++) {
    for (const [dx, dz] of SHORE_DIRS) {
      const col = ix + dx * d - (dx > 0 ? 1 : 0);
      const row = iz + dz * d - (dz > 0 ? 1 : 0);
      if (col < 0 || row < 0 || col >= cols || row >= rows) continue;
      const level = water[row * cols + col] as number;
      if (Number.isNaN(level)) continue;
      const rise = y - level;
      if (rise > SHORE_WET_RISE_M || rise < -0.5) continue;
      const t = 1 - (d - 1) / SHORE_WET_CELLS;
      return t * (1 - Math.max(rise, 0) / SHORE_WET_RISE_M);
    }
  }
  return 0;
}

/** Which texture channel draws each ground type (8 samplers for 15 types). */
export interface TerrainChannelPlan {
  /** Texture asset id per channel (null = no texture: the flat colour). */
  readonly textures: readonly (string | null)[];
  /** Channel of every `GROUND_TYPES` entry. */
  readonly channelOf: Readonly<Record<GroundType, number>>;
  /** The ground type whose flat colour is the channel's base tint (first type using it). */
  readonly baseType: readonly GroundType[];
}

/** Channels without textures (tests, bundles without assets): related M4 types share. */
const DEFAULT_CHANNEL: Readonly<Record<GroundType, number>> = {
  grass: 0,
  forest: 1,
  dirt: 2,
  cobble: 3,
  water: 4,
  rock: 5,
  bridge: 2,
  ford: 6,
  sand: 6,
  mud: 2,
  heath: 1,
  boardwalk: 2,
  ash: 5,
  ember: 5,
  snow: 5,
  field: 2,
  salt: 6,
  tideflat: 6,
  gully: 2,
};

/**
 * One channel per distinct texture of `visuals.terrain.layers`, in `GROUND_TYPES` order (so the
 * M4 types keep their own textures and the M6.2 types reuse them tinted, ADR 0039 §6). Types
 * beyond 8 distinct textures, and types without a layer, use the default related channel. Pure.
 */
export function planTerrainChannels(visuals: WorldVisuals | null): TerrainChannelPlan {
  const textures: (string | null)[] = [];
  const baseType: GroundType[] = [];
  const channelOf = {} as Record<GroundType, number>;
  if (!visuals) {
    for (const type of GROUND_TYPES) channelOf[type] = DEFAULT_CHANNEL[type];
    for (let c = 0; c < 7; c++) {
      textures.push(null);
      baseType.push(GROUND_TYPES.find((type) => DEFAULT_CHANNEL[type] === c) ?? 'grass');
    }
    return { textures, channelOf, baseType };
  }
  const pending: GroundType[] = [];
  for (const type of GROUND_TYPES) {
    const id = visuals.terrain.layers[type];
    if (!id) {
      pending.push(type);
      continue;
    }
    let channel = textures.indexOf(id);
    if (channel < 0 && textures.length < TERRAIN_CHANNELS) {
      channel = textures.push(id) - 1;
      baseType.push(type);
    }
    if (channel < 0) pending.push(type);
    else channelOf[type] = channel;
  }
  for (const type of pending) {
    // The related M4 type's channel (always defined: M4 types come first).
    const related = GROUND_TYPES.find(
      (other) => DEFAULT_CHANNEL[other] === DEFAULT_CHANNEL[type] && channelOf[other] !== undefined,
    );
    channelOf[type] = related ? channelOf[related] : 0;
  }
  if (textures.length === 0) {
    textures.push(null);
    baseType.push('grass');
  }
  return { textures, channelOf, baseType };
}

/**
 * M6.3: with fewer than 8 texture channels the last weight (`splatB.w`) carries the share of `field`
 * ground, so the shader can draw rows, strips and wind waves without another attribute.
 */
export function hasFieldShare(plan: { readonly textures: readonly unknown[] }): boolean {
  return plan.textures.length < TERRAIN_CHANNELS;
}

/** Per palette index lookups of a channel plan (precomputed; no allocation per vertex). */
interface PaletteLookups {
  readonly channel: Uint8Array;
  /** Linear flat colours, 3 per palette entry. */
  readonly color: Float32Array;
  readonly snow: Uint8Array;
  readonly ember: Uint8Array;
  readonly wet: Uint8Array;
  readonly walkway: Uint8Array;
}

const WET_TYPES: ReadonlySet<GroundType> = new Set(['water', 'mud', 'ford']);
const WALKWAY_TYPES: ReadonlySet<GroundType> = new Set(['dirt', 'cobble', 'bridge', 'boardwalk']);

function paletteLookups(palette: readonly GroundType[], plan: TerrainChannelPlan): PaletteLookups {
  const n = palette.length;
  const out = {
    channel: new Uint8Array(n),
    color: new Float32Array(n * 3),
    snow: new Uint8Array(n),
    ember: new Uint8Array(n),
    wet: new Uint8Array(n),
    walkway: new Uint8Array(n),
  };
  const color = new Color();
  palette.forEach((type, i) => {
    out.channel[i] = plan.channelOf[type];
    color.setHex(GROUND_COLORS[type]);
    out.color[i * 3] = color.r;
    out.color[i * 3 + 1] = color.g;
    out.color[i * 3 + 2] = color.b;
    out.snow[i] = type === 'snow' ? 1 : 0;
    out.ember[i] = type === 'ember' ? 1 : 0;
    out.wet[i] = WET_TYPES.has(type) ? 1 : 0;
    out.walkway[i] = WALKWAY_TYPES.has(type) ? 1 : 0;
  });
  return out;
}

/** M6.3: the bed off a beach is sand out to this shore distance (m), its edge frayed by the second. */
const SEA_BED_SAND_M = 13;
const SEA_BED_FRAY_M = 9;

/**
 * M6.3: palette with drawn-only entries: the sandy sea bed (`seaBedCell` picks it for water cells off a
 * beach, so the shallows shine through as sand instead of the dark stream bed) and one entry per crop
 * of a field (`cropEntry`).
 */
function extendedPalette(palette: readonly GroundType[]): GroundType[] {
  return [...palette, 'sand', ...CROP_KINDS.map((): GroundType => 'field')];
}
/** Offset of the crop entries behind the sand bed, by kind (`CROP_KINDS`). */
const cropEntry = (x: number, z: number): number => 1 + CROP_KINDS.indexOf(cropAt(x, z).kind);
function seaBedCell(sea: SeaField, col: number, row: number): boolean {
  const j = row - sea.row0;
  if (j < 0 || j >= sea.rows) return false;
  const i = j * sea.stride + col;
  return (
    (sea.weight[i] as number) > 0.5 &&
    (sea.beach[i] as number) > 0.5 &&
    (sea.distance[i] as number) < SEA_BED_SAND_M + (featherHash(col, row, 7) - 0.5) * SEA_BED_FRAY_M
  );
}

/** Replaces the flat colour of one palette entry. */
function setLookupColor(lookups: PaletteLookups, entry: number, hex: number): void {
  const color = new Color(hex);
  lookups.color[entry * 3] = color.r;
  lookups.color[entry * 3 + 1] = color.g;
  lookups.color[entry * 3 + 2] = color.b;
}

/** M6.4: the flat colours of the two regions of the coast, 3 per palette entry like `PaletteLookups.color`. */
function regionLookups(palette: readonly GroundType[], base: Float32Array) {
  const of = (region: 'flats' | 'cliffs'): Float32Array => {
    const out = Float32Array.from(base);
    const color = new Color();
    palette.forEach((type, i) => {
      const hex = REGION_COLORS[region][type];
      if (hex === undefined) return;
      color.setHex(hex);
      out.set([color.r, color.g, color.b], i * 3);
    });
    return out;
  };
  return { flats: of('flats'), cliffs: of('cliffs') };
}
type RegionLookups = ReturnType<typeof regionLookups>;

/** Channel `c` of the colour of palette entry `p` where the regions have the shares `at`. */
const regionColor = (
  color: Float32Array,
  regions: RegionLookups,
  at: RegionShare,
  p: number,
  c: number,
): number => {
  const i = p * 3 + c;
  const plain = color[i] as number;
  return (
    plain +
    ((regions.flats[i] as number) - plain) * at.flats +
    ((regions.cliffs[i] as number) - plain) * at.cliffs
  );
};

/** Writes the shares of vertex `v` as bytes. */
function writeShare(out: Uint8Array, v: number, share: RegionShare): void {
  out[v * 4] = toByte(share.flats);
  out[v * 4 + 1] = toByte(share.cliffs);
  out[v * 4 + 2] = toByte(share.coast);
}

/** P1: the mud of a gully runs out into the sand over this distance from a ridge that crosses it (m). */
const GULLY_END_M = [4, 9, 14] as const;
/** P1: how much of the colour of the shoal a vertex in a gully takes near a ridge (0–1); null in a map without gullies. */
function gullyEnds(
  { cells, cellSize, cols, palette, rows }: TerrainHeights['ground'],
  color: Float32Array,
) {
  const [mud, ridge, shoal] = [
    palette.indexOf('gully'),
    palette.indexOf('sand'),
    palette.indexOf('tideflat'),
  ];
  if (mud < 0 || ridge < 0 || shoal < 0) return null;
  const typeAt = (col: number, row: number): number =>
    col < 0 || row < 0 || col >= cols || row >= rows ? -1 : (cells[row * cols + col] as number);
  const at = (ix: number, iz: number): number => {
    // The feathered border counts too, so ask a little around.
    if (![-2, 0, 2].some((d) => typeAt(ix + d, iz) === mud || typeAt(ix, iz + d) === mud)) return 0;
    let sum = 0;
    for (const reach of GULLY_END_M) {
      let met = 0;
      for (let k = 0; k < 12; k++) {
        const angle = (k * Math.PI) / 6;
        const col = ix + Math.round((Math.sin(angle) * reach) / cellSize);
        const row = iz + Math.round((Math.cos(angle) * reach) / cellSize);
        if (typeAt(col, row) === ridge) met++;
      }
      sum += Math.min(met / 2, 1);
    }
    return (sum / GULLY_END_M.length) * 0.9;
  };
  const i = shoal * 3;
  return { at, shoal: [color[i] ?? 0, color[i + 1] ?? 0, color[i + 2] ?? 0] as const };
}

/** Brightness jitter of vertex (ix, iz) (the M4.3 `vertexShade`). */
function shadeOf(ix: number, iz: number): number {
  return 1 + (hash01(ix, iz, COLOR_SALT) * 2 - 1) * COLOR_JITTER;
}

const toByte = (value: number) => Math.round(Math.min(Math.max(value, 0), 1) * 255);

/** Tile (tx, tz) covers x in [tx·64, tx·64 + 64), clipped to the ground grid. */
export interface TileSpec {
  readonly tx: number;
  readonly tz: number;
  /** Vertex step in metres (1 near, 2 farther out, `SUNK_TILE_STEP` under the open sea). */
  readonly step: TileStep;
}

export type TileStep = 1 | 2 | 8;
/** M6.3: vertex step (m) of a tile that lies wholly under the open sea. */
export const SUNK_TILE_STEP = 8;
/** Shore distance (m) from which the sea hides its bed (`SEA_LOOK.opaqueM`). */
const SUNK_SHORE_M = 20;

/** M6.3: whether tile (tx, tz) is nothing but deep open sea: its bed is never seen in detail. Pure. */
export function tileUnderSea(heights: TerrainHeights, tx: number, tz: number): boolean {
  const { ground } = heights;
  const sea = seaFieldOf(ground);
  if (!sea) return false;
  const size = Math.round(TERRAIN_TILE_M / ground.cellSize);
  const col1 = Math.min((tx + 1) * size, ground.cols);
  const row1 = Math.min((tz + 1) * size, ground.rows);
  if (tz * size < sea.row0) return false;
  for (let row = tz * size; row <= row1; row += 4) {
    for (let col = tx * size; col <= col1; col += 4) {
      const i = (row - sea.row0) * sea.stride + col;
      if ((sea.weight[i] as number) < 1 || (sea.distance[i] as number) < SUNK_SHORE_M) return false;
    }
  }
  return true;
}

/** Built tile data (typed arrays; `tileGeometry` wraps them for three). */
export interface TileArrays {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colors: Uint8Array;
  readonly splatA: Uint8Array;
  readonly splatB: Uint8Array;
  readonly misc: Uint8Array;
  /** M6.4: shares of Slaniska, Vraní útesy and the whole coast, one byte spare. */
  readonly region: Uint8Array;
  readonly index: Uint16Array | Uint32Array;
  /** Vertices of the grid part (the skirt follows). */
  readonly gridVertices: number;
  readonly minY: number;
  readonly maxY: number;
}

/**
 * Vertex data of one tile: an (n + 1)² grid at `step` m with heights `groundAt` (field + cosmetic,
 * exactly the shared height model), smooth normals from the neighbouring heights, ground colours
 * and channel weights from the ground cells within `step` of each vertex, and a skirt hanging
 * `SKIRT_DROP_M · step` below every edge. Pure.
 */
export function buildTileArrays(
  heights: TerrainHeights,
  plan: TerrainChannelPlan,
  spec: TileSpec,
  contact: ContactShadow | null = null,
  /** M6.3: inside a walled town the ground borders are cut sharp instead of feathered. */
  paving: TownPaving | null = null,
): TileArrays {
  const { ground } = heights;
  const { cols, rows, cells, cellSize } = ground;
  const sea = seaFieldOf(ground);
  const waterType = ground.palette.indexOf('water');
  const sandBed = ground.palette.length;
  const fieldType = ground.palette.indexOf('field');
  const lookups = paletteLookups(extendedPalette(ground.palette), plan);
  CROP_KINDS.forEach((kind, i) => setLookupColor(lookups, sandBed + 1 + i, CROP_COLORS[kind]));
  const regions = regionLookups(ground.palette, lookups.color);
  const gully = gullyEnds(ground, lookups.color);
  const share: RegionShare = { flats: 0, cliffs: 0, coast: 0 };
  const fieldShare = hasFieldShare(plan);
  const step = spec.step;
  const x0 = spec.tx * TERRAIN_TILE_M;
  const z0 = spec.tz * TERRAIN_TILE_M;
  const widthM = Math.min(TERRAIN_TILE_M, cols * cellSize - x0);
  const depthM = Math.min(TERRAIN_TILE_M, rows * cellSize - z0);
  const nx = Math.max(1, Math.round(widthM / step));
  const nz = Math.max(1, Math.round(depthM / step));
  const gx = nx + 1;
  const gz = nz + 1;
  const gridVertices = gx * gz;
  const skirtVertices = 2 * (gx + gz);
  const total = gridVertices + skirtVertices;

  // Heights with a one-vertex border for the normals.
  const bw = gx + 2;
  const bordered = new Float32Array(bw * (gz + 2));
  const stride = cols + 1;
  const vertexHeight = (vx: number, vz: number): number => {
    const ix = Math.min(Math.max(vx, 0), cols);
    const iz = Math.min(Math.max(vz, 0), rows);
    return (
      heights.fieldAt(ix * cellSize, iz * cellSize) + (heights.cosmetic[iz * stride + ix] as number)
    );
  };
  const vx0 = Math.round(x0 / cellSize);
  const vz0 = Math.round(z0 / cellSize);
  const vstep = Math.round(step / cellSize);
  for (let j = -1; j <= gz; j++) {
    for (let i = -1; i <= gx; i++) {
      bordered[(j + 1) * bw + (i + 1)] = vertexHeight(vx0 + i * vstep, vz0 + j * vstep);
    }
  }

  const positions = new Float32Array(total * 3);
  const normals = new Float32Array(total * 3);
  const colors = new Uint8Array(total * 4);
  const splatA = new Uint8Array(total * 4);
  const splatB = new Uint8Array(total * 4);
  const misc = new Uint8Array(total * 4);
  const region = new Uint8Array(total * 4);
  const weights = new Float32Array(TERRAIN_CHANNELS);
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  // Round 3: at least 2 cells on each side (a 2–3 m feathered transition instead of hard 1 m
  // ground borders: plaza edges, paths, biome seams), the window jittered per vertex by ±1 cell
  // so the feather is noisy, not a straight blur.
  const feather = Math.max(vstep, FEATHER_CELLS);

  for (let j = 0; j < gz; j++) {
    for (let i = 0; i < gx; i++) {
      const v = j * gx + i;
      const ix = vx0 + i * vstep;
      const iz = vz0 + j * vstep;
      const y = bordered[(j + 1) * bw + (i + 1)] as number;
      positions[v * 3] = ix * cellSize;
      positions[v * 3 + 1] = y;
      positions[v * 3 + 2] = iz * cellSize;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const hl = bordered[(j + 1) * bw + i] as number;
      const hr = bordered[(j + 1) * bw + i + 2] as number;
      const hu = bordered[j * bw + i + 1] as number;
      const hd = bordered[(j + 2) * bw + i + 1] as number;
      const nxv = hl - hr;
      const nyv = 2 * step;
      const nzv = hu - hd;
      const length = Math.hypot(nxv, nyv, nzv);
      normals[v * 3] = nxv / length;
      normals[v * 3 + 1] = nyv / length;
      normals[v * 3 + 2] = nzv / length;

      weights.fill(0);
      let r = 0;
      let g = 0;
      let b = 0;
      let snow = 0;
      let ember = 0;
      let wet = 0;
      let walkway = 0;
      let field = 0;
      let count = 0;
      const sharp = paving !== null && insidePaving(paving, ix * cellSize, iz * cellSize);
      const radius = sharp ? vstep : feather;
      const jitter = !sharp && vstep < FEATHER_CELLS;
      const regional = iz * cellSize >= REGIONS_FROM_Z && heights.biome !== null;
      if (regional) {
        regionShare(heights.biomeAt, ix * cellSize, iz * cellSize, share);
        writeShare(region, v, share);
      }
      const jx = jitter ? Math.round((featherHash(ix, iz, 1) - 0.5) * 2.2) : 0;
      const jz = jitter ? Math.round((featherHash(ix, iz, 2) - 0.5) * 2.2) : 0;
      for (let dz = -radius; dz < radius; dz++) {
        const row = iz + dz + jz;
        if (row < 0 || row >= rows) continue;
        for (let dx = -radius; dx < radius; dx++) {
          const col = ix + dx + jx;
          if (col < 0 || col >= cols) continue;
          let p = cells[row * cols + col] as number;
          if (sea && p === waterType && seaBedCell(sea, col, row)) {
            p = sandBed;
            wet++;
          } else if (p === fieldType) {
            field++;
            p = sandBed + cropEntry((col + 0.5) * cellSize, (row + 0.5) * cellSize);
          }
          const channel = lookups.channel[p] as number;
          weights[channel] = (weights[channel] as number) + 1;
          if (regional) {
            r += regionColor(lookups.color, regions, share, p, 0);
            g += regionColor(lookups.color, regions, share, p, 1);
            b += regionColor(lookups.color, regions, share, p, 2);
          } else {
            r += lookups.color[p * 3] as number;
            g += lookups.color[p * 3 + 1] as number;
            b += lookups.color[p * 3 + 2] as number;
          }
          snow += lookups.snow[p] as number;
          ember += lookups.ember[p] as number;
          wet += lookups.wet[p] as number;
          walkway += lookups.walkway[p] as number;
          count++;
        }
      }
      if (gully) {
        const ends = gully.at(ix, iz);
        r += (gully.shoal[0] * count - r) * ends;
        g += (gully.shoal[1] * count - g) * ends;
        b += (gully.shoal[2] * count - b) * ends;
      }
      if (count === 0) {
        weights[0] = 1;
        count = 1;
        r = g = b = 0.3;
      }
      // Round 2: baked contact shadow of the props (average of the four cells at the vertex).
      const ao = contact
        ? (contactFactor(contact, ix - 1, iz - 1) +
            contactFactor(contact, ix, iz - 1) +
            contactFactor(contact, ix - 1, iz) +
            contactFactor(contact, ix, iz)) /
          4
        : 1;
      const shade = (shadeOf(ix, iz) * ao) / count;
      // M4.17: under the stands of the dark woods lie leaves and roots, not a lawn.
      const [wx, wz] = [ix * cellSize, iz * cellSize];
      const wood = heights.biome ? standFloor(heights.biomeAt, wx, wz) : 0;
      const stand = wood * (1 - walkway / count);
      colors[v * 4] = toByte(r * shade * (1 - STAND_FLOOR[0] * stand));
      colors[v * 4 + 1] = toByte(g * shade * (1 - STAND_FLOOR[1] * stand));
      colors[v * 4 + 2] = toByte(b * shade * (1 - STAND_FLOOR[2] * stand));
      // Round 2: lushness in the alpha (0.5 = neutral): hollows lush, crests dry (curvature of
      // the relief over ±LUSH_SPAN_M), read by the textured shader's macro tones.
      const px = ix * cellSize;
      const pz = iz * cellSize;
      const lap =
        (heights.fieldAt(px + LUSH_SPAN_M, pz) +
          heights.fieldAt(px - LUSH_SPAN_M, pz) +
          heights.fieldAt(px, pz + LUSH_SPAN_M) +
          heights.fieldAt(px, pz - LUSH_SPAN_M) -
          4 * heights.fieldAt(px, pz)) /
        (LUSH_SPAN_M * LUSH_SPAN_M);
      colors[v * 4 + 3] = toByte(0.5 + Math.min(Math.max(lap * LUSH_GAIN, -0.5), 0.5));
      for (let k = 0; k < 4; k++) {
        splatA[v * 4 + k] = toByte((weights[k] as number) / count);
        splatB[v * 4 + k] = toByte((weights[k + 4] as number) / count);
      }
      if (field > 0 && fieldShare) splatB[v * 4 + 3] = toByte(field / count);
      misc[v * 4] = toByte(snow / count);
      misc[v * 4 + 1] = toByte(ember / count);
      misc[v * 4 + 2] = toByte(Math.max(wet / count, shoreWetness(heights, ix, iz, y)));
      misc[v * 4 + 3] = toByte(walkway / count);
    }
  }

  // Skirt: a copy of every edge vertex, dropped (north, south, west, east edges in order).
  const edge: number[] = [];
  for (let i = 0; i < gx; i++) edge.push(i);
  for (let i = 0; i < gx; i++) edge.push(nz * gx + i);
  for (let j = 0; j < gz; j++) edge.push(j * gx);
  for (let j = 0; j < gz; j++) edge.push(j * gx + nx);
  const drop = SKIRT_DROP_M * step;
  edge.forEach((source, k) => {
    const v = gridVertices + k;
    positions[v * 3] = positions[source * 3] as number;
    positions[v * 3 + 1] = (positions[source * 3 + 1] as number) - drop;
    positions[v * 3 + 2] = positions[source * 3 + 2] as number;
    for (let c = 0; c < 3; c++) normals[v * 3 + c] = normals[source * 3 + c] as number;
    for (let c = 0; c < 4; c++) {
      colors[v * 4 + c] = colors[source * 4 + c] as number;
      splatA[v * 4 + c] = splatA[source * 4 + c] as number;
      splatB[v * 4 + c] = splatB[source * 4 + c] as number;
      misc[v * 4 + c] = misc[source * 4 + c] as number;
      region[v * 4 + c] = region[source * 4 + c] as number;
    }
  });
  minY -= drop;

  const triangles = nx * nz * 2 + 2 * (nx + nz) * 2;
  const index = total > 65_535 ? new Uint32Array(triangles * 3) : new Uint16Array(triangles * 3);
  let t = 0;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * gx + i;
      const b = a + 1;
      const c = a + gx;
      const d = c + 1;
      // Counter-clockwise seen from above (normal +Y); alternate the diagonal for a nicer mesh.
      if ((i + j) % 2 === 0) {
        index.set([a, c, d, a, d, b], t);
      } else {
        index.set([a, c, b, b, c, d], t);
      }
      t += 6;
    }
  }
  const quad = (top0: number, top1: number, low0: number, low1: number, flip: boolean) => {
    if (flip) index.set([top0, low0, top1, top1, low0, low1], t);
    else index.set([top0, top1, low0, top1, low1, low0], t);
    t += 6;
  };
  const north = gridVertices;
  const south = north + gx;
  const west = south + gx;
  const east = west + gz;
  for (let i = 0; i < nx; i++) {
    quad(edge[i] as number, edge[i + 1] as number, north + i, north + i + 1, false);
    quad(edge[gx + i] as number, edge[gx + i + 1] as number, south + i, south + i + 1, true);
  }
  for (let j = 0; j < nz; j++) {
    quad(edge[2 * gx + j] as number, edge[2 * gx + j + 1] as number, west + j, west + j + 1, true);
    quad(
      edge[2 * gx + gz + j] as number,
      edge[2 * gx + gz + j + 1] as number,
      east + j,
      east + j + 1,
      false,
    );
  }
  return {
    positions,
    normals,
    colors,
    splatA,
    splatB,
    misc,
    region,
    index,
    gridVertices,
    minY,
    maxY,
  };
}

/**
 * What a tile needs of the shader: `old` = the land north of the coast, `coast` = also its meadows and banks, `wild` = also everything that is
 * rare: Slaniska, Vraní útesy, the crops, the volcano and the burning cracks, `town` = instead of the fire the paving and the ground of the walled
 * town. A smaller shader draws the same picture faster; `tileLand` only leaves out what would do nothing there. Each land is one more program to
 * compile behind the loading screen, so there are only four.
 */
export type TileLand = 'old' | 'coast' | 'wild' | 'town';
export const TILE_LANDS: readonly TileLand[] = ['old', 'coast', 'wild', 'town'];

/** A rectangle on the ground (m). */
export interface GroundRect {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}

/**
 * Order of the ground among the opaque things (`renderOrder`; whatever stands on it has 0). Trees, houses and people cover up to a third of the
 * land on the picture, and its shader is the dearest of them: drawn after them, a card leaves the covered points out. So the tiles come last, the
 * nearest first, then the far mesh and the mountains behind them. See-through things are drawn after all of this anyway.
 */
export const LAND_ORDER = { tiles: 1, far: 2, ring: 3 } as const;

/** `renderOrder` of a tile so many metres from the focus. Pure. */
export const tileOrder = (distanceM: number): number =>
  LAND_ORDER.tiles + Math.min(distanceM / 10_000, 0.9);

/** Whether two rectangles touch. Pure. */
export const rectsTouch = (a: GroundRect, b: GroundRect): boolean =>
  a.x1 >= b.x0 && a.x0 <= b.x1 && a.z1 >= b.z0 && a.z0 <= b.z1;

const tileRect = (tx: number, tz: number): GroundRect => ({
  x0: tx * TERRAIN_TILE_M,
  z0: tz * TERRAIN_TILE_M,
  x1: (tx + 1) * TERRAIN_TILE_M,
  z1: (tz + 1) * TERRAIN_TILE_M,
});

/** Whether the volcano or a burning crack may reach a tile. Pure. */
export const tileBurns = (tx: number, tz: number, fires: readonly GroundRect[]): boolean =>
  fires.some((rect) => rectsTouch(tileRect(tx, tz), rect));

/** The land of a built tile; `towns` = where paving or town ground may be drawn, `fires` = where the volcano and the cracks reach. Pure. */
export function tileLand(
  { tx, tz }: { readonly tx: number; readonly tz: number },
  { region, splatB }: Pick<TileArrays, 'region' | 'splatB'>,
  plan: TerrainChannelPlan,
  towns: readonly GroundRect[],
  fires: readonly GroundRect[] = [],
): TileLand {
  const tile = tileRect(tx, tz);
  if (towns.some((rect) => rectsTouch(tile, rect))) return 'town';
  if (tileBurns(tx, tz, fires)) return 'wild';
  // Shares of a vertex: Slaniska, Vraní útesy, the whole coast (and one spare).
  if (region.some((share, i) => share > 0 && i % 4 < 2)) return 'wild';
  if (hasFieldShare(plan))
    for (let i = 3; i < splatB.length; i += 4) if ((splatB[i] as number) > 0) return 'wild';
  return tile.z1 > SOUTH_FROM_Z || region.some((share) => share > 0) ? 'coast' : 'old';
}

/** Attribute names of the tile geometry (the material reads them). */
export const TILE_ATTRIBUTES = {
  splatA: 'splatA',
  splatB: 'splatB',
  misc: 'terrainMisc',
  /** M6.4: shares of Slaniska, Vraní útesy and the whole coast (`regionShare`). */
  region: 'terrainRegion',
} as const;

/** three geometry of a tile (bounding volumes set, no further computation). */
export function tileGeometry(arrays: TileArrays): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(arrays.positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(arrays.normals, 3));
  geometry.setAttribute('color', new Uint8BufferAttribute(arrays.colors, 4, true));
  geometry.setAttribute(TILE_ATTRIBUTES.splatA, new Uint8BufferAttribute(arrays.splatA, 4, true));
  geometry.setAttribute(TILE_ATTRIBUTES.splatB, new Uint8BufferAttribute(arrays.splatB, 4, true));
  geometry.setAttribute(TILE_ATTRIBUTES.misc, new Uint8BufferAttribute(arrays.misc, 4, true));
  geometry.setAttribute(TILE_ATTRIBUTES.region, new Uint8BufferAttribute(arrays.region, 4, true));
  geometry.setIndex(
    arrays.index instanceof Uint32Array
      ? new Uint32BufferAttribute(arrays.index, 1)
      : new Uint16BufferAttribute(arrays.index, 1),
  );
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Shortest distance (m) from (x, z) to the rectangle of tile (tx, tz). */
export function tileDistance(tx: number, tz: number, x: number, z: number): number {
  const x0 = tx * TERRAIN_TILE_M;
  const z0 = tz * TERRAIN_TILE_M;
  const dx = Math.max(x0 - x, 0, x - (x0 + TERRAIN_TILE_M));
  const dz = Math.max(z0 - z, 0, z - (z0 + TERRAIN_TILE_M));
  return Math.hypot(dx, dz);
}

/** Vertex step a tile at `distance` m from the focus is built with (1 m near, 2 m beyond). */
export function tileStepFor(distance: number, detailM: number): 1 | 2 {
  return distance <= Math.max(96, detailM * 0.45) ? 1 : 2;
}

/** Round 3: least half-width (cells) of a tile vertex's ground blend window (feathered borders). */
const FEATHER_CELLS = 2;
/** M4.17: how much of red, green and blue the floor of a stand of trees loses. */
const STAND_FLOOR = [0.42, 0.56, 0.6] as const;
/** Integer hash → [0, 1) for the feather jitter (deterministic). */
function featherHash(x: number, z: number, salt: number): number {
  let h = Math.imul(x ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(z + 0x632be5ab, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 13) ^ Math.imul(salt + 0x27d4eb2f, 0x165667b1), 0x27d4eb2d);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

// --- far mesh ------------------------------------------------------------------------------------

/**
 * Sample stride of the far mesh for a preset (round 2: the lite preset, medium, draws it at 8 m;
 * flat terrain too). Shared by the terrain and the scatter (far trees stand on this mesh). Pure.
 */
export function farMeshStride(quality: {
  readonly terrain?: 'flat' | 'textured';
  readonly postProcessing?: 'none' | 'fxaa' | 'full';
}): 1 | 2 {
  const lite = quality.postProcessing !== undefined && quality.postProcessing !== 'full';
  return quality.terrain === 'textured' && !lite ? 1 : 2;
}

/** Far mesh arrays: the whole height field (or a flat grid of `flatStepM` without one). */
export interface FarArrays {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colors: Uint8Array;
  /** x = snow, y = ember, z = wet, w = walkway shares of the vertex's 4 m neighbourhood. */
  readonly misc: Uint8Array;
  /** M6.4: as in `TileArrays`. */
  readonly region: Uint8Array;
  readonly index: Uint32Array;
  /** Vertex grid size. */
  readonly cols: number;
  readonly rows: number;
}

/**
 * One mesh of the whole zone at the height-field spacing (257² vertices for 1024 m; a 16 m grid on
 * maps without a field): field heights only (no cosmetic noise), ground colours averaged over the
 * vertex's cells. Drawn where no near tile is built (`world-terrain.ts` masks it). `part` = only this square, whose border
 * fits a neighbour drawn with twice the spacing. Pure.
 */
export function buildFarArrays(
  heights: TerrainHeights,
  flatStepM = 16,
  stride = 1,
  part: { readonly x: number; readonly z: number; readonly size: number } | null = null,
): FarArrays {
  const { ground } = heights;
  const plan = planTerrainChannels(null);
  const sea = seaFieldOf(ground);
  const waterType = ground.palette.indexOf('water');
  const sandBed = ground.palette.length;
  const fieldType = ground.palette.indexOf('field');
  const lookups = paletteLookups(extendedPalette(ground.palette), plan);
  CROP_KINDS.forEach((kind, i) => setLookupColor(lookups, sandBed + 1 + i, CROP_COLORS[kind]));
  const regions = regionLookups(ground.palette, lookups.color);
  const share: RegionShare = { flats: 0, cliffs: 0, coast: 0 };
  const widthM = ground.cols * ground.cellSize;
  const depthM = ground.rows * ground.cellSize;
  const spacing = (heights.field?.spacing ?? flatStepM) * Math.max(1, Math.round(stride));
  const [originX, originZ] = [part?.x ?? 0, part?.z ?? 0];
  const gx = Math.max(2, Math.round((part?.size ?? widthM) / spacing) + 1);
  const gz = Math.max(2, Math.round((part?.size ?? depthM) / spacing) + 1);
  const count = gx * gz;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const colors = new Uint8Array(count * 4);
  const misc = new Uint8Array(count * 4);
  const region = new Uint8Array(count * 4);
  const h = new Float32Array(count);
  for (let j = 0; j < gz; j++) {
    for (let i = 0; i < gx; i++) {
      const x = Math.min(originX + i * spacing, widthM);
      const z = Math.min(originZ + j * spacing, depthM);
      h[j * gx + i] = heights.fieldAt(x, z);
    }
  }
  if (part) {
    // No crack beside the coarser neighbours: every other sample of the border lies on their edge.
    for (let i = 1; i < gx - 1; i += 2) {
      for (const row of [0, (gz - 1) * gx])
        h[row + i] = ((h[row + i - 1] as number) + (h[row + i + 1] as number)) / 2;
    }
    for (let j = 1; j < gz - 1; j += 2) {
      for (const col of [0, gx - 1])
        h[j * gx + col] =
          ((h[(j - 1) * gx + col] as number) + (h[(j + 1) * gx + col] as number)) / 2;
    }
  }
  /** Neighbour of a vertex, beyond the border of a part too. */
  const beside = (i: number, j: number): number =>
    part && (i < 0 || j < 0 || i >= gx || j >= gz)
      ? heights.fieldAt(
          Math.min(Math.max(originX + i * spacing, 0), widthM),
          Math.min(Math.max(originZ + j * spacing, 0), depthM),
        )
      : (h[Math.min(Math.max(j, 0), gz - 1) * gx + Math.min(Math.max(i, 0), gx - 1)] as number);
  const half = Math.max(1, Math.round(spacing / 2));
  // Sample every other cell of the neighbourhood (cheap; colours are averages anyway).
  const sampleStep = Math.max(1, Math.round(half / 2));
  for (let j = 0; j < gz; j++) {
    for (let i = 0; i < gx; i++) {
      const v = j * gx + i;
      const x = Math.min(originX + i * spacing, widthM);
      const z = Math.min(originZ + j * spacing, depthM);
      positions[v * 3] = x;
      positions[v * 3 + 1] = h[v] as number;
      positions[v * 3 + 2] = z;
      const hl = beside(i - 1, j);
      const hr = beside(i + 1, j);
      const hu = beside(i, j - 1);
      const hd = beside(i, j + 1);
      const nxv = hl - hr;
      const nyv = 2 * spacing;
      const nzv = hu - hd;
      const length = Math.hypot(nxv, nyv, nzv);
      normals[v * 3] = nxv / length;
      normals[v * 3 + 1] = nyv / length;
      normals[v * 3 + 2] = nzv / length;
      let r = 0;
      let g = 0;
      let b = 0;
      let snow = 0;
      let ember = 0;
      let wet = 0;
      let walkway = 0;
      let n = 0;
      const regional = z >= REGIONS_FROM_Z && heights.biome !== null;
      if (regional) {
        regionShare(heights.biomeAt, x, z, share);
        writeShare(region, v, share);
      }
      for (let dz = -half; dz < half; dz += sampleStep) {
        const row = Math.floor(z / ground.cellSize) + dz;
        if (row < 0 || row >= ground.rows) continue;
        for (let dx = -half; dx < half; dx += sampleStep) {
          const col = Math.floor(x / ground.cellSize) + dx;
          if (col < 0 || col >= ground.cols) continue;
          let p = ground.cells[row * ground.cols + col] as number;
          if (sea && p === waterType && seaBedCell(sea, col, row)) {
            p = sandBed;
            wet++;
          } else if (p === fieldType) {
            p = sandBed + cropEntry((col + 0.5) * ground.cellSize, (row + 0.5) * ground.cellSize);
          }
          if (regional) {
            r += regionColor(lookups.color, regions, share, p, 0);
            g += regionColor(lookups.color, regions, share, p, 1);
            b += regionColor(lookups.color, regions, share, p, 2);
          } else {
            r += lookups.color[p * 3] as number;
            g += lookups.color[p * 3 + 1] as number;
            b += lookups.color[p * 3 + 2] as number;
          }
          snow += lookups.snow[p] as number;
          ember += lookups.ember[p] as number;
          wet += lookups.wet[p] as number;
          walkway += lookups.walkway[p] as number;
          n++;
        }
      }
      if (n === 0) {
        n = 1;
        r = g = b = 0.25;
      }
      // M6.4: the floor of the dark woods as on the near tiles.
      const stand = heights.biome ? standFloor(heights.biomeAt, x, z) * (1 - walkway / n) : 0;
      colors[v * 4] = toByte((r / n) * (1 - STAND_FLOOR[0] * stand));
      colors[v * 4 + 1] = toByte((g / n) * (1 - STAND_FLOOR[1] * stand));
      colors[v * 4 + 2] = toByte((b / n) * (1 - STAND_FLOOR[2] * stand));
      colors[v * 4 + 3] = 255;
      misc[v * 4] = toByte(snow / n);
      misc[v * 4 + 1] = toByte(ember / n);
      misc[v * 4 + 2] = toByte(wet / n);
      misc[v * 4 + 3] = toByte(walkway / n);
    }
  }
  const index = new Uint32Array((gx - 1) * (gz - 1) * 6);
  let t = 0;
  for (let j = 0; j < gz - 1; j++) {
    for (let i = 0; i < gx - 1; i++) {
      const a = j * gx + i;
      const c = a + gx;
      index.set([a, c, c + 1, a, c + 1, a + 1], t);
      t += 6;
    }
  }
  return { positions, normals, colors, misc, region, index, cols: gx, rows: gz };
}

/**
 * The far mesh cut into square chunks of `chunk` quads per side (frustum culling per chunk: only
 * the visible part counts against the triangle budget). The chunks share the vertex attributes
 * (dispose them together); each has its own index and bounding volumes. Pure.
 */
export function farChunkGeometries(arrays: FarArrays, chunk: number): BufferGeometry[] {
  const { cols, rows, positions } = arrays;
  const attributes = {
    position: new Float32BufferAttribute(arrays.positions, 3),
    normal: new Float32BufferAttribute(arrays.normals, 3),
    color: new Uint8BufferAttribute(arrays.colors, 4, true),
    misc: new Uint8BufferAttribute(arrays.misc, 4, true),
    region: new Uint8BufferAttribute(arrays.region, 4, true),
  };
  const out: BufferGeometry[] = [];
  for (let j0 = 0; j0 < rows - 1; j0 += chunk) {
    for (let i0 = 0; i0 < cols - 1; i0 += chunk) {
      const j1 = Math.min(j0 + chunk, rows - 1);
      const i1 = Math.min(i0 + chunk, cols - 1);
      const index = new Uint32Array((j1 - j0) * (i1 - i0) * 6);
      let t = 0;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (let j = j0; j < j1; j++) {
        for (let i = i0; i < i1; i++) {
          const a = j * cols + i;
          const c = a + cols;
          index.set([a, c, c + 1, a, c + 1, a + 1], t);
          t += 6;
        }
      }
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const y = positions[(j * cols + i) * 3 + 1] as number;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', attributes.position);
      geometry.setAttribute('normal', attributes.normal);
      geometry.setAttribute('color', attributes.color);
      geometry.setAttribute(TILE_ATTRIBUTES.misc, attributes.misc);
      geometry.setAttribute(TILE_ATTRIBUTES.region, attributes.region);
      geometry.setIndex(new Uint32BufferAttribute(index, 1));
      const x0 = positions[(j0 * cols + i0) * 3] as number;
      const z0 = positions[(j0 * cols + i0) * 3 + 2] as number;
      const x1 = positions[(j1 * cols + i1) * 3] as number;
      const z1 = positions[(j1 * cols + i1) * 3 + 2] as number;
      geometry.boundingBox = new Box3(new Vector3(x0, minY, z0), new Vector3(x1, maxY, z1));
      geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new Sphere());
      out.push(geometry);
    }
  }
  return out;
}

/** three geometry of the far mesh. */
export function farGeometry(arrays: FarArrays): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(arrays.positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(arrays.normals, 3));
  geometry.setAttribute('color', new Uint8BufferAttribute(arrays.colors, 4, true));
  geometry.setAttribute(TILE_ATTRIBUTES.misc, new Uint8BufferAttribute(arrays.misc, 4, true));
  geometry.setAttribute(TILE_ATTRIBUTES.region, new Uint8BufferAttribute(arrays.region, 4, true));
  geometry.setIndex(new Uint32BufferAttribute(arrays.index, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
