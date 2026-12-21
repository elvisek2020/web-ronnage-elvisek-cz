/**
 * Zone ground from the compiled map (`ZoneScene.ground`, 1 m cells): one low-poly terrain mesh
 * with vertex colours per ground type and cosmetic heights, plus a translucent water surface over
 * the water cells. A ford (M4.2, walkable) gets a light sandy bed just under a thin, paler surface
 * and a few stepping stones, so it reads clearly as "shallow, cross here" next to the deep stream.
 * Heights are decoration only: the server's walkability grid decides where one
 * can walk and clicks are projected onto the plane y = 0 (M2 §7.1).
 */
import {
  GROUND_TYPES,
  decodeGroundRuns,
  type EnvironmentVisuals,
  type GroundType,
  type WorldVisuals,
  type ZoneScene,
} from '@ronnage/content-schema';
import {
  BufferGeometry,
  Color,
  DodecahedronGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  PlaneGeometry,
  Quaternion,
  RepeatWrapping,
  Vector3,
  type Texture,
} from 'three';
import type { AssetRegistry } from './assets/asset-registry';
import { textureAnisotropy } from './renderer';
import {
  addSplatAttributes,
  createTerrainDetailMaterial,
  createTerrainMaterial,
  planTerrainDetail,
  planTerrainShader,
  type TerrainShaderPlan,
} from './world/terrain-material';
import {
  createWaterMaterial,
  waterDepthField,
  waterDetailGeometry,
  type WaterMaterial,
} from './world/water-material';

/** Base colour per ground type (water = the visible bed under the translucent surface). */
export const GROUND_COLORS: Readonly<Record<GroundType, number>> = {
  grass: 0x6f9a4a,
  forest: 0x4f7d3b,
  dirt: 0xa98d5f,
  cobble: 0x9c968b,
  water: 0x3a5f6e,
  rock: 0x8c8b85,
  bridge: 0x8b6b47,
  // Light sand: seen through the pale ford surface it reads sandy blue, far lighter than the stream.
  ford: 0xb09766,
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
};

/** Ground types that force a vertex to height 0 (walkways read better flat). */
const FLAT_TYPES: ReadonlySet<GroundType> = new Set(['dirt', 'cobble', 'bridge']);

/** Height of every vertex that touches a water cell (the stream bed). */
export const WATER_BED_Y = -0.6;
/** Height of the translucent water surface. */
export const WATER_SURFACE_Y = -0.15;
/** Height of every vertex that touches a ford cell but no deep water (the shallow bed). */
export const FORD_BED_Y = -0.12;
/** Height of the thin translucent surface over the ford (above its bed, figures wade in it). */
export const FORD_SURFACE_Y = -0.04;
/** Relative brightness jitter of vertex colours (±). */
const COLOR_JITTER = 0.07;

const HEIGHT_SALT = 1;
const COLOR_SALT = 2;
const STONE_SALT = 3;
const STONE_X_SALT = 4;
const STONE_Z_SALT = 5;
const STONE_SIZE_SALT = 6;
/** Share of ford cells with a stepping stone (deterministic per cell). */
const STONE_CHANCE = 0.3;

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
 * touching a ford -> shallow ford bed, touching a walkway -> 0, else deterministic noise with the
 * largest amplitude among its types.
 */
export function vertexHeight(types: readonly GroundType[], ix: number, iz: number): number {
  if (types.includes('water')) return WATER_BED_Y;
  if (types.includes('ford')) return FORD_BED_Y;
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
  return out.multiplyScalar(vertexShade(ix, iz));
}

/** Brightness jitter of vertex (ix, iz) alone (the factor `vertexColor` applies). */
export function vertexShade(ix: number, iz: number): number {
  return 1 + (hash01(ix, iz, COLOR_SALT) * 2 - 1) * COLOR_JITTER;
}

/** `vertexShade` of every grid vertex, row-major from the NW corner (textured terrain). */
export function terrainShades(field: GroundField): Float32Array {
  const stride = field.cols + 1;
  const shades = new Float32Array(stride * (field.rows + 1));
  for (let iz = 0; iz <= field.rows; iz++) {
    for (let ix = 0; ix <= field.cols; ix++) shades[iz * stride + ix] = vertexShade(ix, iz);
  }
  return shades;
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
 * surface also covers the shore slope down to the bed (higher ground hides the overlap). Ford
 * cells are left to the ford surface (two translucent layers would double the tint).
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
          if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
          if (groundTypeAt(field, c, r) !== 'ford') mask[r * cols + c] = 1;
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

/** Cells of one ground type. */
export function groundMask(field: GroundField, type: GroundType): Uint8Array {
  const index = field.palette.indexOf(type);
  const mask = new Uint8Array(field.cols * field.rows);
  if (index < 0) return mask;
  for (let i = 0; i < mask.length; i++) mask[i] = field.cells[i] === index ? 1 : 0;
  return mask;
}

/** Flat quads at the water surface height over the masked cells (null when there is no water). */
export function waterGeometry(field: GroundField): BufferGeometry | null {
  return surfaceGeometry(field, waterSurfaceMask(field), WATER_SURFACE_Y);
}

/** Thin translucent surface over the ford cells (null when the map has no ford). */
export function fordSurfaceGeometry(field: GroundField): BufferGeometry | null {
  return surfaceGeometry(field, groundMask(field, 'ford'), FORD_SURFACE_Y);
}

/** One stepping stone in a ford: centre on the ground plane, radius and yaw (visual only). */
export interface SteppingStone {
  x: number;
  z: number;
  radius: number;
  yaw: number;
}

/**
 * Deterministic stepping stones in the ford: about every third ford cell gets one, jittered
 * inside the cell. Same map, same stones on every load.
 */
export function fordStones(field: GroundField): SteppingStone[] {
  const stones: SteppingStone[] = [];
  const size = field.cellSize;
  for (let row = 0; row < field.rows; row++) {
    for (let col = 0; col < field.cols; col++) {
      if (groundTypeAt(field, col, row) !== 'ford') continue;
      if (hash01(col, row, STONE_SALT) >= STONE_CHANCE) continue;
      stones.push({
        x: (col + 0.25 + hash01(col, row, STONE_X_SALT) * 0.5) * size,
        z: (row + 0.25 + hash01(col, row, STONE_Z_SALT) * 0.5) * size,
        radius: (0.22 + hash01(col, row, STONE_SIZE_SALT) * 0.14) * size,
        yaw: hash01(row, col, STONE_SALT) * Math.PI * 2,
      });
    }
  }
  return stones;
}

function surfaceGeometry(field: GroundField, mask: Uint8Array, y: number): BufferGeometry | null {
  const runs = maskRuns(mask, field.cols, field.rows);
  if (runs.length === 0) return null;
  const size = field.cellSize;
  const positions = new Float32Array(runs.length * 18);
  const uvs = new Float32Array(runs.length * 12);
  runs.forEach(([row, start, end], i) => {
    const x0 = start * size;
    const x1 = end * size;
    const z0 = row * size;
    const z1 = (row + 1) * size;
    // Two counter-clockwise triangles seen from above (normal +Y).
    positions.set([x0, y, z0, x0, y, z1, x1, y, z1, x0, y, z0, x1, y, z1, x1, y, z0], i * 18);
    // World-space UVs in metres (the textured water scales them by `texture.repeat`).
    uvs.set([x0, z0, x0, z1, x1, z1, x0, z0, x1, z1, x1, z0], i * 12);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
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
/** Pale, mostly see-through: the sandy bed shows, unlike the dark deep stream. */
const fordMaterial = new MeshLambertMaterial({
  color: 0x6fb4cf,
  transparent: true,
  opacity: 0.4,
  depthWrite: false,
});
const stoneMaterial = new MeshLambertMaterial({ color: 0x9a968c, flatShading: true });
/** Flattened stepping stone of radius 1 (scaled per instance), its base at y = 0. */
const stoneGeometry = new DodecahedronGeometry(1, 0).scale(1, 0.32, 1).translate(0, 0.2, 0);

/** Shipped assets for the textured look (null/absent = always the flat look). */
export interface TerrainAssets {
  readonly registry: AssetRegistry;
  readonly visuals: WorldVisuals;
}

/** The subset of `RenderQuality` the terrain follows. */
export interface TerrainQuality {
  readonly terrain: 'flat' | 'textured';
  readonly waterAnimated: boolean;
  /** M4.3.1: two-scale sampling, noisy borders, smooth normals (needs `textured` + environment). */
  readonly terrainDetail?: boolean;
  /** M4.3.1: shader water with depth tint, ripples and shore foam (needs an environment). */
  readonly waterDetail?: boolean;
}

/** Ford surface over the textured water: paler and more see-through than the stream. */
const FORD_TEXTURED_COLOR = 0xd2eef5;
const FORD_TEXTURED_OPACITY = 0.42;

export interface Terrain {
  readonly group: Group;
  /** The decoded ground grid (ground cover placement reads it). */
  readonly field: GroundField;
  /** Surface height (terrain or water surface) at a world point, for placing figures and markers. */
  readonly heightAt: (x: number, z: number) => number;
  /**
   * M4.3: `textured` swaps in the splatted ground and the textured water once their textures
   * are loaded (the flat look stays until then and when a load fails); `waterAnimated` scrolls
   * the water texture.
   */
  setQuality(quality: TerrainQuality): void;
  dispose(): void;
}

/** Water scroll offset (texture repeats) at `nowMs` for a flow of `flowMps` and `tileM` per repeat. */
export function waterScroll(nowMs: number, flowMps: number, tileM: number): number {
  if (!(tileM > 0) || !Number.isFinite(nowMs)) return 0;
  const repeats = (nowMs / 1000) * (flowMps / tileM);
  return repeats - Math.floor(repeats);
}

/**
 * Builds the terrain mesh and water surface of a zone scene. `environment` (M4.3.1) enables the
 * detail terrain and the shader water when the quality asks for them.
 */
export function buildTerrain(
  scene: ZoneScene,
  assets: TerrainAssets | null = null,
  environment: EnvironmentVisuals | null = null,
): Terrain {
  const field = decodeGround(scene);
  const heights = terrainHeights(field);
  const group = new Group();
  group.name = `terrain:${scene.id}`;

  const ground = new Mesh(terrainGeometry(field, heights), terrainMaterial);
  ground.name = 'terrain:ground';
  ground.receiveShadow = true;
  group.add(ground);

  const water = waterGeometry(field);
  const waterMesh = water ? new Mesh(water, waterMaterial) : null;
  if (waterMesh) {
    waterMesh.name = 'terrain:water';
    waterMesh.renderOrder = 1;
    group.add(waterMesh);
  }

  const ford = fordSurfaceGeometry(field);
  const fordMesh = ford ? new Mesh(ford, fordMaterial) : null;
  if (fordMesh) {
    fordMesh.name = 'terrain:ford';
    fordMesh.renderOrder = 1;
    group.add(fordMesh);
  }
  const stones = buildStones(fordStones(field), (x, z) => surfaceHeightAt(field, heights, x, z));
  if (stones) group.add(stones);

  // --- M4.3 textured look ----------------------------------------------------------------------
  let textured = false;
  let animated = false;
  let disposed = false;
  let loading = false;
  let groundTextured: MeshLambertMaterial | null = null;
  // M4.3.1 detail look (created on first use).
  let detail = false;
  let waterDetailOn = false;
  let groundPlan: TerrainShaderPlan | null = null;
  let groundDetail: MeshLambertMaterial | null = null;
  let waterDetail: { mesh: Mesh; water: WaterMaterial; ford: WaterMaterial } | null = null;
  const tileM = assets?.visuals.terrain.tile_m ?? 1;
  const groundDetailMaterial = (): MeshLambertMaterial | null => {
    if (!environment || !groundPlan) return null;
    groundDetail ??= createTerrainDetailMaterial(
      planTerrainDetail(groundPlan, environment.terrain_detail, tileM),
      tileM,
      textureAnisotropy(),
    );
    return groundDetail;
  };
  /** Shader water: own per-cell geometry with the depth attribute, ford reuses its surface. */
  const ensureWaterDetail = () => {
    if (waterDetail || !environment || (!waterMesh && !fordMesh)) return waterDetail;
    const flowMps = assets?.visuals.water.flow_mps ?? 0;
    const sheen = new Color(environment.sky.horizon);
    const water = createWaterMaterial(environment.water_detail, { flowMps, ford: false, sheen });
    const ford = createWaterMaterial(environment.water_detail, { flowMps, ford: true, sheen });
    const geometry = waterMesh
      ? waterDetailGeometry(
          field,
          waterSurfaceMask(field),
          WATER_SURFACE_Y,
          waterDepthField(field, heights, WATER_SURFACE_Y, WATER_BED_Y),
        )
      : null;
    const mesh = new Mesh(geometry ?? new BufferGeometry(), water.material);
    mesh.name = 'terrain:water_detail';
    mesh.renderOrder = 1;
    mesh.visible = false;
    group.add(mesh);
    waterDetail = { mesh, water, ford };
    return waterDetail;
  };
  let waterTextured: {
    water: MeshLambertMaterial;
    ford: MeshLambertMaterial;
    map: Texture;
  } | null = null;

  const applyMaterials = () => {
    const detailGround = textured && detail ? groundDetailMaterial() : null;
    ground.material =
      detailGround ?? (textured && groundTextured ? groundTextured : terrainMaterial);
    const useWater = textured && waterTextured !== null;
    if (waterMesh) waterMesh.material = useWater ? waterTextured!.water : waterMaterial;
    if (fordMesh) fordMesh.material = useWater ? waterTextured!.ford : fordMaterial;
    const shader = waterDetailOn ? ensureWaterDetail() : null;
    if (waterMesh) waterMesh.visible = !shader;
    if (waterDetail) waterDetail.mesh.visible = shader !== null && waterMesh !== null;
    if (shader && fordMesh) fordMesh.material = shader.ford.material;
  };

  const loadTextures = (source: TerrainAssets) => {
    if (loading) return;
    loading = true;
    const { terrain, water: waterVisual } = source.visuals;
    const layerLoads = GROUND_TYPES.map((type) => {
      const id = terrain.layers[type];
      if (!id) return Promise.resolve([type, null] as const);
      return source.registry.texture(id).then(
        (texture) => [type, texture] as const,
        () => [type, null] as const,
      );
    });
    void Promise.all(layerLoads).then((results) => {
      if (disposed || !results.some(([, texture]) => texture !== null)) return;
      addSplatAttributes(ground.geometry, field, terrainShades(field));
      const textures = Object.fromEntries(results) as Partial<Record<GroundType, Texture | null>>;
      groundPlan = planTerrainShader(textures, GROUND_COLORS);
      groundTextured = createTerrainMaterial(groundPlan, terrain.tile_m);
      applyMaterials();
    });
    if (!waterMesh && !fordMesh) return;
    source.registry.texture(waterVisual.texture).then(
      (shared) => {
        if (disposed) return;
        // Own copy: the scroll offset must not leak into other users of the shared texture.
        const map = shared.clone();
        map.wrapS = RepeatWrapping;
        map.wrapT = RepeatWrapping;
        map.repeat.set(1 / terrain.tile_m, 1 / terrain.tile_m);
        map.needsUpdate = true;
        waterTextured = {
          map,
          water: new MeshLambertMaterial({
            map,
            color: waterVisual.color,
            transparent: true,
            opacity: waterVisual.opacity,
            depthWrite: false,
          }),
          ford: new MeshLambertMaterial({
            map,
            color: FORD_TEXTURED_COLOR,
            transparent: true,
            opacity: FORD_TEXTURED_OPACITY,
            depthWrite: false,
          }),
        };
        applyMaterials();
      },
      () => {},
    );
  };

  if (waterMesh && assets) {
    const { flow_mps: flow } = assets.visuals.water;
    const tile = assets.visuals.terrain.tile_m;
    // Runs only while the water is drawn; the stream flows along z (north → south).
    waterMesh.onBeforeRender = () => {
      if (!animated || !waterTextured || !textured) return;
      waterTextured.map.offset.y = -waterScroll(performance.now(), flow, tile);
    };
  }
  // Shader water: one clock for stream and ford, advanced only while animated and drawn.
  const tickWater = () => {
    if (!animated || !waterDetail) return;
    const seconds = performance.now() / 1000;
    waterDetail.water.setTime(seconds);
    waterDetail.ford.setTime(seconds);
  };

  return {
    group,
    field,
    heightAt: (x, z) => surfaceHeightAt(field, heights, x, z),
    setQuality(quality) {
      textured = quality.terrain === 'textured' && assets !== null;
      animated = quality.waterAnimated;
      detail = quality.terrainDetail === true && environment !== null;
      waterDetailOn = quality.waterDetail === true && environment !== null;
      if (textured && assets) loadTextures(assets);
      if (!animated && waterTextured) waterTextured.map.offset.y = 0;
      applyMaterials();
      if (waterDetail) {
        waterDetail.mesh.onBeforeRender = tickWater;
        if (fordMesh) fordMesh.onBeforeRender = tickWater;
      }
    },
    dispose() {
      disposed = true;
      ground.geometry.dispose();
      waterMesh?.geometry.dispose();
      fordMesh?.geometry.dispose();
      stones?.dispose();
      groundTextured?.dispose();
      groundDetail?.dispose();
      if (waterDetail) {
        waterDetail.mesh.geometry.dispose();
        waterDetail.water.dispose();
        waterDetail.ford.dispose();
      }
      if (waterTextured) {
        waterTextured.water.dispose();
        waterTextured.ford.dispose();
        waterTextured.map.dispose();
      }
      group.removeFromParent();
    },
  };
}

/** Stepping stones as one instanced mesh, sunk into the ford bed with their tops above water. */
function buildStones(
  stones: readonly SteppingStone[],
  heightAt: (x: number, z: number) => number,
): InstancedMesh | null {
  if (stones.length === 0) return null;
  const mesh = new InstancedMesh(stoneGeometry, stoneMaterial, stones.length);
  mesh.name = 'terrain:ford_stones';
  const matrix = new Matrix4();
  const rotation = new Quaternion();
  const up = new Vector3(0, 1, 0);
  stones.forEach((stone, i) => {
    rotation.setFromAxisAngle(up, stone.yaw);
    const base = Math.min(heightAt(stone.x, stone.z), FORD_BED_Y);
    matrix.compose(
      new Vector3(stone.x, base, stone.z),
      rotation,
      new Vector3(stone.radius, stone.radius, stone.radius),
    );
    mesh.setMatrixAt(i, matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  return mesh;
}
