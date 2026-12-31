/**
 * Instanced ground cover (M4.3.1, docs/milestones/M4.3.1.md §4.8): grass tufts, clover, flowers,
 * ferns, mushrooms and pebbles from `environment.ground_cover`, scattered deterministically per
 * cover cell on the ground types that list them, kept `clearance_m` away from paths, water and
 * blocking props. Only a window around the camera focus is drawn (quality `groundCoverDistanceM`),
 * thinned by `groundCoverDensity` and with distance.
 *
 * Every plant has a place of its own in the window where it is half grown (`coverGone`), and the vertex
 * shader sizes it by the distance to the character of this very frame: plants grow out of the ground,
 * nothing pops. One `InstancedMesh` per cover asset (and material) for the whole window; the instances are
 * rebuilt only when the focus crosses a grid line of half a cover cell, and the window reaches half a
 * step further than anything can be seen, so a rebuild never changes the picture. Nothing is
 * fetched while the density is 0 (`low`). Placement maths is pure and unit-tested. M6.3: layers of the
 * ground type `field` are standing grain, drawn as the procedural tuft of `crop-model.ts` on the ripe
 * strips (`per_m2`, `scale` and `tint` still come from the YAML layer).
 */
import type { Biome, GroundCover, GroundType, MapProp, PropModel } from '@ronnage/content-schema';
import {
  Color,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { AssetRegistry, LoadedModel } from '../assets/asset-registry';
import { propSize } from '../props';
import { hash01 } from '../terrain';
import { meadowAt } from './coast-ground';
import { cropGeometry, cropMaterial, cropStands } from './crop-model';
import { SOUTH_TREES_Z } from './south-look';
import { standFloor } from './stand-floor';
import { onVolcanoWall } from './volcano-wall';

/** The ground grid subset placement reads (`GroundField` of `terrain.ts`, structurally). */
export interface CoverField {
  readonly cols: number;
  readonly rows: number;
  readonly cellSize: number;
  readonly palette: readonly GroundType[];
  readonly cells: Uint8Array;
}

/** Most triangles of seen cover (spec budget on `high`); more = the window gets smaller. What waits around it comes on top. */
export const MAX_COVER_TRIANGLES = 200_000;
/** Ground types nothing grows on or next to (within `clearance_m`). */
export const COVER_FREE_GROUND: ReadonlySet<GroundType> = new Set([
  'cobble',
  'water',
  'bridge',
  'ford',
]);
/** Share of instances kept at the window edge (linear from half the radius on). */
export const COVER_FAR_KEEP = 0.25;
/** A plant grows from nothing to its full size over this share of the window radius. */
export const COVER_GROW = 0.35;
/** Everything has shrunk to nothing at the window edge, over this outer share (no hard edge). */
export const COVER_EDGE_FADE = 0.2;
/** A window over the triangle budget changes its radius by so much per metre the character moves. */
const REACH_PER_M = 0.25;
/** Brightness jitter of an instance (±). */
const COVER_SHADE_JITTER = 0.06;
/** Height-weighted wind sway (m of sideways shift per m of height at full gust). */
const COVER_SWAY = 0.06;
/** Floats per placed candidate: x, y, z, yaw, scale, shade, rank. */
export const COVER_STRIDE = 7;

/** Props that block cover: footprint radius (round) or the prop's rectangle. */
const ROUND_FOOTPRINT: Partial<Record<PropModel, number>> = {
  tree_pine: 0.7,
  tree_oak: 0.8,
  bush: 0.6,
  signpost: 0.25,
};

/** One blocking footprint in world metres (rectangle when `halfW`/`halfD` > 0, else a circle). */
export interface CoverObstacle {
  readonly x: number;
  readonly z: number;
  readonly cos: number;
  readonly sin: number;
  readonly halfW: number;
  readonly halfD: number;
  readonly radius: number;
}

/** Obstacles bucketed by cover cell (`cz * 4096 + cx`). */
export type CoverObstacles = ReadonlyMap<number, readonly CoverObstacle[]>;

const cellKey = (cx: number, cz: number) => cz * 4096 + cx;

/** Footprint of a prop grown by `clearance` (m). Pure. */
export function coverObstacle(prop: MapProp, clearance: number): CoverObstacle {
  const round = ROUND_FOOTPRINT[prop.model];
  const cos = Math.cos(prop.rot);
  const sin = Math.sin(prop.rot);
  if (round !== undefined) {
    return {
      x: prop.x,
      z: prop.z,
      cos,
      sin,
      halfW: 0,
      halfD: 0,
      radius: round * prop.scale + clearance,
    };
  }
  const size = propSize(prop);
  if (prop.model === 'rock_small' || prop.model === 'rock_large') {
    return {
      x: prop.x,
      z: prop.z,
      cos,
      sin,
      halfW: 0,
      halfD: 0,
      radius: size.width / 2 + clearance,
    };
  }
  return {
    x: prop.x,
    z: prop.z,
    cos,
    sin,
    halfW: size.width / 2 + clearance,
    halfD: size.depth / 2 + clearance,
    radius: 0,
  };
}

/** Whether a world point lies inside an obstacle footprint. Pure. */
export function insideObstacle(obstacle: CoverObstacle, x: number, z: number): boolean {
  const dx = x - obstacle.x;
  const dz = z - obstacle.z;
  if (obstacle.radius > 0) return dx * dx + dz * dz < obstacle.radius * obstacle.radius;
  // World → prop space (inverse of three's rotation about +Y).
  const lx = obstacle.cos * dx - obstacle.sin * dz;
  const lz = obstacle.sin * dx + obstacle.cos * dz;
  return Math.abs(lx) < obstacle.halfW && Math.abs(lz) < obstacle.halfD;
}

/** Buckets the footprints of every prop by the cover cells they overlap. Pure. */
export function coverObstacles(
  props: readonly MapProp[],
  cellM: number,
  clearance: number,
): CoverObstacles {
  const buckets = new Map<number, CoverObstacle[]>();
  for (const prop of props) {
    const obstacle = coverObstacle(prop, clearance);
    const reach =
      obstacle.radius > 0 ? obstacle.radius : Math.hypot(obstacle.halfW, obstacle.halfD);
    const cx0 = Math.floor((obstacle.x - reach) / cellM);
    const cx1 = Math.floor((obstacle.x + reach) / cellM);
    const cz0 = Math.floor((obstacle.z - reach) / cellM);
    const cz1 = Math.floor((obstacle.z + reach) / cellM);
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const key = cellKey(cx, cz);
        const list = buckets.get(key);
        if (list) list.push(obstacle);
        else buckets.set(key, [obstacle]);
      }
    }
  }
  return buckets;
}

/** Key of the standing grain among the cover assets (procedural, never loaded). */
export const CROP_COVER = 'crop:grain';

/** M6.3: candidates on the coast, relative to the YAML density, before `coastShare` thins them. */
const COAST_GATHER = 3;

/** Share of the candidates that stand at a point of the coast: dense swathes, open pasture. Pure. */
export function coastShare(type: GroundType, x: number, z: number): number {
  if (type === 'forest') return 0.35 + 0.65 * meadowAt(x, z).tall;
  return 0.1 + 0.9 * meadowAt(x, z).tall;
}

/** Candidates on forest ground, relative to the YAML density, before `standShare` thins them. */
const STAND_GATHER = 5;

/** Share of them that stands at a point: the YAML density in the open, five times as much under a stand. Pure. */
export function standShare(biomeAt: (x: number, z: number) => Biome, x: number, z: number): number {
  return (1 + (STAND_GATHER - 1) * standFloor(biomeAt, x, z)) / STAND_GATHER;
}

/** Everything placement needs about the zone. */
export interface CoverContext {
  readonly field: CoverField;
  readonly heightAt: (x: number, z: number) => number;
  readonly obstacles: CoverObstacles;
  readonly cover: GroundCover;
  /** M4.17: the regions, for the undergrowth of the dark woods (none = no stands). */
  readonly biomeAt?: ((x: number, z: number) => Biome) | undefined;
  /** Water only the client knows: the brooks of the falls. */
  readonly isWet?: ((x: number, z: number) => boolean) | undefined;
}

/** Builds the placement context of a zone. Pure. */
export function coverContext(
  field: CoverField,
  heightAt: (x: number, z: number) => number,
  props: readonly MapProp[],
  cover: GroundCover,
  biomeAt?: (x: number, z: number) => Biome,
  isWet?: (x: number, z: number) => boolean,
): CoverContext {
  return {
    field,
    heightAt,
    obstacles: coverObstacles(props, cover.cell_m, cover.clearance_m),
    cover,
    biomeAt,
    isWet,
  };
}

function groundAt(field: CoverField, x: number, z: number): GroundType | null {
  const col = Math.floor(x / field.cellSize);
  const row = Math.floor(z / field.cellSize);
  if (col < 0 || row < 0 || col >= field.cols || row >= field.rows) return null;
  return field.palette[field.cells[row * field.cols + col] as number] ?? null;
}

/** Whether a cover instance of a `type` layer may stand at (x, z). Pure. */
export function coverAllowed(ctx: CoverContext, type: GroundType, x: number, z: number): boolean {
  const { field, cover } = ctx;
  if (groundAt(field, x, z) !== type) return false;
  const c = cover.clearance_m;
  // Keep off paths and water: grass never touches dirt, pebbles may lie on it.
  for (const [dx, dz] of [
    [c, 0],
    [-c, 0],
    [0, c],
    [0, -c],
  ] as const) {
    const near = groundAt(field, x + dx, z + dz);
    if (near === null) return false;
    if (COVER_FREE_GROUND.has(near)) return false;
    if (near === 'dirt' && type !== 'dirt') return false;
  }
  const list = ctx.obstacles.get(
    cellKey(Math.floor(x / cover.cell_m), Math.floor(z / cover.cell_m)),
  );
  if (list) for (const obstacle of list) if (insideObstacle(obstacle, x, z)) return false;
  return true;
}

/** Candidates of one cover cell at density 1: asset id → `COVER_STRIDE` floats per instance. */
export type CoverCell = ReadonlyMap<string, Float32Array>;

/**
 * Deterministic candidates of cover cell (cx, cz) at density 1: per ground layer
 * `per_m2 × cell area` hashed positions (stochastic rounding), kept where `coverAllowed`; each
 * with a yaw, a scale in the layer's range, a ±6 % shade and a rank in [0, 1) (an instance is
 * drawn when `rank < density × distance keep`, so thinning is stable across presets). Pure.
 */
export function coverCell(ctx: CoverContext, cx: number, cz: number): CoverCell {
  const { cover } = ctx;
  const size = cover.cell_m;
  const area = size * size;
  const out = new Map<string, number[]>();
  // M6.3: `field` last: the salts are the positions in this list, so the new layer must not move the
  // plants of the old zone.
  const types = (Object.keys(cover.layers) as GroundType[]).sort(
    (a, b) => Number(a === 'field') - Number(b === 'field'),
  );
  types.forEach((type) => {
    const layers = cover.layers[type] ?? [];
    layers.forEach((layer, layerIndex) => {
      const salt = 101 + types.indexOf(type) * 31 + layerIndex * 7;
      const expected = layer.per_m2 * area;
      // M6.3: on the coast the same share of plants gathers in the swathes of the meadow.
      const gather =
        cz * size >= SOUTH_TREES_Z && (type === 'grass' || type === 'forest') ? COAST_GATHER : 1;
      // M4.17: ferns and mushrooms gather under the stands of the two dark woods.
      const wood = gather === 1 && type === 'forest' ? ctx.biomeAt : undefined;
      const count = Math.floor(expected * (wood ? STAND_GATHER : gather) + hash01(cx, cz, salt));
      const [minScale, maxScale] = layer.scale;
      const crop = type === 'field';
      const key = crop ? CROP_COVER : layer.asset;
      let list = out.get(key);
      for (let i = 0; i < count; i++) {
        const a = cx * 1024 + i;
        const x = (cx + hash01(a, cz, salt + 1)) * size;
        const z = (cz + hash01(a, cz, salt + 2)) * size;
        if (crop && !cropStands(x, z)) continue;
        if (gather > 1 && hash01(a, cz, salt + 7) >= coastShare(type, x, z)) continue;
        if (wood && hash01(a, cz, salt + 7) >= standShare(wood, x, z)) continue;
        if (!coverAllowed(ctx, type, x, z) || onVolcanoWall(x, z) || ctx.isWet?.(x, z)) continue;
        if (!list) {
          list = [];
          out.set(key, list);
        }
        list.push(
          x,
          ctx.heightAt(x, z),
          z,
          hash01(a, cz, salt + 3) * Math.PI * 2,
          minScale + (maxScale - minScale) * hash01(a, cz, salt + 4),
          1 + (hash01(a, cz, salt + 5) * 2 - 1) * COVER_SHADE_JITTER,
          hash01(a, cz, salt + 6),
        );
      }
    });
  });
  return new Map([...out].map(([asset, values]) => [asset, Float32Array.from(values)]));
}

/** Cover cells whose square touches the disc of `radius` around (x, z). Pure. */
export function coverWindowCells(
  x: number,
  z: number,
  radius: number,
  cellM: number,
): Array<[number, number]> {
  const cells: Array<[number, number]> = [];
  if (!(radius > 0)) return cells;
  const cx0 = Math.floor((x - radius) / cellM);
  const cx1 = Math.floor((x + radius) / cellM);
  const cz0 = Math.floor((z - radius) / cellM);
  const cz1 = Math.floor((z + radius) / cellM);
  for (let cz = cz0; cz <= cz1; cz++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      // Nearest point of the cell to the centre.
      const nx = Math.min(Math.max(x, cx * cellM), (cx + 1) * cellM);
      const nz = Math.min(Math.max(z, cz * cellM), (cz + 1) * cellM);
      if ((nx - x) ** 2 + (nz - z) ** 2 <= radius * radius) cells.push([cx, cz]);
    }
  }
  return cells;
}

/**
 * Where a plant is half grown, as a share of the window radius: `rank` (0–1 among the plants of this
 * density) spreads them from half the radius to its edge, so that a quarter (`COVER_FAR_KEEP`) is left there. Pure.
 */
export function coverGone(rank: number): number {
  return Math.min(1, 0.5 + (0.5 * (1 - rank)) / (1 - COVER_FAR_KEEP));
}

/** Where a plant begins to grow, as a share of the window radius: nothing of it is seen further out. Pure. */
export function coverBegins(gone: number): number {
  return Math.min(1, gone + COVER_GROW / 2);
}

const smooth = (from: number, to: number, value: number): number => {
  const t = Math.min(Math.max((value - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Size of a plant (0–1) at distance `d` from the character; the vertex shader of `growCover` says the same. Pure. */
export function coverSize(d: number, radius: number, gone: number): number {
  const at = d / radius;
  return (
    (1 - smooth(gone - COVER_GROW / 2, gone + COVER_GROW / 2, at)) *
    (1 - smooth(1 - COVER_EDGE_FADE, 1, at))
  );
}

const stepTowards = (from: number, to: number, most: number): number =>
  from < to ? Math.min(from + most, to) : Math.max(from - most, to);

/** One placed instance (output of `coverInstances`). */
export interface CoverInstance {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly scale: number;
  readonly shade: number;
  /** `coverGone` of its rank. */
  readonly gone: number;
  /** The radius of the window in which it just begins to be seen from (x, z) (m). */
  readonly needs: number;
}

/**
 * Every plant that can be seen from anywhere within `slack` metres of (x, z), full size: candidates of the
 * window cells with `rank < density`, as far out as each of them begins to grow. Pure.
 */
export function coverInstances(
  ctx: CoverContext,
  x: number,
  z: number,
  radius: number,
  density: number,
  slack = 0,
  cellOf: (cx: number, cz: number) => CoverCell = (cx, cz) => coverCell(ctx, cx, cz),
): Map<string, CoverInstance[]> {
  const result = new Map<string, CoverInstance[]>();
  if (!(density > 0) || !(radius > 0)) return result;
  for (const [cx, cz] of coverWindowCells(x, z, radius + slack, ctx.cover.cell_m)) {
    for (const [asset, values] of cellOf(cx, cz)) {
      // A thinned grain field reads as weeds: it keeps more of its tufts than the meadow.
      const share = asset === CROP_COVER ? (1 + density) / 2 : density;
      for (let i = 0; i < values.length; i += COVER_STRIDE) {
        const rank = (values[i + 6] as number) / share;
        if (rank >= 1) continue;
        const ix = values[i] as number;
        const iz = values[i + 2] as number;
        const gone = coverGone(rank);
        const begins = coverBegins(gone);
        const d = Math.hypot(ix - x, iz - z);
        if (d >= begins * radius + slack) continue;
        let list = result.get(asset);
        if (!list) {
          list = [];
          result.set(asset, list);
        }
        list.push({
          x: ix,
          y: values[i + 1] as number,
          z: iz,
          yaw: values[i + 3] as number,
          scale: values[i + 4] as number,
          shade: values[i + 5] as number,
          gone,
          needs: d / begins,
        });
      }
    }
  }
  return result;
}

/** Steps of the radius `coverReach` looks at. */
const REACH_STEPS = 64;

/** The widest window, at most `radius`, whose seen plants stay within the triangle budget. Pure. */
export function coverReach(
  instances: ReadonlyMap<string, readonly CoverInstance[]>,
  trianglesOf: (asset: string) => number,
  radius: number,
): number {
  const rings = new Float64Array(REACH_STEPS);
  let seen = 0;
  for (const [asset, list] of instances) {
    const triangles = trianglesOf(asset);
    for (const { needs } of list) {
      if (needs >= radius) continue;
      rings[Math.floor((needs / radius) * REACH_STEPS)]! += triangles;
      seen += triangles;
    }
  }
  let step = REACH_STEPS;
  while (step > 1 && seen > MAX_COVER_TRIANGLES) seen -= rings[--step]!;
  return (radius * step) / REACH_STEPS;
}

/** Unique cover asset ids of a config (load order = first appearance). Pure. */
export function coverAssets(cover: GroundCover): string[] {
  const ids: string[] = [];
  for (const [type, layers] of Object.entries(cover.layers)) {
    if (type === 'field') continue;
    for (const layer of layers ?? []) if (!ids.includes(layer.asset)) ids.push(layer.asset);
  }
  return ids;
}

/** Tint of an asset (first layer naming it with a tint), white without. */
function coverTint(cover: GroundCover, asset: string): Color {
  for (const [type, layers] of Object.entries(cover.layers)) {
    for (const layer of layers ?? []) {
      const key = type === 'field' ? CROP_COVER : layer.asset;
      if (key === asset && layer.tint) return new Color(layer.tint);
    }
  }
  return new Color(0xffffff);
}

// --- rendering ----------------------------------------------------------------------------------

/** One drawable part of a cover model (geometry in model space + its material). */
interface CoverPart {
  readonly geometry: BufferGeometry;
  readonly material: Material;
  readonly triangles: number;
}

/** What the shader of the cover hears every frame. */
interface CoverUniforms {
  /** Seconds, for the wind. */
  readonly uCoverTime: { value: number };
  /** The character (x, z) and the radius of the window (m). */
  readonly uCoverFocus: { value: Vector3 };
}

const glsl = (value: number) => value.toFixed(3);

/** Size by the distance to the character (`coverSize`) and wind sway (height-weighted, phase from the instance position). */
function growCover(material: Material, uniforms: CoverUniforms): void {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uCoverTime;\nuniform vec3 uCoverFocus;\nattribute float coverGone;',
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          '#ifdef USE_INSTANCING',
          '  float coverAt = distance(instanceMatrix[3].xz, uCoverFocus.xy) / uCoverFocus.z;',
          `  transformed *= (1.0 - smoothstep(coverGone - ${glsl(COVER_GROW / 2)}, coverGone + ${glsl(COVER_GROW / 2)}, coverAt))`,
          `    * (1.0 - smoothstep(${glsl(1 - COVER_EDGE_FADE)}, 1.0, coverAt));`,
          '  float coverPhase = instanceMatrix[3].x * 0.43 + instanceMatrix[3].z * 0.31;',
          '  float coverGust = sin(uCoverTime * 1.6 + coverPhase) * 0.6 + sin(uCoverTime * 2.7 + coverPhase * 1.7) * 0.4;',
          `  float coverBend = coverGust * ${glsl(COVER_SWAY)} * max(transformed.y, 0.0);`,
          '  transformed.x += coverBend;',
          '  transformed.z += coverBend * 0.6;',
          '#endif',
        ].join('\n'),
      );
  };
  material.customProgramCacheKey = () => 'ground-cover';
}

/** The standing grain as a cover part. */
function cropPart(uniforms: CoverUniforms): CoverPart {
  const geometry = cropGeometry();
  const material = cropMaterial();
  growCover(material, uniforms);
  // Both sides of a stalk take the light of its up-facing normal (three would flip it on back faces).
  const compile = material.onBeforeCompile.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    compile(shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\nnormal = normalize( vNormal );',
    );
  };
  material.customProgramCacheKey = () => 'ground-cover:crop';
  return { geometry, material, triangles: geometry.getAttribute('position').count / 3 };
}

/** Bakes a loaded model into parts, one per material (meshes sharing a material are merged). */
function coverParts(model: LoadedModel, uniforms: CoverUniforms): CoverPart[] {
  model.scene.updateMatrixWorld(true);
  const byMaterial = new Map<Material, BufferGeometry[]>();
  model.scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const mesh = object as Mesh;
    if (Array.isArray(mesh.material)) return;
    const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    // Instanced draws only need positions, normals, uvs and colours.
    for (const name of Object.keys(geometry.attributes)) {
      if (!['position', 'normal', 'uv', 'color'].includes(name)) geometry.deleteAttribute(name);
    }
    const list = byMaterial.get(mesh.material);
    if (list) list.push(geometry);
    else byMaterial.set(mesh.material, [geometry]);
  });
  const parts: CoverPart[] = [];
  for (const [source, geometries] of byMaterial) {
    const geometry = geometries.length === 1 ? geometries[0]! : mergeGeometries(geometries, false);
    if (!geometry) continue;
    const material = source.clone();
    material.name = `cover:${model.assetId}`;
    growCover(material, uniforms);
    for (const piece of geometries) if (piece !== geometry) piece.dispose();
    const index = geometry.getIndex();
    const triangles = (index ? index.count : geometry.getAttribute('position').count) / 3;
    parts.push({ geometry, material, triangles });
  }
  return parts;
}

export interface GroundCoverQuality {
  readonly groundCoverDensity: number;
  readonly groundCoverDistanceM: number;
  readonly waterAnimated: boolean;
}

export interface GroundCoverLayer {
  readonly group: Group;
  /** Density/distance/animation of the quality preset; fetches the models on first use. */
  setQuality(quality: GroundCoverQuality): void;
  /** Once per frame with the camera focus; rebuilds instances only when it crosses a grid line (a quarter of a cell). */
  update(focus: Vector3): void;
  /** Instances and triangles sent to the card now, also those too far to have any size (debug and tests). */
  stats(): { instances: number; triangles: number; drawCalls: number };
  dispose(): void;
}

/** Most cached cover cells (the window needs ~150 on `high`). */
const MAX_CACHED_CELLS = 2048;

/** Instanced ground cover of a zone (`registry` loads the cover models of the `detail` group). */
export function createGroundCover(
  ctx: CoverContext,
  registry: AssetRegistry,
  now: () => number = () => performance.now(),
): GroundCoverLayer {
  const group = new Group();
  group.name = 'ground-cover';
  const assets = coverAssets(ctx.cover);
  const uniforms: CoverUniforms = {
    uCoverTime: { value: 0 },
    uCoverFocus: { value: new Vector3(0, 0, 1) },
  };
  const parts = new Map<string, CoverPart[]>();
  const meshes = new Map<CoverPart, InstancedMesh>();
  const cells = new Map<number, CoverCell>();
  let density = 0;
  let radius = 0;
  let animated = false;
  let loading = false;
  let disposed = false;
  let builtCol = NaN;
  let builtRow = NaN;
  /** Radius of the window now and the one the budget allows here; they differ only where the cover is very dense. */
  let reach = 0;
  let allowed = 0;
  /** Something else than the place changed (quality, a model came): the window is made anew at once. */
  let stale = true;
  const at = uniforms.uCoverFocus.value;
  /** The grid step, and how far the character can be from the middle of its square (m). */
  const step = ctx.cover.cell_m / 4;
  const slack = step * Math.SQRT1_2;
  const matrix = new Matrix4();
  const rotation = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const position = new Vector3();
  const scale = new Vector3();
  const color = new Color();
  let drawn = { instances: 0, triangles: 0, drawCalls: 0 };

  const cellOf = (cx: number, cz: number): CoverCell => {
    const key = cellKey(cx, cz);
    let cell = cells.get(key);
    if (!cell) {
      if (cells.size >= MAX_CACHED_CELLS) cells.clear();
      cell = coverCell(ctx, cx, cz);
      cells.set(key, cell);
    }
    return cell;
  };

  const load = () => {
    if (loading) return;
    loading = true;
    registry.prefetch('detail');
    if (ctx.cover.layers.field) parts.set(CROP_COVER, [cropPart(uniforms)]);
    for (const asset of assets) {
      registry.model(asset).then(
        (model) => {
          if (disposed) return;
          parts.set(asset, coverParts(model, uniforms));
          stale = true;
        },
        // Missing or failing cover models are simply not drawn.
        () => {},
      );
    }
  };

  const meshFor = (part: CoverPart, capacity: number): InstancedMesh => {
    let mesh = meshes.get(part);
    if (mesh && mesh.instanceMatrix.count >= capacity) return mesh;
    if (mesh) {
      mesh.removeFromParent();
      mesh.dispose();
      // Frees the smaller `coverGone` on the card; the few points of the model go up again with the next draw.
      part.geometry.dispose();
    }
    const room = Math.ceil(capacity * 1.25) + 16;
    mesh = new InstancedMesh(part.geometry, part.material, room);
    part.geometry.setAttribute(
      'coverGone',
      new InstancedBufferAttribute(new Float32Array(room), 1),
    );
    mesh.name = `ground-cover:${part.material.name}`;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    meshes.set(part, mesh);
    group.add(mesh);
    return mesh;
  };

  const trianglesOf = (asset: string): number => {
    let triangles = 0;
    for (const part of parts.get(asset) ?? []) triangles += part.triangles;
    return triangles;
  };

  const rebuild = (x: number, z: number) => {
    let instances = coverInstances(ctx, x, z, radius, density, slack, cellOf);
    allowed = coverReach(instances, trianglesOf, radius);
    if (stale) reach = allowed;
    // The wider of the two: until the next grid line the window may be anything between them.
    const widest = Math.max(reach, allowed);
    if (widest < radius) instances = coverInstances(ctx, x, z, widest, density, slack, cellOf);
    drawn = { instances: 0, triangles: 0, drawCalls: 0 };
    const used = new Set<InstancedMesh>();
    for (const [asset, list] of instances) {
      const tint = coverTint(ctx.cover, asset);
      for (const part of parts.get(asset) ?? []) {
        if (list.length === 0) continue;
        const mesh = meshFor(part, list.length);
        const gone = part.geometry.getAttribute('coverGone') as InstancedBufferAttribute;
        list.forEach((instance, i) => {
          gone.array[i] = instance.gone;
          rotation.setFromAxisAngle(up, instance.yaw);
          position.set(instance.x, instance.y, instance.z);
          scale.setScalar(instance.scale);
          mesh.setMatrixAt(i, matrix.compose(position, rotation, scale));
          mesh.setColorAt(i, color.copy(tint).multiplyScalar(instance.shade));
        });
        mesh.count = list.length;
        mesh.instanceMatrix.needsUpdate = true;
        gone.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.visible = true;
        used.add(mesh);
        drawn.instances += list.length;
        drawn.triangles += list.length * part.triangles;
        drawn.drawCalls++;
      }
    }
    for (const mesh of meshes.values()) {
      if (!used.has(mesh)) {
        mesh.count = 0;
        mesh.visible = false;
      }
    }
  };

  return {
    group,
    setQuality(quality) {
      density = Math.max(0, Math.min(quality.groundCoverDensity, 1));
      radius = Math.max(0, quality.groundCoverDistanceM);
      animated = quality.waterAnimated;
      stale = true;
      group.visible = density > 0 && radius > 0;
      if (group.visible && assets.length > 0) load();
      if (!animated) uniforms.uCoverTime.value = 0;
    },
    update(focus) {
      if (!group.visible || parts.size === 0) return;
      if (animated) uniforms.uCoverTime.value = now() / 1000;
      const moved = Math.hypot(focus.x - at.x, focus.z - at.y);
      const col = Math.floor(focus.x / step);
      const row = Math.floor(focus.z / step);
      if (stale || col !== builtCol || row !== builtRow) {
        if (moved > step) stale = true;
        builtCol = col;
        builtRow = row;
        rebuild((col + 0.5) * step, (row + 0.5) * step);
        stale = false;
      }
      if (reach !== allowed) reach = stepTowards(reach, allowed, moved * REACH_PER_M);
      at.set(focus.x, focus.z, reach);
    },
    stats: () => ({ ...drawn }),
    dispose() {
      disposed = true;
      for (const mesh of meshes.values()) mesh.dispose();
      for (const list of parts.values()) {
        for (const part of list) {
          part.geometry.dispose();
          part.material.dispose();
        }
      }
      meshes.clear();
      parts.clear();
      cells.clear();
      group.removeFromParent();
    },
  };
}
