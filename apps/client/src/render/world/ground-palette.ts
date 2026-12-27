/**
 * Ground palette and the decoded ground grid, shared by the M4.3 terrain (`terrain.ts`, which
 * re-exports everything here) and the M6.2 world terrain (`terrain-heights.ts`, `terrain-tiles.ts`,
 * docs/milestones/M6.2.md §10.2). Own module so the world terrain can use them without an import
 * cycle through `terrain.ts`.
 */
import { decodeGroundRuns, type GroundType, type ZoneScene } from '@ronnage/content-schema';

/** Base colour per ground type (water = the visible bed under the translucent surface). */
export const GROUND_COLORS: Readonly<Record<GroundType, number>> = {
  // Round 2: olive-yellow meadow base (was the lime 0x6f9a4a); the shader adds dry/lush tones.
  grass: 0x6f9a3a,
  // Round 2: closer to the meadow, a touch of leaf litter (dark grove blotches read as mould).
  forest: 0x64813f,
  // Round 2: desaturated earth road (was 0xa98d5f, near orange through the warm texture).
  dirt: 0xa48b66,
  cobble: 0x9c968b,
  water: 0x3a5f6e,
  rock: 0x8c8b85,
  bridge: 0x8b6b47,
  // Light sand: seen through the pale ford surface it reads sandy blue, far lighter than the stream.
  ford: 0xb09766,
  // M6.2 (docs/milestones/M6.2.md §3.5): tinted variants of the M4 textures (W3 palette).
  // Warm lake beach and river bank sand.
  sand: 0xd2bd8c,
  // Dark wet marsh and alder-wood mud.
  mud: 0x5d4a33,
  // Muted, warm violet-brown heather of the heath.
  // Round 2: muted mauve-brown heather (was 0x83697a, rendered as a magenta field); the shader
  // adds pink heather flecks up close.
  heath: 0x716668,
  // Weathered grey-brown planks over the marsh.
  boardwalk: 0x7e6446,
  // Desaturated grey ash of the waste.
  ash: 0x7d7a74,
  // Charred rock around the glowing cracks.
  ember: 0x3b2c26,
  // Blue-white snow of the peaks.
  snow: 0xedf2f6,
  // M6.3 (docs/milestones/M6.3.md §3.1): ripe grain field; white salt crust (R2).
  // The shader adds rows, strips of stubble and wind waves (`terrain-world-material.ts`).
  field: 0xcaa95c,
  salt: 0xe4e1d8,
  // P1: wet sand and the mud of a gully, without the water (`render/tide`).
  tideflat: 0xc4b184,
  gully: 0x8a7a5c,
};

/** Half range of the cosmetic height noise per ground type (m); paths and the bridge stay flat. */
export const GROUND_HEIGHT_AMPLITUDE: Readonly<Record<GroundType, number>> = {
  grass: 0.15,
  forest: 0.15,
  rock: 0.4,
  dirt: 0,
  cobble: 0,
  bridge: 0,
  water: 0,
  ford: 0,
  // M6.2: the height field carries the real relief; small grain only.
  sand: 0.05,
  mud: 0.06,
  heath: 0.15,
  boardwalk: 0,
  ash: 0.12,
  ember: 0.05,
  snow: 0.25,
  field: 0.06,
  salt: 0.02,
  tideflat: 0.04,
  gully: 0.05,
};

/** Ground types that force a vertex to height 0 (walkways read better flat). */
export const FLAT_TYPES: ReadonlySet<GroundType> = new Set([
  'dirt',
  'cobble',
  'bridge',
  'boardwalk',
]);

/** Height of every vertex that touches a water cell (the stream bed), relative to the field. */
export const WATER_BED_Y = -0.6;
/** Height of the translucent water surface, relative to the field. */
export const WATER_SURFACE_Y = -0.15;
/** Height of every vertex that touches a ford cell but no deep water (the shallow bed). */
export const FORD_BED_Y = -0.12;
/** Height of the thin translucent surface over the ford (above its bed, figures wade in it). */
export const FORD_SURFACE_Y = -0.04;

/**
 * Deterministic hash of two integers (and a salt) to [0, 1). Same inputs give the same value on
 * every load, so the decoration never flickers between sessions.
 */
export function hash01(a: number, b: number, salt = 0): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(salt, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4_294_967_296;
}

/**
 * Smooth 2D value noise in [0, 1) from `hash01` (cubic fade, deterministic on every platform):
 * shared by the mountain ring and the rock relief of the terrain (M6.2 round 2).
 */
export function valueNoise(x: number, z: number, salt: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash01(ix, iz, salt);
  const b = hash01(ix + 1, iz, salt);
  const c = hash01(ix, iz + 1, salt);
  const d = hash01(ix + 1, iz + 1, salt);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

/** Decoded ground grid: one palette index per cell, row-major. */
export interface GroundField {
  readonly cols: number;
  readonly rows: number;
  readonly cellSize: number;
  readonly palette: readonly GroundType[];
  readonly cells: Uint8Array;
}

export function decodeGround(scene: ZoneScene): GroundField {
  const { cols, rows, cell_size_m: cellSize, palette, runs } = scene.ground;
  return { cols, rows, cellSize, palette, cells: decodeGroundRuns(runs, cols * rows) };
}

/** Ground type of cell (col, row), or null outside the grid. */
export function groundTypeAt(field: GroundField, col: number, row: number): GroundType | null {
  if (col < 0 || row < 0 || col >= field.cols || row >= field.rows) return null;
  return field.palette[field.cells[row * field.cols + col] as number] ?? null;
}
