/**
 * Zone ground from the compiled map (`ZoneScene.ground`, 1 m cells): one low-poly terrain mesh
 * with vertex colours per ground type and cosmetic heights, plus a translucent water surface over
 * the water cells. Heights are decoration only: the server's walkability grid decides where one
 * can walk and clicks are projected onto the plane y = 0 (M2 §7.1).
 */
import { decodeGroundRuns, type GroundType, type ZoneScene } from '@ronnage/content-schema';
import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshLambertMaterial,
  PlaneGeometry,
} from 'three';

/** Base colour per ground type (water = the visible bed under the translucent surface). */
export const GROUND_COLORS: Readonly<Record<GroundType, number>> = {
  grass: 0x6f9a4a,
  forest: 0x4f7d3b,
  dirt: 0xa98d5f,
  cobble: 0x9c968b,
  water: 0x3a5f6e,
  rock: 0x8c8b85,
  bridge: 0x8b6b47,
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
};

/** Ground types that force a vertex to height 0 (walkways read better flat). */
const FLAT_TYPES: ReadonlySet<GroundType> = new Set(['dirt', 'cobble', 'bridge']);

/** Height of every vertex that touches a water cell (the stream bed). */
export const WATER_BED_Y = -0.6;
/** Height of the translucent water surface. */
export const WATER_SURFACE_Y = -0.15;
/** Relative brightness jitter of vertex colours (±). */
const COLOR_JITTER = 0.07;

const HEIGHT_SALT = 1;
const COLOR_SALT = 2;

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

/** Ground types of the (up to four) cells sharing vertex (ix, iz); vertex (0, 0) is the NW corner. */
export function vertexGroundTypes(field: GroundField, ix: number, iz: number): GroundType[] {
  const types: GroundType[] = [];
  for (const [col, row] of [
    [ix - 1, iz - 1],
    [ix, iz - 1],
    [ix - 1, iz],
    [ix, iz],
  ] as const) {
    const type = groundTypeAt(field, col, row);
    if (type !== null) types.push(type);
  }
  return types;
}

/**
 * Cosmetic height of vertex (ix, iz) from the types of its cells: touching water -> stream bed,
 * touching a walkway -> 0, else deterministic noise with the largest amplitude among its types.
 */
export function vertexHeight(types: readonly GroundType[], ix: number, iz: number): number {
  if (types.includes('water')) return WATER_BED_Y;
  let amplitude = 0;
  for (const type of types) {
    if (FLAT_TYPES.has(type)) return 0;
    amplitude = Math.max(amplitude, GROUND_HEIGHT_AMPLITUDE[type]);
  }
  return (hash01(ix, iz, HEIGHT_SALT) * 2 - 1) * amplitude;
}

/** Vertex colour: mean of the cell colours around it with a small deterministic brightness jitter. */
export function vertexColor(
  types: readonly GroundType[],
  ix: number,
  iz: number,
  out = new Color(),
): Color {
  out.setRGB(0, 0, 0);
  const part = new Color();
  for (const type of types) out.add(part.setHex(GROUND_COLORS[type]));
  if (types.length > 0) out.multiplyScalar(1 / types.length);
  return out.multiplyScalar(1 + (hash01(ix, iz, COLOR_SALT) * 2 - 1) * COLOR_JITTER);
}

/** Vertex heights of the whole grid, `(cols + 1) * (rows + 1)` values, row-major from the NW corner. */
export function terrainHeights(field: GroundField): Float32Array {
  const stride = field.cols + 1;
  const heights = new Float32Array(stride * (field.rows + 1));
  for (let iz = 0; iz <= field.rows; iz++) {
    for (let ix = 0; ix <= field.cols; ix++) {
      heights[iz * stride + ix] = vertexHeight(vertexGroundTypes(field, ix, iz), ix, iz);
    }
  }
  return heights;
}

/**
 * Surface height at a world point: bilinear over the vertex heights, never below the water
 * surface (figures near the shore do not sink into the stream bed). 0 outside the grid.
 */
export function surfaceHeightAt(
  field: GroundField,
  heights: Float32Array,
  x: number,
  z: number,
): number {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return 0;
  const fx = Math.min(Math.max(x / field.cellSize, 0), field.cols);
  const fz = Math.min(Math.max(z / field.cellSize, 0), field.rows);
  const ix = Math.min(Math.floor(fx), field.cols - 1);
  const iz = Math.min(Math.floor(fz), field.rows - 1);
  const tx = fx - ix;
  const tz = fz - iz;
  const stride = field.cols + 1;
  const at = (dx: number, dz: number) => heights[(iz + dz) * stride + ix + dx] as number;
  const north = at(0, 0) + (at(1, 0) - at(0, 0)) * tx;
  const south = at(0, 1) + (at(1, 1) - at(0, 1)) * tx;
  return Math.max(north + (south - north) * tz, WATER_SURFACE_Y);
}

/**
 * Cells covered by the water surface: water cells grown by one cell in every direction, so the
 * surface also covers the shore slope down to the bed (higher ground hides the overlap).
 */
export function waterSurfaceMask(field: GroundField): Uint8Array {
  const { cols, rows } = field;
  const mask = new Uint8Array(cols * rows);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (groundTypeAt(field, col, row) !== 'water') continue;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const c = col + dx;
          const r = row + dz;
          if (c >= 0 && r >= 0 && c < cols && r < rows) mask[r * cols + c] = 1;
        }
      }
    }
  }
  return mask;
}

/** Row runs `[row, firstCol, endCol)` of a cell mask (one quad each). */
export function maskRuns(
  mask: Uint8Array,
  cols: number,
  rows: number,
): Array<[number, number, number]> {
  const runs: Array<[number, number, number]> = [];
  for (let row = 0; row < rows; row++) {
    let col = 0;
    while (col < cols) {
      if (!mask[row * cols + col]) {
        col++;
        continue;
      }
      const start = col;
      while (col < cols && mask[row * cols + col]) col++;
      runs.push([row, start, col]);
    }
  }
  return runs;
}

/** Terrain geometry: `cols * rows` quads, `(cols + 1) * (rows + 1)` vertices with colours. */
export function terrainGeometry(field: GroundField, heights: Float32Array): BufferGeometry {
  const width = field.cols * field.cellSize;
  const depth = field.rows * field.cellSize;
  const geometry = new PlaneGeometry(width, depth, field.cols, field.rows);
  // Plane in XY -> ground in XZ; vertex (ix, iz) then sits at (ix * cell, 0, iz * cell).
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(width / 2, 0, depth / 2);

  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  const color = new Color();
  const stride = field.cols + 1;
  for (let iz = 0; iz <= field.rows; iz++) {
    for (let ix = 0; ix <= field.cols; ix++) {
      const index = iz * stride + ix;
      position.setY(index, heights[index] as number);
      vertexColor(vertexGroundTypes(field, ix, iz), ix, iz, color).toArray(colors, index * 3);
    }
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.deleteAttribute('uv');
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Flat quads at the water surface height over the masked cells (null when there is no water). */
export function waterGeometry(field: GroundField): BufferGeometry | null {
  const runs = maskRuns(waterSurfaceMask(field), field.cols, field.rows);
  if (runs.length === 0) return null;
  const size = field.cellSize;
  const y = WATER_SURFACE_Y;
  const positions = new Float32Array(runs.length * 18);
  runs.forEach(([row, start, end], i) => {
    const x0 = start * size;
    const x1 = end * size;
    const z0 = row * size;
    const z1 = (row + 1) * size;
    // Two counter-clockwise triangles seen from above (normal +Y).
    positions.set([x0, y, z0, x0, y, z1, x1, y, z1, x0, y, z0, x1, y, z1, x1, y, z0], i * 18);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

const terrainMaterial = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
const waterMaterial = new MeshLambertMaterial({
  color: 0x5d9ec2,
  transparent: true,
  opacity: 0.72,
  depthWrite: false,
});

export interface Terrain {
  readonly group: Group;
  /** Surface height (terrain or water surface) at a world point, for placing figures and markers. */
  readonly heightAt: (x: number, z: number) => number;
  dispose(): void;
}

/** Builds the terrain mesh and water surface of a zone scene. */
export function buildTerrain(scene: ZoneScene): Terrain {
  const field = decodeGround(scene);
  const heights = terrainHeights(field);
  const group = new Group();
  group.name = `terrain:${scene.id}`;

  const ground = new Mesh(terrainGeometry(field, heights), terrainMaterial);
  ground.receiveShadow = true;
  group.add(ground);

  const water = waterGeometry(field);
  const waterMesh = water ? new Mesh(water, waterMaterial) : null;
  if (waterMesh) {
    waterMesh.renderOrder = 1;
    group.add(waterMesh);
  }

  return {
    group,
    heightAt: (x, z) => surfaceHeightAt(field, heights, x, z),
    dispose() {
      ground.geometry.dispose();
      waterMesh?.geometry.dispose();
      group.removeFromParent();
    },
  };
}
