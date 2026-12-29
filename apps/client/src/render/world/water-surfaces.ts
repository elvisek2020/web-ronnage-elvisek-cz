/**
 * M6.2 water geometry (docs/milestones/M6.2.md §10.5): one indexed surface over every water cell
 * (grown by one cell so it meets the banks) at the per-cell water level of the height model, with
 * per-vertex
 * - `waterDepth`: 0 at the waterline → 1 in deep water (the smaller of the real depth and the
 *   distance from the shore, like the M4.3.1 stream); land vertices of the grown rim are negative
 *   by how far the bank rises above the water, so the shader fades the surface exactly at the
 *   waterline;
 * - `waterFlow`: the downhill direction of the water surface × speed (rivers flow along their
 *   course, lakes drift slowly), `waterFlow.z`-less vec3: (dx, dz, rapids 0–1);
 * M4.17: fords are part of it (`ford-slabs.ts` lays the stones on them), and it runs on under bridges and piers
 * (`under-decks.ts`). M6.3: blocks that touch the open sea also carry
 * `waterSea` (weight, shore distance, beach share; `sea-field.ts`) for the sea variant of the shader.
 * Pure (tested); materials in `water-world-material.ts`.
 */
import { BufferGeometry, Float32BufferAttribute, Uint32BufferAttribute } from 'three';
import { seaLevelOf, seaVertex, type SeaField } from './sea-field';
import { vertexSoft } from './shore-soft';
import type { TerrainHeights } from './terrain-heights';

/** Real depth (m) at which the water counts as fully deep. */
export const WATER_FULL_DEPTH_M = 2.5;
/** Distance from the shore (m) at which the water counts as fully deep. */
export const WATER_FULL_DISTANCE_M = 2.5;
/** `waterDepth` of the shallowest water vertex (touching land). */
export const WATER_SHORE_DEPTH = 0.25;
/** Drift of level water (lake, the flat valley stream) along +z, m/s-ish units of the shader. */
export const WATER_DRIFT = 0.25;
/** Round 2: bed slope of a cliff face (no water surface drawn there). */
const WATER_CLIFF_SLOPE = 0.45;
/** Round 2: bed slope from which the surface hugs the ground, and how high above it (m). */
const CASCADE_BED_SLOPE = 0.12;
const CASCADE_SHEET_M = 0.3;
/** Round 2: cells per side of a coarse open-water quad, and its least shore distance (cells). */
const COARSE = 4;
const COARSE_SHORE_CELLS = 8;
/** M6.3: the open sea takes quads of 16 cells this far from every shore (m). */
const SEA_COARSE = 16;
const SEA_COARSE_SHORE_M = 28;
/** Round 4: surface slopes over which level drift blends into the downhill flow. */
const FLOW_LEVEL_SLOPE: readonly [number, number] = [0.004, 0.07];
/** Surface slope at which a river counts as rapids (white water). */
const RAPIDS_SLOPE = 0.06;

export const WATER_ATTRIBUTES = {
  depth: 'waterDepth',
  flow: 'waterFlow',
  sea: 'waterSea',
} as const;

/** Water surface arrays (the geometry wraps them). */
export interface WaterArrays {
  readonly positions: Float32Array;
  readonly depths: Float32Array;
  readonly flows: Float32Array;
  readonly index: Uint32Array;
  /** M6.3: `waterSea` (3 per vertex), only on blocks that touch the open sea. */
  readonly seas?: Float32Array;
}

/** Water and ford cells grown by one cell, so the surface meets the banks. Pure. */
export function waterMask(heights: TerrainHeights): Uint8Array {
  const { cols, rows, cells, palette } = heights.waterGround;
  const wet = palette.map((type) => type === 'water' || type === 'ford');
  const mask = new Uint8Array(cols * rows);
  if (!wet.includes(true)) return mask;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (!wet[cells[row * cols + col] as number]) continue;
      for (let r = Math.max(0, row - 1); r <= Math.min(rows - 1, row + 1); r++) {
        for (let c = Math.max(0, col - 1); c <= Math.min(cols - 1, col + 1); c++) {
          mask[r * cols + c] = 1;
        }
      }
    }
  }
  return mask;
}

/** Ground of a harbour's masonry: the water meets it at a wall, not at a bank. */
const MASONRY: ReadonlySet<string> = new Set(['cobble', 'boardwalk']);
/** The sea reaches this far under quays and piers (cells), hidden by the stone above it. */
const UNDER_MASONRY_CELLS = 2;

/**
 * M6.3: which vertices of the sea touch a quay or a pier: masonry within `UNDER_MASONRY_CELLS`, open
 * water beside it and no natural shore. Their waterline is the wall itself, so the blurred shore mask
 * (made for banks) must not round it off. 0 = none. Pure.
 */
export function masonryVertices(heights: TerrainHeights, sea: SeaField): Uint8Array {
  const { cols, rows, cells, palette } = heights.ground;
  const stride = cols + 1;
  const out = new Uint8Array(stride * (rows + 1));
  const at: [number, number, number] = [0, 0, 0];
  const n = UNDER_MASONRY_CELLS;
  for (let iz = Math.max(0, sea.row0 - n); iz <= rows; iz++) {
    for (let ix = 0; ix <= cols; ix++) {
      seaVertex(sea, ix, iz, at);
      if (at[0] < 0.6) continue;
      let built = false;
      let water = false;
      let shore = false;
      for (let dz = -n; dz < n && !shore; dz++) {
        for (let dx = -n; dx < n && !shore; dx++) {
          const c = ix + dx;
          const r = iz + dz;
          if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
          const type = palette[cells[r * cols + c] as number] ?? 'grass';
          if (type === 'water') water = true;
          else if (MASONRY.has(type)) built = true;
          else shore = true;
        }
      }
      if (built && water && !shore) out[iz * stride + ix] = 1;
    }
  }
  return out;
}

/** A block of ground cells `[col0, col1) × [row0, row1)` (water chunks). */
export interface WaterRegion {
  col0: number;
  col1: number;
  row0: number;
  row1: number;
}

/**
 * The water surface cut into square blocks of `blockCells` cells (frustum culling per block; only
 * blocks with water). The shore distance is computed once for all blocks. Pure.
 */
export function buildWaterBlocks(
  heights: TerrainHeights,
  blockCells: number,
  sea: SeaField | null = null,
  /** M6.4: places whose water is drawn by somebody else (the brine of the salt pans). */
  apart: ((x: number, z: number) => boolean) | null = null,
): WaterArrays[] {
  const mask = waterMask(heights);
  if (apart) {
    const { cols: across, cellSize } = heights.ground;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      const row = Math.floor(i / across);
      if (apart((i - row * across + 0.5) * cellSize, (row + 0.5) * cellSize)) mask[i] = 0;
    }
  }
  if (!mask.includes(1)) return [];
  const shore = shoreDistance(heights);
  const { soft } = heights;
  const { cols, rows } = heights.ground;
  const masonry = sea ? masonryVertices(heights, sea) : null;
  if (masonry) growUnderMasonry(mask, masonry, cols, rows);
  const out: WaterArrays[] = [];
  for (let row0 = 0; row0 < rows; row0 += blockCells) {
    for (let col0 = 0; col0 < cols; col0 += blockCells) {
      const arrays = buildWaterArrays(
        heights,
        mask,
        { col0, col1: col0 + blockCells, row0, row1: row0 + blockCells },
        shore,
        soft,
        sea,
        masonry,
      );
      if (arrays) out.push(arrays);
    }
  }
  return out;
}

/** Adds the cells whose four corners all lie at a quay or pier. */
function growUnderMasonry(mask: Uint8Array, masonry: Uint8Array, cols: number, rows: number): void {
  const stride = cols + 1;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const k = row * stride + col;
      if (masonry[k] && masonry[k + 1] && masonry[k + stride] && masonry[k + stride + 1]) {
        mask[row * cols + col] = 1;
      }
    }
  }
}

/** Depth cap of a soft water value: 0 on the 0.5 iso line, shore depth at 0.75, 1 at 1. Pure. */
export function softShoreDepth(value: number): number {
  return value < 0.75
    ? (value - 0.5) * 4 * WATER_SHORE_DEPTH
    : WATER_SHORE_DEPTH + (value - 0.75) * 4 * (1 - WATER_SHORE_DEPTH);
}

/** Chamfer distance (in cells) of every water vertex from the nearest vertex touching land. */
export function shoreDistance(heights: TerrainHeights): Float32Array {
  const { cols, rows, cells, palette } = heights.ground;
  const { covered } = heights;
  const water = palette.indexOf('water');
  const stride = cols + 1;
  const count = stride * (rows + 1);
  const distance = new Float32Array(count);
  const wetCell = (col: number, row: number) =>
    col < 0 ||
    row < 0 ||
    col >= cols ||
    row >= rows ||
    cells[row * cols + col] === water ||
    covered?.[row * cols + col] === 1;
  for (let iz = 0; iz <= rows; iz++) {
    for (let ix = 0; ix <= cols; ix++) {
      const wet =
        wetCell(ix - 1, iz - 1) && wetCell(ix, iz - 1) && wetCell(ix - 1, iz) && wetCell(ix, iz);
      distance[iz * stride + ix] = wet ? Number.POSITIVE_INFINITY : 0;
    }
  }
  const relax = (i: number, j: number, step: number) => {
    const candidate = (distance[j] as number) + step;
    if (candidate < (distance[i] as number)) distance[i] = candidate;
  };
  const d = Math.SQRT2;
  for (let iz = 0; iz <= rows; iz++) {
    for (let ix = 0; ix <= cols; ix++) {
      const i = iz * stride + ix;
      if (ix > 0) relax(i, i - 1, 1);
      if (iz > 0) {
        relax(i, i - stride, 1);
        if (ix > 0) relax(i, i - stride - 1, d);
        if (ix < cols) relax(i, i - stride + 1, d);
      }
    }
  }
  for (let iz = rows; iz >= 0; iz--) {
    for (let ix = cols; ix >= 0; ix--) {
      const i = iz * stride + ix;
      if (ix < cols) relax(i, i + 1, 1);
      if (iz < rows) {
        relax(i, i + stride, 1);
        if (ix < cols) relax(i, i + stride + 1, d);
        if (ix > 0) relax(i, i + stride - 1, d);
      }
    }
  }
  return distance;
}

/** Water level of vertex (ix, iz): mean level of the water cells in the 4 × 4 window around it. */
function vertexLevel(heights: TerrainHeights, ix: number, iz: number): number {
  const { cols, rows } = heights.ground;
  let sum = 0;
  let n = 0;
  // Up to 3 cells: the middle of a submerged ford is that far from the open water.
  for (let radius = 1; radius <= 3 && n === 0; radius++) {
    for (let dz = -radius; dz < radius; dz++) {
      for (let dx = -radius; dx < radius; dx++) {
        const col = ix + dx;
        const row = iz + dz;
        if (col < 0 || row < 0 || col >= cols || row >= rows) continue;
        const level = heights.water[row * cols + col] as number;
        if (Number.isNaN(level)) continue;
        sum += level;
        n++;
      }
    }
  }
  return n > 0 ? sum / n : Number.NaN;
}

/**
 * Indexed water surface over the masked cells (null without water). Vertex heights = water level;
 * depth and flow attributes as described in the module header. Pure.
 */
export function buildWaterArrays(
  heights: TerrainHeights,
  mask = waterMask(heights),
  region: WaterRegion | null = null,
  shore: Float32Array | null = null,
  soft: Float32Array | null = null,
  sea: SeaField | null = null,
  masonry: Uint8Array | null = null,
): WaterArrays | null {
  const { cols, rows, cellSize } = heights.ground;
  const stride = cols + 1;
  const r0 = region ? Math.max(0, region.row0) : 0;
  const r1 = region ? Math.min(rows, region.row1) : rows;
  const c0 = region ? Math.max(0, region.col0) : 0;
  const c1 = region ? Math.min(cols, region.col1) : cols;
  // Vertex numbers of the region only (one grid of the whole zone per block cost more than its water).
  const span = c1 - c0 + 1;
  const vertexOf = new Int32Array(span * (r1 - r0 + 1)).fill(-1);
  const positions: number[] = [];
  const depths: number[] = [];
  const flows: number[] = [];
  const index: number[] = [];
  const seas: number[] = [];
  const seaAt: [number, number, number] = [0, 0, 0];
  let touchesSea = false;
  const seaLevel = sea ? seaLevelOf(heights.waterLevelAt, heights.ground, sea.openings) : 0;
  const seaWeight = (ix: number, iz: number): number => {
    if (!sea) return 0;
    seaVertex(sea, ix, iz, seaAt);
    return seaAt[0];
  };
  let distance: Float32Array | null = shore;
  const waterType = heights.ground.palette.indexOf('water');
  /** A vertex touching a cell that is not water (the rim, where sheets used to hang). */
  const rimVertex = (ix: number, iz: number): boolean => {
    for (let k = 0; k < 4; k++) {
      const col = ix - 1 + (k & 1);
      const row = iz - 1 + (k >> 1);
      if (col < 0 || row < 0 || col >= cols || row >= rows) return true;
      const i = row * cols + col;
      if (heights.ground.cells[i] !== waterType && !heights.covered?.[i]) return true;
    }
    return false;
  };
  const vertex = (ix: number, iz: number): number => {
    const key = iz * stride + ix;
    const slot = (iz - r0) * span + (ix - c0);
    const existing = vertexOf[slot] as number;
    if (existing >= 0) return existing;
    distance ??= shoreDistance(heights);
    const x = ix * cellSize;
    const z = iz * cellSize;
    // M6.3: the sea is one level plane up to its waterline; a river mouth runs down into it.
    const open = masonry?.[key] ? 1 : seaWeight(ix, iz);
    const still = heights.stillAt?.(x, z) ?? null;
    let level = still ?? (open === 1 ? seaLevel : vertexLevel(heights, ix, iz));
    if (Number.isNaN(level)) level = heights.fieldAt(x, z) - 0.15;
    const groundY = heights.groundAt(x, z);
    // Round 2: on a steep bed (a stream tumbling down a bank) the surface hugs the ground: rim
    // vertices took the level of a higher neighbour cell and hung sheets of water in the air.
    if (open < 1 && still === null) {
      const e = 2 * cellSize;
      const bedSlope =
        Math.hypot(
          heights.fieldAt(x + e, z) - heights.fieldAt(x - e, z),
          heights.fieldAt(x, z + e) - heights.fieldAt(x, z - e),
        ) /
        (2 * e);
      if (bedSlope > CASCADE_BED_SLOPE && rimVertex(ix, iz)) {
        level = Math.min(level, groundY + CASCADE_SHEET_M);
      }
      if (open > 0) level += (seaLevel - level) * open;
    }
    const realDepth = level - groundY;
    let depth: number;
    if (realDepth <= 0) {
      // Land under the rim: negative by how far the bank rises (0 exactly at the waterline).
      depth = Math.max((realDepth / 0.45) * WATER_SHORE_DEPTH, -1);
    } else {
      const d = distance[key] as number;
      const byDistance = Number.isFinite(d)
        ? WATER_SHORE_DEPTH + (1 - WATER_SHORE_DEPTH) * ((d * cellSize) / WATER_FULL_DISTANCE_M)
        : 1;
      const byDepth =
        WATER_SHORE_DEPTH + (1 - WATER_SHORE_DEPTH) * (realDepth / WATER_FULL_DEPTH_M);
      depth = Math.min(byDistance, byDepth, 1);
    }
    // Round 2: the blurred water mask caps the depth, so the waterline follows a smooth iso line
    // instead of the cell grid (no stair-stepped banks where the bank is flat at water level).
    if (masonry?.[key]) {
      // M6.3: at a wall the water is as deep as in the basin, and it goes on under the stone.
      depth = realDepth > 0 ? Math.min(0.55 + realDepth / WATER_FULL_DEPTH_M, 1) : 0.55;
    } else if (soft && still === null)
      depth = Math.min(depth, softShoreDepth(vertexSoft(soft, cols, rows, ix, iz)));
    // Flow: downhill along the water surface (central differences of the vertex levels).
    const fe = 2;
    const flat = open === 1;
    const lx0 = flat ? level : vertexLevel(heights, ix - fe, iz);
    const lx1 = flat ? level : vertexLevel(heights, ix + fe, iz);
    const lz0 = flat ? level : vertexLevel(heights, ix, iz - fe);
    const lz1 = flat ? level : vertexLevel(heights, ix, iz + fe);
    const gx = Number.isNaN(lx0) || Number.isNaN(lx1) ? 0 : (lx1 - lx0) / (2 * fe * cellSize);
    const gz = Number.isNaN(lz0) || Number.isNaN(lz1) ? 0 : (lz1 - lz0) / (2 * fe * cellSize);
    const slope = Math.hypot(gx, gz);
    let fx = 0;
    let fz = WATER_DRIFT;
    if (slope > 1e-4) {
      const speed = WATER_DRIFT + Math.min(slope * 25, 2.2);
      // Round 4: near-level water (a lake body, where a river runs into it) blends from the calm
      // uniform drift to the downhill flow by the slope, so the flow field never rotates fast
      // enough for the two-phase advection to form a vortex seam.
      const t = Math.min(
        Math.max((slope - FLOW_LEVEL_SLOPE[0]) / (FLOW_LEVEL_SLOPE[1] - FLOW_LEVEL_SLOPE[0]), 0),
        1,
      );
      const w = t * t * (3 - 2 * t);
      // Squared: the flow builds up slowly out of the lake (the speed gradient is what tears the
      // two advected ripple phases apart).
      fx = (-gx / slope) * speed * w * w;
      fz = (-gz / slope) * speed * w * w + WATER_DRIFT * (1 - w);
    }
    const index = positions.length / 3;
    vertexOf[slot] = index;
    positions.push(x, level, z);
    depths.push(depth);
    if (sea) {
      seaVertex(sea, ix, iz, seaAt);
      if (seaAt[0] > 0) touchesSea = true;
      seas.push(seaAt[0], seaAt[1], seaAt[2]);
    }
    flows.push(fx, fz, Math.min(Math.max((slope - RAPIDS_SLOPE * 0.4) / RAPIDS_SLOPE, 0), 1));
    return index;
  };
  // Round 2: open water far from every shore (a lake's level interior) is drawn with one quad per
  // COARSE × COARSE cells (same level, depth 1: no visible seam), a quarter of the triangles of
  // the lake view on medium went to its flat middle.
  const coarseDone = new Uint8Array((r1 - r0) * (c1 - c0));
  const coarseOk = (col: number, row: number): boolean => {
    if (col + COARSE > c1 || row + COARSE > r1) return false;
    const dist = distance ?? shoreDistance(heights);
    distance = dist;
    let level = Number.NaN;
    for (let dz = 0; dz <= COARSE; dz++) {
      for (let dx = 0; dx <= COARSE; dx++) {
        const c = col + dx;
        const r = row + dz;
        if (dx < COARSE && dz < COARSE && !mask[r * cols + c]) return false;
        const d = dist[r * stride + c] as number;
        if (!(d >= COARSE_SHORE_CELLS)) return false;
        const l = seaWeight(c, r) === 1 ? seaLevel : vertexLevel(heights, c, r);
        if (Number.isNaN(l)) return false;
        if (Number.isNaN(level)) level = l;
        else if (Math.abs(l - level) > 1e-4) return false;
      }
    }
    return true;
  };
  const seaCoarseOk = (col: number, row: number): boolean => {
    if (!sea || col + SEA_COARSE > c1 || row + SEA_COARSE > r1) return false;
    for (let dz = 0; dz <= SEA_COARSE; dz += 4) {
      for (let dx = 0; dx <= SEA_COARSE; dx += 4) {
        seaVertex(sea, col + dx, row + dz, seaAt);
        if (seaAt[0] < 1 || seaAt[1] < SEA_COARSE_SHORE_M) return false;
      }
    }
    return true;
  };
  const coarseQuad = (col: number, row: number, size: number) => {
    for (let dz = 0; dz < size; dz++)
      for (let dx = 0; dx < size; dx++)
        coarseDone[(row - r0 + dz) * (c1 - c0) + (col - c0 + dx)] = 1;
    const nw = vertex(col, row);
    const sw = vertex(col, row + size);
    const se = vertex(col + size, row + size);
    const ne = vertex(col + size, row);
    index.push(nw, sw, se, nw, se, ne);
  };
  // Round 2: water cells painted on cliff faces (a bed steeper than WATER_CLIFF_SLOPE) get no
  // surface: they hung as pale sheets on the banks (white blobs at the lake horizon).
  const cliff = (col: number, row: number): boolean => {
    // M6.3: the bed drops steeply off quays, piers and capes: the sea still covers it.
    if (seaWeight(col, row) > 0.5) return false;
    const x = (col + 0.5) * cellSize;
    const z = (row + 0.5) * cellSize;
    // H1: a moat stands against its cliffs, too.
    if (heights.stillAt?.(x, z)) return false;
    const e = 2 * cellSize;
    return (
      Math.hypot(
        heights.fieldAt(x + e, z) - heights.fieldAt(x - e, z),
        heights.fieldAt(x, z + e) - heights.fieldAt(x, z - e),
      ) /
        (2 * e) >
      WATER_CLIFF_SLOPE
    );
  };
  const boardwalk = heights.ground.palette.indexOf('boardwalk');
  const pierCell = (col: number, row: number): boolean =>
    sea !== null &&
    boardwalk >= 0 &&
    heights.ground.cells[row * cols + col] === boardwalk &&
    seaWeight(col, row) > 0.5;
  for (let row = r0; row < r1; row++) {
    for (let col = c0; col < c1; col++) {
      if (!mask[row * cols + col]) continue;
      // M6.3: piers stand in the sea at the water line: water under their edge, none in the middle.
      if (pierCell(col, row) && !masonry?.[row * stride + col]) continue;
      if (coarseDone[(row - r0) * (c1 - c0) + (col - c0)]) continue;
      if (cliff(col, row)) continue;
      if ((col - c0) % SEA_COARSE === 0 && (row - r0) % SEA_COARSE === 0 && seaCoarseOk(col, row)) {
        coarseQuad(col, row, SEA_COARSE);
        continue;
      }
      if ((col - c0) % COARSE === 0 && (row - r0) % COARSE === 0 && coarseOk(col, row)) {
        coarseQuad(col, row, COARSE);
        continue;
      }
      const nw = vertex(col, row);
      const sw = vertex(col, row + 1);
      const se = vertex(col + 1, row + 1);
      const ne = vertex(col + 1, row);
      index.push(nw, sw, se, nw, se, ne);
    }
  }
  if (index.length === 0) return null;
  return {
    positions: Float32Array.from(positions),
    depths: Float32Array.from(depths),
    flows: Float32Array.from(flows),
    index: Uint32Array.from(index),
    ...(touchesSea ? { seas: Float32Array.from(seas) } : {}),
  };
}

/** three geometry of water arrays (normals up, bounding volumes). */
export function waterGeometryOf(arrays: WaterArrays): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(arrays.positions, 3));
  const normals = new Float32Array(arrays.positions.length);
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setAttribute(WATER_ATTRIBUTES.depth, new Float32BufferAttribute(arrays.depths, 1));
  geometry.setAttribute(WATER_ATTRIBUTES.flow, new Float32BufferAttribute(arrays.flows, 3));
  if (arrays.seas) {
    geometry.setAttribute(WATER_ATTRIBUTES.sea, new Float32BufferAttribute(arrays.seas, 3));
  }
  geometry.setIndex(new Uint32BufferAttribute(arrays.index, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
