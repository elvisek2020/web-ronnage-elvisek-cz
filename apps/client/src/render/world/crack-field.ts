/**
 * M4.18 (docs/milestones/M4.18.md §2.6): the glowing cracks of the ash waste follow the rule: what glows is what burns
 * (`ember` cells of the map), nothing else. One small distance texture baked from the cells themselves: a line
 * runs through the middle of every cell and on to its neighbours, linear filtering keeps it thin and unbroken
 * at any zoom. Until M4.17 the shader drew wandering lines over a strip up to 6 m wide around the cells. The floor
 * of Popelný kotel has its own net (`crater-net.ts`, the same lines the map paints).
 */
import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  RedFormat,
  UnsignedByteType,
  Vector4,
  type Texture,
} from 'three';
import type { GroundField } from './ground-palette';
import { glslFloat as f } from './shader-chunks';

/** Distance at 255 (m): the halo of a crack has ended long before. */
export const CRACK_FAR_M = 3;
/** Texels per metre. */
const TEXELS_PER_M = 3;
/** Room around the outermost cracks (m). */
const MARGIN_M = 4;

/** The field on the processor: distance from the nearest line (m) over a rectangle of the zone. */
export interface CrackField {
  /** North-west corner and edges (m). */
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly depth: number;
  readonly cols: number;
  readonly rows: number;
  /** 0 = on the line, 255 = `CRACK_FAR_M` or farther. */
  readonly data: Uint8Array;
}

interface Knot {
  readonly cx: number;
  readonly cz: number;
  x: number;
  z: number;
  readonly next: Knot[];
}

/** The line stays this near to the middle of every cell it runs through (m). */
const KNOT_DRIFT_M = 0.2;
const SMOOTH_ROUNDS = 3;

/** Pieces of the lines: from cell to cell, pulled straight so that they do not climb the cells like stairs. */
function crackLines(
  { cols, cellSize, cells }: GroundField,
  ember: number,
  box: { c0: number; r0: number; c1: number; r1: number },
): [Knot, Knot][] {
  const knots = new Map<number, Knot>();
  for (let row = box.r0; row <= box.r1; row++) {
    for (let col = box.c0; col <= box.c1; col++) {
      if (cells[row * cols + col] !== ember) continue;
      const [cx, cz] = [(col + 0.5) * cellSize, (row + 0.5) * cellSize];
      knots.set(row * cols + col, { cx, cz, x: cx, z: cz, next: [] });
    }
  }
  const pieces: [Knot, Knot][] = [];
  const join = (a: Knot, b: Knot | undefined) => {
    if (!b) return;
    pieces.push([a, b]);
    a.next.push(b);
    b.next.push(a);
  };
  for (const [key, knot] of knots) {
    const [east, south, west] = [knots.get(key + 1), knots.get(key + cols), knots.get(key - 1)];
    join(knot, east);
    join(knot, south);
    // Across a corner only where the cells touch nowhere else: no small triangle on every step.
    if (!east && !south) join(knot, knots.get(key + cols + 1));
    if (!west && !south) join(knot, knots.get(key + cols - 1));
    if (knot.next.length === 0) pieces.push([knot, knot]);
  }
  for (let round = 0; round < SMOOTH_ROUNDS; round++) {
    const moved = [...knots.values()].map((knot) => {
      const { cx, cz, x, z, next } = knot;
      if (next.length < 2) return { knot, x, z };
      const mean = (pick: (one: Knot) => number) =>
        next.reduce((sum, one) => sum + pick(one), 0) / next.length;
      const dx = (x + mean((one) => one.x)) / 2 - cx;
      const dz = (z + mean((one) => one.z)) / 2 - cz;
      const shrink = Math.min(1, KNOT_DRIFT_M / (Math.hypot(dx, dz) || 1));
      return { knot, x: cx + dx * shrink, z: cz + dz * shrink };
    });
    for (const { knot, x, z } of moved) Object.assign(knot, { x, z });
  }
  return pieces;
}

/** Null for a map without cracks. */
export function bakeCrackField(ground: GroundField): CrackField | null {
  const { cols, rows, cellSize, palette, cells } = ground;
  const ember = palette.indexOf('ember');
  if (ember < 0) return null;
  let [c0, r0, c1, r1] = [cols, rows, -1, -1];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (cells[row * cols + col] !== ember) continue;
      c0 = Math.min(c0, col);
      c1 = Math.max(c1, col);
      r0 = Math.min(r0, row);
      r1 = Math.max(r1, row);
    }
  }
  if (c1 < 0) return null;
  const x = c0 * cellSize - MARGIN_M;
  const z = r0 * cellSize - MARGIN_M;
  const width = (c1 + 1) * cellSize + MARGIN_M - x;
  const depth = (r1 + 1) * cellSize + MARGIN_M - z;
  const texCols = Math.ceil(width * TEXELS_PER_M);
  const texRows = Math.ceil(depth * TEXELS_PER_M);
  const data = new Uint8Array(texCols * texRows).fill(255);
  /** Writes the distance to the piece of line from (ax, az) to (bx, bz) into its surroundings. */
  const line = (ax: number, az: number, bx: number, bz: number) => {
    const from = (a: number, b: number, origin: number) =>
      Math.max(0, Math.floor((Math.min(a, b) - origin - CRACK_FAR_M) * TEXELS_PER_M));
    const to = (a: number, b: number, origin: number, count: number) =>
      Math.min(count - 1, Math.ceil((Math.max(a, b) - origin + CRACK_FAR_M) * TEXELS_PER_M));
    const [dx, dz] = [bx - ax, bz - az];
    const length2 = dx * dx + dz * dz;
    for (let j = from(az, bz, z); j <= to(az, bz, z, texRows); j++) {
      const pz = z + ((j + 0.5) / texRows) * depth - az;
      for (let i = from(ax, bx, x); i <= to(ax, bx, x, texCols); i++) {
        const px = x + ((i + 0.5) / texCols) * width - ax;
        const t = length2 === 0 ? 0 : Math.min(1, Math.max(0, (px * dx + pz * dz) / length2));
        const distance = Math.hypot(px - t * dx, pz - t * dz);
        const at = j * texCols + i;
        const value = Math.round((255 * Math.min(distance, CRACK_FAR_M)) / CRACK_FAR_M);
        if (value < (data[at] as number)) data[at] = value;
      }
    }
  };
  for (const [from, to] of crackLines(ground, ember, { c0, r0, c1, r1 })) {
    line(from.x, from.z, to.x, to.z);
  }
  return { x, z, width, depth, cols: texCols, rows: texRows, data };
}

/** Distance (m) at a point of the zone, filtered as the graphics card does it. */
export function crackDistance(field: CrackField, x: number, z: number): number {
  const u = ((x - field.x) / field.width) * field.cols - 0.5;
  const v = ((z - field.z) / field.depth) * field.rows - 0.5;
  const [i, j] = [Math.floor(u), Math.floor(v)];
  const at = (col: number, row: number) =>
    field.data[
      Math.min(Math.max(row, 0), field.rows - 1) * field.cols +
        Math.min(Math.max(col, 0), field.cols - 1)
    ] as number;
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  const top = mix(at(i, j), at(i + 1, j), u - i);
  const bottom = mix(at(i, j + 1), at(i + 1, j + 1), u - i);
  return (mix(top, bottom, v - j) / 255) * CRACK_FAR_M;
}

/** Glowing band of a crack: whole up to the first, gone at the second distance (m); half a cell is 0.5. */
const BAND_M = [0.2, 0.52] as const;
/** The hot core inside it. */
const CORE_M = [0.04, 0.25] as const;
/** The edges fray by at most this much, in and out (m); the core more, so it breaks up here and there. */
export const CRACK_FRAY_M = 0.12;
const CORE_FRAY_M = 0.42;
/** Charred crust beside the line, gone at the second distance (m). */
const CHAR_M = [0.4, 1.1] as const;
/** Light on the crust beside the line: falloff (1/m) and strength. */
const HALO_PER_M = 3;
const HALO = 0.12;
const BAND = 0.19;

const step = (from: number, to: number, value: number): number => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/**
 * Light of a crack `distance` metres from its line (1 = hot core), `fray` −1 to 1. The shader has the same formula.
 */
export function crackGlow(distance: number, fray = 0): number {
  const edge = Math.max(distance + fray * CRACK_FRAY_M, 0);
  const core = 1 - step(CORE_M[0], CORE_M[1], Math.max(distance + fray * CORE_FRAY_M, 0));
  const band = BAND * (1 - step(BAND_M[0], BAND_M[1], edge));
  return core * (1 - BAND) + band + HALO * Math.exp(-distance * HALO_PER_M);
}

/** Rectangle of the texture (x, z, 1 / width, 1 / depth; z-component 0 = none) and the texture. */
export const TERRAIN_CRACKS_BOX = { value: new Vector4() };
export const TERRAIN_CRACKS: { value: Texture | null } = { value: null };

/** Where the shown cracks lie (m), null without any. */
export function cracksRect(): { x0: number; z0: number; x1: number; z1: number } | null {
  const { x, y, z, w } = TERRAIN_CRACKS_BOX.value;
  return z > 0 ? { x0: x, z0: y, x1: x + 1 / z, z1: y + 1 / w } : null;
}

/** Puts the cracks of a map into the terrain materials; returns what takes them out again. */
export function showCracks(ground: GroundField): () => void {
  const field = bakeCrackField(ground);
  if (!field) return () => {};
  const texture = new DataTexture(field.data, field.cols, field.rows, RedFormat, UnsignedByteType);
  texture.name = 'terrain:cracks';
  texture.unpackAlignment = 1;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.needsUpdate = true;
  TERRAIN_CRACKS.value = texture;
  TERRAIN_CRACKS_BOX.value.set(field.x, field.z, 1 / field.width, 1 / field.depth);
  return () => {
    if (TERRAIN_CRACKS.value === texture) {
      TERRAIN_CRACKS.value = null;
      TERRAIN_CRACKS_BOX.value.set(0, 0, 0, 0);
    }
    texture.dispose();
  };
}

export const CRACK_PARS_GLSL = 'uniform vec4 uCracksBox;\nuniform sampler2D uCracks;';

/** Declares `crackD` = metres from the nearest line at the world point `at` (vec2), 9 = far. */
export const crackFieldGlsl = (at: string): string =>
  [
    'float crackD = 9.0;',
    'if ( uCracksBox.z > 0.0 ) {',
    `  vec2 crackAt = ( ${at} - uCracksBox.xy ) * uCracksBox.zw;`,
    '  if ( crackAt.x > 0.0 && crackAt.y > 0.0 && crackAt.x < 1.0 && crackAt.y < 1.0 ) {',
    `    crackD = texture2D( uCracks, crackAt ).r * ${f(CRACK_FAR_M)};`,
    '  }',
    '}',
  ].join('\n');

/**
 * Declares `crackLight` (`crackGlow` of `crackD`) and `crackChar`; `fray` is a noise expression in 0–1, `share`
 * weakens both (0 on the floor of the crater, which has its own net).
 */
export const crackGlowGlsl = (fray: string, share: string): string =>
  [
    `float crackFray = ${fray} * 2.0 - 1.0;`,
    `float crackEdge = max( crackD + crackFray * ${f(CRACK_FRAY_M)}, 0.0 );`,
    `float crackCore = 1.0 - smoothstep( ${f(CORE_M[0])}, ${f(CORE_M[1])}, max( crackD + crackFray * ${f(CORE_FRAY_M)}, 0.0 ) );`,
    `float crackBand = 1.0 - smoothstep( ${f(BAND_M[0])}, ${f(BAND_M[1])}, crackEdge );`,
    `float crackLight = ( crackCore * ${f(1 - BAND)} + crackBand * ${f(BAND)} + ${f(HALO)} * exp( -crackD * ${f(HALO_PER_M)} ) ) * ${share};`,
    `float crackChar = ( 1.0 - smoothstep( ${f(CHAR_M[0])}, ${f(CHAR_M[1])}, crackEdge ) ) * ${share};`,
  ].join('\n');
