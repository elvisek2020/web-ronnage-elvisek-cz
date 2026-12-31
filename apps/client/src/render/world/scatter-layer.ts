/**
 * M6.2 vegetation of the new regions (docs/milestones/M6.2.md §3.7, §10.6, ADR 0039): the trees,
 * bushes, rocks and reeds of the shared deterministic scatter (`scatterCell` of @ronnage/shared,
 * the same call map-gen uses to block the trunks), plus decorative trees and
 * boulders on blocked slopes. Nothing per tree is stored anywhere.
 *
 * Work is split into 128 m sectors, computed lazily (≤ 1 sector per frame) and drawn by distance:
 *
 * | band  | sector distance from the focus  | look                                                  |
 * | ----- | ------------------------------- | ----------------------------------------------------- |
 * | near  | ≤ `treeLodDistanceM`, ≤ 180 plants | GLB near variants (one global instanced set)        |
 * | mid   | ≤ max(110, 0.4 · `propViewM`)   | GLB far variants, procedural detail without them      |
 * | far   | ≤ `propViewM`                   | procedural blobs (≤ 30 triangles), thinned to 35 %    |
 * | shell | ≤ the fog end                   | crown shells: one merged canopy mesh per sector       |
 *
 * Mid and far bands are ONE merged, vertex-coloured mesh per sector (`scatter-merge.ts`, one draw
 * call; frustum culling per sector); plants inside the near circle are collapsed in the vertex
 * shader while the near set draws them (`wind.ts`). Trees and reeds
 * sway in the wind (`wind.ts`, quality `vegetationWind`). GLB variants of a kind load the first
 * time one of its sectors comes within 400 m (`REGION_LOAD_M`), so the lazy `region` group is only
 * fetched near the regions that use it. M4.15: plants of a kind whose GLB variants are still on
 * their way are left out of the merged bands (no procedural stand-in pops into a GLB tree); the
 * sector is rebuilt when they arrive.
 *
 * With impostors (medium and high) `mid` and `far` draw the same: every plant as a picture (`tree-impostors.ts`), stones as their GLB
 * far variants. What is seen of a plant follows from its own distance, in the shader: the near model takes the place of the
 * far form point by point, and in the distance some plants are left out one by one (`plant-forms.ts`).
 */
import type { MapProp, PropVisual, WorldVisuals } from '@ronnage/content-schema';
import {
  SCATTER_CELL_M,
  SCATTER_SEED,
  groveCore,
  groveDensity,
  presetFor,
  scatterCell,
  scatterCleared,
  type CollisionGrid,
  type ScatterKind,
} from '@ronnage/shared';
import {
  Color,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Quaternion,
  Vector2,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { AssetRegistry } from '../assets/asset-registry';
import type { AtmosphereUniforms } from '../atmosphere';
import { DEFAULT_PROP_SIZE, PROP_SINK_M, instancedPlacement } from '../props';
import { fallCorridor } from './cliff-fall';
import { coastRock } from './coast-rock';
import { hash01, valueNoise } from './ground-palette';
import { partsBounds, templateParts, type TemplatePart } from './model-instances';
import { fitMatrix, propShade } from './prop-placement';
import { farStrideAt, farTerrainHeightAt, type TerrainHeights } from './terrain-heights';
import { farMeshStride } from './terrain-tiles';
import { bombShade, onVolcanoWall } from './volcano-wall';
import {
  SCATTER_KINDS,
  TREE_KINDS,
  crownColor,
  softNormals,
  vegetationBlob,
  vegetationDetail,
} from './vegetation-models';
import { mergeSector, type MergeEntry } from './scatter-merge';
import { STUMP_M, sectionLoops, withStumpLid } from './tree-stump';
import {
  BUSH_LIGHT,
  CAMERA_MOVE_M,
  NEAR_MOVE_M,
  createNearCircles,
  nearQueue,
  nearUsed,
  nextReach,
  type PlantForm,
} from './plant-forms';
import {
  lookThrough,
  shadowSize,
  treeGone,
  treeShadowMaterial,
  type SeePoint,
} from './see-through';
import { SOUTH_TREES_Z, darkenPlainGreen } from './south-look';
import { activeRenderer } from '../renderer';
import { drawOnceCovered } from '../warm-draw';
import {
  createImpostorAtlas,
  IMPOSTOR_KIND_ROWS,
  impostorGeometry,
  type ImpostorAtlas,
  type ImpostorInstance,
} from './tree-impostors';
import {
  LOW_PLANT_FLAG,
  NO_NEAR_FLAG,
  createWindSwitch,
  isBark,
  mergedVegetationMaterial,
  windMaterial,
  type WindSwitch,
} from './wind';

/** M6.3: share of a boulder's height under the water it stands in, and where its footprint is probed. */
const WET_ROCK_SHARE = 0.36;
/** On a cliff a boulder is buried up to this share of its height, never deeper. */
const MAX_ROCK_SINK = 0.66;
const AROUND: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
/** Edge of one vegetation sector (m): 4 × 4 scatter cells. */
export const SECTOR_M = 128;
/** GLB variants of a kind load once one of its sectors is this close to the focus (m). */
export const REGION_LOAD_M = 400;
/** Instance stride: x, y, z, yaw, scale, shade (negative: a boulder of a rock face, `shadeOf`). */
const STRIDE = 6;
/**
 * M4.17: boulders on ledges and feet of a face throw no shadow. The terrain throws none, so theirs lay as
 * dark blots on open ground far below, joined to nothing.
 */
const throwsShadow = (list: ArrayLike<number>, i: number) => (list[i * STRIDE + 5] ?? 1) > 0;
const shadeOf = (list: ArrayLike<number>, i: number) => Math.abs(list[i * STRIDE + 5] ?? 1);
/**
 * Round 1 decorative fill on cells nobody can walk on (visual only, never collision): conifers on
 * blocked slopes below `SLOPE_FOREST_TOP_M` (ridge and massif flanks), boulders at cliff feet, and
 * walk-through bushes ringing the shared scatter's groves (forest edges).
 */
const SLOPE_FOREST_STEP_M = 5;
const SLOPE_FOREST_TOP_M = 78;
/** Height (m) above which the old valley window gets slope forest (its rim banks). */
const OLD_VALLEY_BANK_Y = 4;
/** Slopes between these normal y values carry slope forest (steeper = bare rock faces). */
const SLOPE_FOREST_NORMAL: readonly [number, number] = [0.45, 0.95];
/** Boulders sit where a cliff levels out into its foot. */
const BOULDER_NORMAL: readonly [number, number] = [0.72, 0.9];
const EDGE_STEP_M = 4;
/** Round 2 meadow thickets of the old valley: cell (m), chance per cell, clearance (m). */
const MEADOW_STEP_M = 9;
const MEADOW_CHANCE = 0.3;
const MEADOW_CLEAR_M = 2.5;
/** Round 2 cliff boulders: candidate spacing (m) and chances on faces and at their feet. */
const CLIFF_ROCK_STEP_M = 5;
/**
 * Round 4: denser talus (clusters of 1–3 at the cliff feet) and bigger, less buried boulders on the
 * ledges of the faces: real geometry on the silhouette sells the cliffs (was 7 m, 0.07 / 0.24).
 */
const CLIFF_ROCK_CHANCE = { face: 0.11, talus: 0.4 } as const;
/** Grove core band of the forest edge undergrowth (between meadow and dense core). */
const EDGE_CORE: readonly [number, number] = [0.06, 0.45];
/** Slope forest kind per biome (others: pines with some birches low down). */
const SLOPE_FOREST_KIND: Readonly<Partial<Record<string, ScatterKind | null>>> = {
  ash_waste: 'tree_dead',
  marsh: null,
  lake: 'tree_birch',
  alder_wood: 'tree_twisted',
};
/** Ground types that never get decorative fill (water, snow, glowing cracks, paved and roads). */
const NO_FILL_GROUND: ReadonlySet<string> = new Set([
  'water',
  'snow',
  'ember',
  'cobble',
  'bridge',
  'ford',
  'boardwalk',
  'dirt',
  'sand',
]);
/** Scatter on ground steeper than this (normal y, ~45°) is not drawn (cliff faces). */
const STEEPEST_NORMAL_Y = 0.7;
/** Round 2: low plants drawn with the near GLB look only within `LOW_NEAR_M` (plant-forms.ts). */
const LOW_PLANTS: ReadonlySet<ScatterKind> = new Set(['bush', 'reeds']);
/** Round 3: share of footprint radius × slope that rocks sink on sloped ground. */
const ROCK_SLOPE_SINK = 0.8;
/** The lowest points of a tree up to this much above its deepest root say where it stands (m). */
const FOOT_BAND_M = 0.25;
/** Kinds without wind (rocks). */
const STILL: ReadonlySet<ScatterKind> = new Set(['rock_small', 'rock_large']);
/** Per-kind sway scale (low plants bend more per metre). */
const WIND_SCALE: Partial<Record<ScatterKind, number>> = { reeds: 3, bush: 1.8 };
/** Kinds thinned by `vegetationDensity` (trees and rocks block movement, so they always stay). */
const THINNED: ReadonlySet<ScatterKind> = new Set(['bush', 'reeds']);
/** Bands are re-planned after the focus moved this far (m). */
const PLAN_MOVE_M = 8;
/**
 * Most plants drawn with their full GLB look (nearest first; round 3: 150, was 180; round 4: 190,
 * the impostor far band freed the triangles).
 */
export const NEAR_MAX = 190;
/**
 * Presets with a near radius below `NEAR_FULL_RADIUS_M` (medium) draw at most this many. Round 3:
 * 90 (was 80; 140 broke the 800k triangle budget), and the circle is centred on the character, so
 * the trees beside it are always the full GLB look. Round 4: 120 (impostors freed the budget).
 */
export const NEAR_MAX_REDUCED = 120;
/**
 * Round 3: the near circle sits near the camera TARGET (the character), pulled towards the camera
 * by at most this share of the camera distance (and `NEAR_PULL_RADIUS` × radius).
 */
const NEAR_PULL = 0.35;
const NEAR_PULL_RADIUS = 0.35;
/** Place of the near set among the solid things of the picture, which three otherwise draws by the age of their materials. */
const NEAR_ORDER = -1;
/** The far mesh sinks this much (world-terrain `FAR_SINK_M`). */
const FAR_MESH_SINK_M = 0.06;
/** Round 3: shells sink by slope × cell × this (no blobs over convex ridges). */
const SHELL_SLOPE_SINK = 0.5;
/** Shell cell edge (m). */
const SHELL_CELL_M = 8;
// Round 4: 36 (was 45, so high fell back to the reduced cap): the impostor far band freed the
// triangles for the full near set on high.
const NEAR_FULL_RADIUS_M = 36;

export type SectorBand = 'none' | 'mid' | 'far' | 'shell';
/** What a sector draws: a band, or `stale` = its meshes must be rebuilt (look or source changed). */
type BuiltBand = SectorBand | 'stale';

/** The subset of `RenderQuality` the scatter follows. */
export interface ScatterQuality {
  readonly propModels: boolean;
  readonly propViewM: number;
  readonly treeLodDistanceM: number;
  readonly vegetationDensity: number;
  readonly vegetationWind: boolean;
  readonly fogFar: number;
  /** Round 3: far trees and shells stand on the far terrain mesh of this preset. */
  readonly terrain?: 'flat' | 'textured';
  readonly postProcessing?: 'none' | 'fxaa' | 'full';
}

/** Instances of one sector by kind (`STRIDE` floats each). */
export type SectorInstances = Map<ScatterKind, Float32Array>;

/** The lookups the scatter needs (the height model + optional collision grid). */
export interface ScatterSource {
  readonly heights: TerrainHeights;
  readonly collision: CollisionGrid | null;
  /** Where the fill of the blocked slopes stays away: the ways of the falls (`cliff-fall.ts`). */
  readonly isBare?: (x: number, z: number) => boolean;
}

/** A hand-placed map prop the vegetation layer draws (with its index in `ZoneScene.props`). */
export interface PlacedPlant {
  readonly prop: MapProp;
  readonly index: number;
}

/** Map prop models the vegetation layer takes over from the prop layer (= the scatter kinds). */
export const VEGETATION_MODELS: ReadonlySet<MapProp['model']> = new Set<MapProp['model']>(
  SCATTER_KINDS,
);

/** Hand-placed vegetation of a scene by sector key (`sz * 4096 + sx`). Pure. */
export function placedBySector(props: readonly MapProp[]): Map<number, PlacedPlant[]> {
  const out = new Map<number, PlacedPlant[]>();
  props.forEach((prop, index) => {
    if (!VEGETATION_MODELS.has(prop.model)) return;
    const key = Math.floor(prop.z / SECTOR_M) * 4096 + Math.floor(prop.x / SECTOR_M);
    const list = out.get(key) ?? [];
    list.push({ prop, index });
    out.set(key, list);
  });
  return out;
}

/**
 * Round 2 tree scale (visual only; trunks block the same cells): the 4.2 m reference trees looked
 * like miniatures next to the houses. Scatter trees grow 1.15–1.75× (bigger in grove cores, with
 * per-tree variance), hand-placed trees of the old valley 1.3×.
 */
// Round 4: 1.6 (was 1.3) with ±35 % per-tree jitter (`PLACED_TREE_JITTER`): next to the houses
// the hand-placed trees read as identical lollipops.
const PLACED_TREE_SCALE = 1.6;
const PLACED_TREE_JITTER = 0.35;
export function treeScale(kind: ScatterKind, x: number, z: number): number {
  if (!TREE_KINDS.has(kind)) return 1;
  const core = groveCore(groveDensity(SCATTER_SEED, x, z));
  return 1.15 + 0.35 * core + 0.25 * hash01(Math.round(x * 8), Math.round(z * 8), 33);
}

/**
 * M4.17: a trunk blocks 1 × 1 m. Models with a thick stem stay below the scale at which it is drawn wider than
 * about 0.85 m from its axis at the knee (measured on the shipped GLB; the largest oaks and birches had 1.2–1.5 m, so
 * one walked into the wood).
 */
const MAX_TRUNK_SCALE: Readonly<Partial<Record<ScatterKind, number>>> = {
  tree_oak: 2.4,
  tree_birch: 1.9,
  tree_twisted: 2.1,
};
function trunkScale(kind: ScatterKind, scale: number, x: number, z: number): number {
  const most = MAX_TRUNK_SCALE[kind];
  if (most === undefined || scale <= most * 0.9) return scale;
  return Math.min(scale, most * (0.9 + 0.1 * hash01(Math.round(x * 8), Math.round(z * 8), 34)));
}

/** Shade jitter of hand-placed vegetation (the prop layer's `NATURE_SHADE`). */
const PLACED_SHADE = 0.08;

/** Ground steeper than this (normal y, about 50°) carries no boulder. */
const LEDGE_NORMAL_Y = 0.64;
/** Slopes at least this steep (normal y) carry their trees in clumps; all of it is blocked ground. */
const WOODED_NORMAL_Y = 0.84;

/**
 * M6.3: the trees of the coast ridges stand together: woods on ledges and in gullies, bare rock between
 * them (one tree here and there looked like dots on clay). Factor on the chance of a tree. Pure.
 */
export function ledgeWoods(x: number, z: number, normalY: number): number {
  if (normalY > WOODED_NORMAL_Y) return 1;
  // Gullies run down to the south: long in z, short in x.
  const clump =
    valueNoise(x / 23 + 3, z / 41 + 7, 171) * 0.7 + valueNoise(x / 9, z / 12, 172) * 0.3;
  if (clump < 0.55) return 0;
  return normalY > 0.6 ? 3 : 1.6;
}

function blockedAt(grid: CollisionGrid, x: number, z: number): boolean {
  const col = Math.floor(x / grid.cellSize);
  const row = Math.floor(z / grid.cellSize);
  if (col < 0 || row < 0 || col >= grid.cols || row >= grid.rows) return true;
  return grid.blocked[row * grid.cols + col] === 1;
}

/** Ground of beaches and river banks: open down to the water, so nothing decorative grows there. */
const BANKS: ReadonlySet<string> = new Set(['sand', 'mud']);
/** Room (m) a trunk of the decorative slope forest needs on blocked ground. */
const TRUNK_ROOM_M = 0.9;

function blockedAround(grid: CollisionGrid, x: number, z: number): boolean {
  return AROUND.every(([dx, dz]) => blockedAt(grid, x + dx * TRUNK_ROOM_M, z + dz * TRUNK_ROOM_M));
}

/**
 * Instances of sector (sx, sz): `scatterCell` of its 4 × 4 cells (seed `SCATTER_SEED`, lookups on
 * the scene's ground and biome grids, exactly map-gen's), plus the decorative fill of
 * blocked slopes. Pure (given the source).
 */
export function sectorInstances(
  source: ScatterSource,
  sx: number,
  sz: number,
  placed: readonly PlacedPlant[] = [],
): SectorInstances {
  const { heights } = source;
  const lookup = { biomeAt: heights.biomeAt, groundAt: heights.groundTypeAt };
  const lists = new Map<ScatterKind, number[]>();
  const push = (
    kind: ScatterKind,
    x: number,
    z: number,
    rot: number,
    scale: number,
    shade: number,
    sink = PROP_SINK_M,
  ) => {
    // The thickets that ring every wood were bright green round the burnt ones too. One walks through them, so nothing else changes.
    if (kind === 'bush' && heights.biomeAt(x, z) === 'ash_waste') return;
    let list = lists.get(kind);
    if (!list) {
      list = [];
      lists.set(kind, list);
    }
    // Round 3: rocks sink by their footprint radius × the slope (no boulders floating on ledges).
    let extra = 0;
    if (STILL.has(kind)) {
      heights.normalAt(x, z, rockNormal);
      const ny = Math.max(rockNormal.y, 0.2);
      const slope = Math.sqrt(Math.max(1 - ny * ny, 0)) / ny;
      const radius = (DEFAULT_PROP_SIZE[kind as MapProp['model']].width / 2) * scale;
      extra = Math.min(radius * slope * ROCK_SLOPE_SINK, radius * 1.2);
    }
    list.push(x, heights.surfaceAt(x, z) - sink - extra, z, rot, scale, shade);
  };
  const rockNormal = { x: 0, y: 1, z: 0 };
  const cellsPerSector = SECTOR_M / SCATTER_CELL_M;
  const normal = { x: 0, y: 1, z: 0 };
  const widthM = heights.ground.cols * heights.ground.cellSize;
  const depthM = heights.ground.rows * heights.ground.cellSize;
  for (let dz = 0; dz < cellsPerSector; dz++) {
    for (let dx = 0; dx < cellsPerSector; dx++) {
      const cx = sx * cellsPerSector + dx;
      const cz = sz * cellsPerSector + dz;
      if (cx * SCATTER_CELL_M >= widthM || cz * SCATTER_CELL_M >= depthM) continue;
      for (const instance of scatterCell(SCATTER_SEED, cx, cz, lookup)) {
        // Nothing stands on a cliff face (cliffs are blocked anyway: visual only, no collision
        // consequence; map-gen blocks the same trunk cells either way).
        heights.normalAt(instance.x, instance.z, normal);
        if (normal.y < STEEPEST_NORMAL_Y || onVolcanoWall(instance.x, instance.z)) continue;
        // M6.3: the same woods on the slopes of the coast (blocked ground, so nothing to walk into).
        if (
          instance.z >= SOUTH_TREES_Z &&
          normal.y < WOODED_NORMAL_Y &&
          TREE_KINDS.has(instance.kind) &&
          ledgeWoods(instance.x, instance.z, normal.y) < 0.5
        )
          continue;
        push(
          instance.kind,
          instance.x,
          instance.z,
          instance.rot,
          trunkScale(
            instance.kind,
            instance.scale * treeScale(instance.kind, instance.x, instance.z),
            instance.x,
            instance.z,
          ),
          (0.92 + hash01(Math.round(instance.x * 16), Math.round(instance.z * 16), 31) * 0.16) *
            (STILL.has(instance.kind) ? bombShade(instance.x, instance.z) : 1),
        );
      }
    }
  }
  // M6.3: a boulder on the coast sits in the ground, not on it: on its lowest corner, and one that
  // touches water goes on under it for `WET_ROCK_SHARE` of its height.
  const placedSurface = (prop: MapProp) => (x: number, z: number) => {
    const surface = heights.surfaceAt(x, z);
    if (z < SOUTH_TREES_Z || !STILL.has(prop.model as ScatterKind)) return surface;
    const size = DEFAULT_PROP_SIZE[prop.model];
    const reach = (size.width / 2) * prop.scale * 0.8;
    let base = surface;
    let water = heights.waterLevelAt(x, z);
    for (const [dx, dz] of AROUND) {
      base = Math.min(base, heights.groundAt(x + dx * reach, z + dz * reach));
      const level = heights.waterLevelAt(x + dx * reach, z + dz * reach);
      if (Number.isFinite(level) && !(water <= level)) water = level;
    }
    const height = size.height * prop.scale;
    if (Number.isFinite(water)) return Math.min(base, water - WET_ROCK_SHARE * height);
    return Math.max(base, surface - MAX_ROCK_SINK * height);
  };
  // Hand-placed trees, bushes, rocks and reeds of the map (the old valley's): the prop layer's
  // placement (yaw and size jitter by prop index), so they look exactly as before M6.2.
  for (const { prop, index } of placed) {
    const placement = instancedPlacement(prop, index, placedSurface(prop));
    const size = DEFAULT_PROP_SIZE[prop.model];
    const fitByHeight = TREE_KINDS.has(prop.model as ScatterKind);
    const ratio = fitByHeight
      ? (prop.height ?? size.height) / size.height
      : (prop.width ?? size.width) / size.width;
    const kind = prop.model as ScatterKind;
    let list = lists.get(kind);
    if (!list) {
      list = [];
      lists.set(kind, list);
    }
    list.push(
      placement.position.x,
      placement.position.y,
      placement.position.z,
      placement.yaw,
      prop.scale *
        placement.jitter *
        ratio *
        (fitByHeight
          ? PLACED_TREE_SCALE *
            (1 +
              (hash01(Math.round(prop.x * 4), Math.round(prop.z * 4), 37) * 2 - 1) *
                PLACED_TREE_JITTER)
          : 1),
      propShade(index, PLACED_SHADE),
    );
  }
  const grid = source.collision;
  if (grid) {
    const x0 = sx * SECTOR_M;
    const z0 = sz * SECTOR_M;
    const slope = { x: 0, y: 1, z: 0 };
    // Slope forest and boulders on blocked slopes (outside the old valley window).
    for (let z = z0; z < Math.min(z0 + SECTOR_M, depthM); z += SLOPE_FOREST_STEP_M) {
      for (let x = x0; x < Math.min(x0 + SECTOR_M, widthM); x += SLOPE_FOREST_STEP_M) {
        const ix = Math.round(x);
        const iz = Math.round(z);
        const px = x + 0.5 + hash01(ix, iz, 61) * (SLOPE_FOREST_STEP_M - 1);
        const pz = z + 0.5 + hash01(ix, iz, 62) * (SLOPE_FOREST_STEP_M - 1);
        if (!blockedAt(grid, px, pz) || onVolcanoWall(px, pz) || source.isBare?.(px, pz)) continue;
        const ground = heights.groundTypeAt(px, pz);
        if (NO_FILL_GROUND.has(ground) || scatterCleared(px, pz)) continue;
        // No such tree at the water's edge or half on open land, it has no collision (M4.17: the old land too).
        if (BANKS.has(ground) || !blockedAround(grid, px, pz)) continue;
        heights.normalAt(px, pz, slope);
        const y = heights.surfaceAt(px, pz);
        // Round 2: the old valley window keeps its flat floor untouched, but its rim banks (the
        // wall behind Lipovec) get the slope forest too.
        if (px < 256 && pz < 256 && y < OLD_VALLEY_BANK_Y) continue;
        const biome = heights.biomeAt(px, pz);
        const roll = hash01(ix, iz, 63);
        if (slope.y >= BOULDER_NORMAL[0] && slope.y <= BOULDER_NORMAL[1] && roll < 0.12) {
          push(
            roll < 0.05 ? 'rock_large' : 'rock_small',
            px,
            pz,
            hash01(ix, iz, 64) * Math.PI * 2,
            1 + hash01(ix, iz, 65) * 1.2,
            (0.85 + hash01(ix, iz, 66) * 0.25) * bombShade(px, pz),
          );
          continue;
        }
        if (slope.y < SLOPE_FOREST_NORMAL[0] || slope.y > SLOPE_FOREST_NORMAL[1]) continue;
        if (y > SLOPE_FOREST_TOP_M) continue;
        const preferred = SLOPE_FOREST_KIND[biome];
        if (preferred === null) continue;
        // Denser in the grove mask's cores, sparser up high and on rock.
        const core = groveCore(groveDensity(SCATTER_SEED, px, pz));
        // Round 2: forest climbs steeper banks too (thinner there), so rim banks and massif
        // flanks read as wooded hills instead of bare clay walls.
        const chance =
          (0.35 + 0.5 * core) *
          (ground === 'rock' ? 0.45 : 1) *
          (0.45 + 0.55 * Math.min(Math.max((slope.y - 0.45) / 0.2, 0), 1)) *
          (1 - 0.6 * Math.max(0, (y - 40) / (SLOPE_FOREST_TOP_M - 40)));
        if (hash01(ix, iz, 67) >= chance * (pz >= SOUTH_TREES_Z ? ledgeWoods(px, pz, slope.y) : 1))
          continue;
        const kind: ScatterKind =
          preferred ?? (y < 30 && hash01(ix, iz, 68) < 0.25 ? 'tree_birch' : 'tree_pine');
        push(
          kind,
          px,
          pz,
          hash01(ix, iz, 69) * Math.PI * 2,
          (0.8 + hash01(ix, iz, 70) * 0.6) * (0.85 + 0.3 * core) * 1.3,
          0.82 + hash01(ix, iz, 71) * 0.22,
        );
      }
    }
    // Round 2 meadow thickets in the old valley window (hand-placed M4 vegetation left its
    // meadows bare): walk-through clusters of bushes on open grass, clear of anything blocked
    // (walls, houses, trunks) by 2.5 m, so the start town sits among hedges and shrubs.
    if (x0 < 256 && z0 < 256) {
      for (let z = z0; z < Math.min(z0 + SECTOR_M, 256); z += MEADOW_STEP_M) {
        for (let x = x0; x < Math.min(x0 + SECTOR_M, 256); x += MEADOW_STEP_M) {
          const ix = Math.round(x);
          const iz = Math.round(z);
          if (hash01(ix, iz, 141) >= MEADOW_CHANCE) continue;
          const cx = x + 1 + hash01(ix, iz, 142) * (MEADOW_STEP_M - 2);
          const cz = z + 1 + hash01(ix, iz, 143) * (MEADOW_STEP_M - 2);
          const members = 2 + Math.floor(hash01(ix, iz, 144) * 4);
          for (let m = 0; m < members; m++) {
            const a = hash01(ix + m, iz, 145) * Math.PI * 2;
            const r = 0.6 + hash01(ix, iz + m, 146) * 2.2;
            const px = cx + Math.cos(a) * r;
            const pz = cz + Math.sin(a) * r;
            if (heights.groundTypeAt(px, pz) !== 'grass') continue;
            const clear = MEADOW_CLEAR_M;
            if (
              blockedAt(grid, px, pz) ||
              blockedAt(grid, px + clear, pz) ||
              blockedAt(grid, px - clear, pz) ||
              blockedAt(grid, px, pz + clear) ||
              blockedAt(grid, px, pz - clear)
            )
              continue;
            push(
              'bush',
              px,
              pz,
              hash01(ix + m, iz + m, 147) * Math.PI * 2,
              0.75 + hash01(ix + m, iz, 148) * 0.8,
              0.86 + hash01(ix, iz + m, 149) * 0.22,
            );
          }
        }
      }
    }
    // Round 2 cliff boulders (visual only, blocked cells): big rocks on the reshaped rock faces
    // and their ledges, talus at the feet where the relief fades out; half buried.
    for (let z = z0; z < Math.min(z0 + SECTOR_M, depthM); z += CLIFF_ROCK_STEP_M) {
      for (let x = x0; x < Math.min(x0 + SECTOR_M, widthM); x += CLIFF_ROCK_STEP_M) {
        const ix = Math.round(x);
        const iz = Math.round(z);
        const px = x + 0.5 + hash01(ix, iz, 121) * (CLIFF_ROCK_STEP_M - 1);
        const pz = z + 0.5 + hash01(ix, iz, 122) * (CLIFF_ROCK_STEP_M - 1);
        const rock = heights.rockAt(px, pz);
        if (rock < 0.04 || !blockedAt(grid, px, pz) || onVolcanoWall(px, pz)) continue;
        if (source.isBare?.(px, pz)) continue;
        if (NO_FILL_GROUND.has(heights.groundTypeAt(px, pz))) continue;
        const roll = hash01(ix, iz, 123);
        const face = rock > 0.45;
        const burnt = bombShade(px, pz);
        // Nothing sticks to a wall: only ledges and feet of the faces carry boulders (M4.17: everywhere).
        heights.normalAt(px, pz, slope);
        if (slope.y < LEDGE_NORMAL_Y || (face && hash01(ix, iz, 128) < 0.5)) continue;
        if (roll >= (face ? CLIFF_ROCK_CHANCE.face : CLIFF_ROCK_CHANCE.talus)) continue;
        if (face) {
          // Ledge boulders: 1.4–3.4 × a rock_large, only half buried (they jut out of the face).
          const size = 1.4 + hash01(ix, iz, 124) * 2;
          push(
            'rock_large',
            px,
            pz,
            hash01(ix, iz, 125) * Math.PI * 2,
            size,
            -(0.78 + hash01(ix, iz, 126) * 0.3) * burnt,
            size * 0.55,
          );
          continue;
        }
        // Talus: a cluster of 1–3 blocks of mixed sizes around the candidate.
        const members = 1 + Math.floor(hash01(ix, iz, 127) * 3);
        for (let m = 0; m < members; m++) {
          const a = hash01(ix + m, iz, 128) * Math.PI * 2;
          const r = m === 0 ? 0 : 0.8 + hash01(ix, iz + m, 129) * 1.8;
          const qx = px + Math.cos(a) * r;
          const qz = pz + Math.sin(a) * r;
          if (!blockedAt(grid, qx, qz)) continue;
          const size = 0.7 + hash01(ix + m, iz + m, 124) * 1.4;
          push(
            size > 1.5 ? 'rock_large' : 'rock_small',
            qx,
            qz,
            hash01(ix + m, iz, 125) * Math.PI * 2,
            size > 1.5 ? size : size * 2.2,
            -(0.8 + hash01(ix, iz + m, 126) * 0.3) * burnt,
            // Two thirds buried (a rock_large is 1.9 m tall at scale 1).
            size * 0.8,
          );
        }
      }
    }
    // Walk-through undergrowth ringing the groves (where trees can grow, between meadow and core).
    for (let z = z0; z < Math.min(z0 + SECTOR_M, depthM); z += EDGE_STEP_M) {
      for (let x = x0; x < Math.min(x0 + SECTOR_M, widthM); x += EDGE_STEP_M) {
        const ix = Math.round(x);
        const iz = Math.round(z);
        const px = x + 0.4 + hash01(ix, iz, 81) * (EDGE_STEP_M - 0.8);
        const pz = z + 0.4 + hash01(ix, iz, 82) * (EDGE_STEP_M - 0.8);
        // M6.3: no undergrowth in the clearings of the scatter (Kotvín, farms, the view of the pass).
        if ((px < 256 && pz < 256) || scatterCleared(px, pz)) continue;
        const core = groveCore(groveDensity(SCATTER_SEED, px, pz));
        if (core < EDGE_CORE[0] || core > EDGE_CORE[1]) continue;
        const preset = presetFor(heights.biomeAt(px, pz), heights.groundTypeAt(px, pz));
        if (!preset?.kinds.some((rule) => TREE_KINDS.has(rule.kind))) continue;
        // Most undergrowth right at the rim of the grove.
        const mid = (EDGE_CORE[0] + EDGE_CORE[1]) / 2;
        const rim = 1 - Math.abs(core - mid) / (mid - EDGE_CORE[0]);
        if (hash01(ix, iz, 83) >= 0.45 * rim) continue;
        heights.normalAt(px, pz, slope);
        if (slope.y < STEEPEST_NORMAL_Y) continue;
        push(
          'bush',
          px,
          pz,
          hash01(ix, iz, 84) * Math.PI * 2,
          0.8 + hash01(ix, iz, 85) * 0.7,
          0.88 + hash01(ix, iz, 86) * 0.2,
        );
      }
    }
  }
  // Rank order (stable thinning: the same instances stay at any density or distance).
  const out: SectorInstances = new Map();
  for (const [kind, list] of lists) {
    const count = list.length / STRIDE;
    const order = Array.from({ length: count }, (_, i) => i);
    const rank = (i: number) =>
      hash01(
        Math.round((list[i * STRIDE] as number) * 8),
        Math.round((list[i * STRIDE + 2] as number) * 8),
        51,
      );
    order.sort((a, b) => rank(a) - rank(b));
    const sorted = new Float32Array(list.length);
    order.forEach((source, i) => {
      for (let k = 0; k < STRIDE; k++) sorted[i * STRIDE + k] = list[source * STRIDE + k] as number;
    });
    out.set(kind, sorted);
  }
  return out;
}

/**
 * With impostors one sector draws the same plants at every distance: which of them are seen, and as what, follows from the
 * distance of each plant (`plant-forms.ts`), so nothing changes for a whole sector at once. Only its stones and reeds stand on
 * the coarse ground of the far terrain from this distance on (m).
 */
export const IMPOSTOR_MID_M = 150;
const midBandM = (quality: ScatterQuality, impostors: boolean): number =>
  impostors ? Math.min(IMPOSTOR_MID_M, quality.propViewM) : Math.max(110, quality.propViewM * 0.4);

/** M6.3: without prop models (`low`) the sectors of the coast turn into simple crowns here (m). */
const COAST_LITE_MID_M = 48;

/** Distance band of a sector at `distance` m. Pure. */
export function sectorBand(
  distance: number,
  quality: ScatterQuality,
  impostors = false,
): SectorBand {
  const midM = midBandM(quality, impostors);
  if (distance <= midM) return 'mid';
  if (distance <= quality.propViewM) return 'far';
  if (distance <= Math.max(quality.fogFar, quality.propViewM + SECTOR_M)) return 'shell';
  return 'none';
}

/** Share of a sector's instances drawn at `distance` without impostors (stable thinning by rank). Pure. */
export function keepShare(distance: number, quality: ScatterQuality): number {
  const midM = midBandM(quality, false);
  if (distance <= midM * 0.6) return 1;
  if (distance <= midM) return 1 - 0.3 * ((distance - midM * 0.6) / (midM * 0.4));
  const t = Math.min(Math.max((distance - midM) / Math.max(quality.propViewM - midM, 1), 0), 1);
  return 0.65 - 0.3 * t;
}

/** Shortest distance from (x, z) to sector (sx, sz). */
export function sectorDistance(sx: number, sz: number, x: number, z: number): number {
  const x0 = sx * SECTOR_M;
  const z0 = sz * SECTOR_M;
  const dx = Math.max(x0 - x, 0, x - (x0 + SECTOR_M));
  const dz = Math.max(z0 - z, 0, z - (z0 + SECTOR_M));
  return Math.hypot(dx, dz);
}

/**
 * Crown shells of a sector: one squashed icosahedron per 8 m cell with trees (size from the tree
 * count and scale, colour of the dominant kind), merged. Null without trees. Pure.
 */
export function shellGeometry(
  instances: SectorInstances,
  groundAt: ((x: number, z: number) => number) | null = null,
): BufferGeometry | null {
  const cells = new Map<
    number,
    {
      x: number;
      y: number;
      z: number;
      n: number;
      s: number;
      minY: number;
      kinds: Map<ScatterKind, number>;
    }
  >();
  for (const [kind, list] of instances) {
    if (!TREE_KINDS.has(kind)) continue;
    for (let i = 0; i < list.length; i += STRIDE) {
      const x = list[i] as number;
      const z = list[i + 2] as number;
      const key = Math.floor(z / SHELL_CELL_M) * 4096 + Math.floor(x / SHELL_CELL_M);
      let cell = cells.get(key);
      if (!cell) {
        cell = { x: 0, y: 0, z: 0, n: 0, s: 0, minY: Infinity, kinds: new Map() };
        cells.set(key, cell);
      }
      cell.x += x;
      cell.y += list[i + 1] as number;
      cell.minY = Math.min(cell.minY, list[i + 1] as number);
      cell.z += z;
      cell.s += list[i + 4] as number;
      cell.n++;
      cell.kinds.set(kind, (cell.kinds.get(kind) ?? 0) + 1);
    }
  }
  if (cells.size === 0) return null;
  const parts: BufferGeometry[] = [];
  const color = new Color();
  for (const [key, cell] of cells) {
    let best: ScatterKind = 'tree_oak';
    let bestCount = 0;
    for (const [kind, count] of cell.kinds)
      if (count > bestCount) [best, bestCount] = [kind, count];
    // A dead tree has no crown: before the fire of the volcano its ball looked like a boulder in the lava.
    if (best === 'tree_dead' && bombShade(cell.x / cell.n, cell.z / cell.n) < 1) continue;
    const scale = cell.s / cell.n;
    const height = DEFAULT_PROP_SIZE[best].height * scale;
    const radius = Math.min(1.6 + Math.sqrt(cell.n) * 1.5, 5.5) * Math.min(scale, 1.6);
    const blob = new IcosahedronGeometry(1, 0);
    // Round 3: lobe noise on the unit sphere (by position, so shared corners stay closed).
    const unit = blob.getAttribute('position');
    const lobe: number[] = [];
    for (let i = 0; i < unit.count; i++) {
      const k =
        0.82 +
        0.36 *
          hash01(
            Math.round(unit.getX(i) * 97) + 7 * Math.round(unit.getZ(i) * 97),
            Math.round(unit.getY(i) * 97),
            key % 9973,
          );
      lobe.push(unit.getY(i));
      unit.setXYZ(i, unit.getX(i) * k, unit.getY(i) * k, unit.getZ(i) * k);
    }
    // Round 2: the shell reaches down to the ground (no floating balls on the horizon).
    blob.scale(radius, height * 0.52, radius);
    const cx = cell.x / cell.n;
    const cz = cell.z / cell.n;
    // Round 3: stand on the drawn far mesh (not the detailed surface), sunk by the slope.
    let base = cell.minY;
    if (groundAt) {
      const h = SHELL_CELL_M / 2;
      const slope = Math.hypot(
        (groundAt(cx + h, cz) - groundAt(cx - h, cz)) / (2 * h),
        (groundAt(cx, cz + h) - groundAt(cx, cz - h)) / (2 * h),
      );
      base =
        Math.min(base, groundAt(cx, cz)) - Math.max(0, slope * SHELL_CELL_M * SHELL_SLOPE_SINK);
    }
    blob.translate(cx, base + height * 0.48, cz);
    // Round 2: soft clump normals (no faceted gems on the horizon).
    softNormals(blob);
    const count = blob.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    crownColor(best, color).multiplyScalar(0.82 + hash01(key, 0, 61) * 0.2);
    const shaded = new Color();
    for (let i = 0; i < count; i++) {
      // Round 3: darker lower hemisphere (forest mass, not balls), lighter top.
      const y = lobe[i] ?? 0;
      const k = y < 0 ? 0.6 + 0.4 * (1 + y) : 1 + 0.12 * y;
      shaded
        .copy(color)
        .multiplyScalar(k)
        .toArray(colors, i * 3);
    }
    blob.setAttribute('color', new Float32BufferAttribute(colors, 3));
    blob.deleteAttribute('uv');
    parts.push(blob);
  }
  if (parts.length === 0) return null;
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) return null;
  merged.computeBoundingSphere();
  return merged;
}

/** A loaded GLB look of a kind: per variant the near parts, far parts and the fit matrix. */
interface NearVariant {
  readonly parts: TemplatePart[];
  readonly fit: Matrix4;
}
interface KindLook {
  readonly near: NearVariant[];
  readonly far: NearVariant[] | null;
}

interface SectorState {
  readonly sx: number;
  readonly sz: number;
  data: SectorInstances | null;
  shell: BufferGeometry | null | undefined;
  /** Far mesh stride the cached shell was built for (round 3). */
  shellStride: number;
  /** Band the meshes below draw. */
  built: BuiltBand;
  wanted: SectorBand;
  distance: number;
  readonly group: Group;
  /** Share of the instances the built mesh draws (rebuilt when it drifts). */
  keep: number;
}

export interface ScatterLayer {
  readonly group: Group;
  setQuality(quality: ScatterQuality): void;
  /** The collision grid arrived (fill of blocked slopes): sectors are recomputed lazily. */
  setCollision(grid: CollisionGrid | null): void;
  /**
   * Once per frame with the camera focus: at most one heavy job. True when it did one (M4.15: the
   * scene calls it again within the frame budget while the world is covered).
   */
  update(
    focusX: number,
    focusZ: number,
    cameraX?: number,
    cameraZ?: number,
    targetX?: number,
    targetZ?: number,
  ): boolean;
  /**
   * M6.3: once per frame, trees between the camera and the character (its feet), its target and its
   * attackers (`others`) dissolve.
   */
  lookThrough(camera: Vector3, focus: Vector3, others?: readonly SeePoint[], dtS?: number): void;
  /** M4.15: plant kinds whose GLB variants were requested and are still loading. */
  loadingKinds(): number;
  /** Sectors whose drawn band is not the wanted one yet (0 = complete). */
  pending(): number;
  /** Instances and draw calls of the scatter (debug). */
  stats(): { sectors: number; meshes: number; near: number };
  dispose(): void;
}

export interface ScatterLayerOptions {
  readonly uniforms: AtmosphereUniforms;
  readonly registry: AssetRegistry | null;
  readonly visuals: WorldVisuals | null;
  /** Map props; the hand-placed vegetation among them is drawn here (`VEGETATION_MODELS`). */
  readonly props?: readonly MapProp[];
}

const yaw = new Quaternion();
const up = new Vector3(0, 1, 0);
const position = new Vector3();
const scaleVector = new Vector3();
const scratch = new Matrix4();

const feet = new WeakMap<NearVariant, Vector3>();
/** Middle of the lowest points of a near look (plant space): a leaning tree does not stand in its box. */
function footOf(variant: NearVariant): Vector3 {
  const cached = feet.get(variant);
  if (cached) return cached;
  const points: Vector3[] = [];
  for (const part of variant.parts) {
    const drawn = new Matrix4().multiplyMatrices(variant.fit, part.matrix);
    const position = part.geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      points.push(new Vector3().fromBufferAttribute(position, i).applyMatrix4(drawn));
    }
  }
  const low = points.reduce((y, p) => Math.min(y, p.y), Infinity);
  const roots = points.filter((p) => p.y < low + FOOT_BAND_M);
  const foot = new Vector3();
  for (const p of roots) foot.addScaledVector(p, 1 / roots.length);
  feet.set(variant, foot.setY(Number.isFinite(low) ? low : 0));
  return foot;
}

function instanceMatrix(list: Float32Array, i: number, out: Matrix4): Matrix4 {
  const k = i * STRIDE;
  position.set(list[k] ?? 0, list[k + 1] ?? 0, list[k + 2] ?? 0);
  yaw.setFromAxisAngle(up, list[k + 3] as number);
  const s = list[k + 4] as number;
  return out.compose(position, yaw, scaleVector.set(s, s, s));
}

export function createScatterLayer(
  heights: TerrainHeights,
  options: ScatterLayerOptions,
): ScatterLayer {
  const group = new Group();
  group.name = 'scatter';
  const widthM = heights.ground.cols * heights.ground.cellSize;
  const depthM = heights.ground.rows * heights.ground.cellSize;
  const cols = Math.ceil(widthM / SECTOR_M);
  const rows = Math.ceil(depthM / SECTOR_M);
  const windSwitch: WindSwitch = createWindSwitch();
  /** Where the near models take the place of the far forms: around the character and (round 4) around the camera. */
  const circles = createNearCircles();
  const thin = { value: new Vector2(1, 1) };
  const mergedMaterial = mergedVegetationMaterial(options.uniforms, windSwitch, circles);
  let cameraX = 0;
  let cameraZ = 0;
  const shellMaterial = new MeshLambertMaterial({ vertexColors: true });
  shellMaterial.name = 'scatter:shell';
  shellMaterial.customProgramCacheKey = () => 'scatter-shell';
  shellMaterial.onBeforeCompile = (shader) => darkenPlainGreen(shader, options.uniforms);
  let collision: CollisionGrid | null = null;
  let quality: ScatterQuality = {
    propModels: false,
    propViewM: 160,
    treeLodDistanceM: 0,
    vegetationDensity: 1,
    vegetationWind: false,
    fogFar: 220,
  };
  let disposed = false;
  /** Height of the drawn far terrain mesh (round 3), minus its sink. */
  const farGroundAt = (x: number, z: number): number =>
    farTerrainHeightAt(heights, x, z, farStrideAt(x, z, farMeshStride(quality))) - FAR_MESH_SINK_M;
  const sectors: SectorState[] = [];
  for (let sz = 0; sz < rows; sz++) {
    for (let sx = 0; sx < cols; sx++) {
      const sectorGroup = new Group();
      sectorGroup.name = `scatter:${sx},${sz}`;
      group.add(sectorGroup);
      sectors.push({
        sx,
        sz,
        data: null,
        shell: undefined,
        shellStride: 0,
        built: 'none',
        wanted: 'none',
        distance: Infinity,
        group: sectorGroup,
        keep: 1,
      });
    }
  }
  // Neither on the water nor on the rock beside it, which stands out of the land.
  const isBare = fallCorridor(options.props ?? [], 12);
  const placed = placedBySector(options.props ?? []);
  const looks = new Map<ScatterKind, KindLook | null>();
  /** Round 4: impostor atlas of the far band (created with the first loaded far look). */
  let impostors: ImpostorAtlas | null = null;
  let impostorsTried = false;
  const impostorsOn = () => quality.propModels && impostors !== null;
  /** M6.3: sectors of the coast (`south-look.ts`). */
  const isSouth = (sector: SectorState) => sector.sz * SECTOR_M >= SOUTH_TREES_Z;
  const requested = new Set<ScatterKind>();
  let planX = Number.NaN;
  let planZ = Number.NaN;
  let planCX = Number.NaN;
  let planCamX = Number.NaN;
  let planCamZ = Number.NaN;
  let planCZ = Number.NaN;
  let focusX = 0;
  let focusZ = 0;
  /** Where the near set was built, for which circle around the character and for which camera. */
  const nearBuilt = { x: Number.NaN, z: Number.NaN, cameraX: Number.NaN, cameraZ: Number.NaN };
  /** Up to this place in the queue it holds everything (m). */
  let nearFull = 0;
  /** Round 3: centre of the near GLB circle (near the camera target). */
  let nearCX = 0;
  let nearCZ = 0;
  let nearDirty = true;
  const nearGroup = new Group();
  nearGroup.name = 'scatter:near';
  group.add(nearGroup);
  let nearMeshes: InstancedMesh[] = [];
  let nearCount = 0;
  /** The near trees of one batch: where they stand (xyz), and what its meshes know about each (`NEAR_SEE_COLOR`). */
  let nearTrees: Array<{ readonly feet: Float32Array; readonly looks: InstancedBufferAttribute }> =
    [];
  /** Bark geometries with a lid (`withLids`). */
  const lids: BufferGeometry[] = [];

  /** Materials of the near set, by the part of the model they draw. */
  const nearMaterials = new Map<TemplatePart, { material: Material; shadow: Material | null }>();
  /** `PlantForm.stem`: what this part of the plant is, and how thick its stump will be. */
  const stemOf = (kind: ScatterKind, variant: NearVariant, part: TemplatePart): number => {
    if (STILL.has(kind)) return -1;
    if (!isBark(part.material as Material)) return 0;
    const foot = footOf(variant);
    const drawn = new Matrix4().multiplyMatrices(variant.fit, part.matrix);
    const rim = sectionLoops(part.geometry, drawn, foot.y + STUMP_M).flat();
    const wide = rim.reduce((sum, p) => sum + Math.hypot(p.x - foot.x, p.z - foot.z), 0);
    return 1 + wide / Math.max(rim.length, 1) / STUMP_M;
  };

  const materialFor = (kind: ScatterKind, variant: NearVariant, part: TemplatePart) => {
    const known = nearMaterials.get(part);
    if (known) return known;
    const source = part.material as Material;
    const foot = footOf(variant);
    const back = scratch.multiplyMatrices(variant.fit, part.matrix).invert();
    const at = foot.clone().applyMatrix4(back);
    const cut = foot.clone().setY(foot.y + STUMP_M);
    cut.applyMatrix4(back).sub(at);
    const form: PlantForm = {
      circles,
      at: new Vector3().applyMatrix4(back),
      still: IMPOSTOR_KIND_ROWS[kind] !== undefined,
      stem: stemOf(kind, variant, part),
      greens: kind === 'bush',
    };
    const { see } = windSwitch;
    const stone = STILL.has(kind);
    const material = stone
      ? coastRock(source, see, form)
      : windMaterial(
          source,
          options.uniforms,
          windSwitch,
          WIND_SCALE[kind] ?? 1,
          at,
          cut,
          form,
          part.geometry,
        );
    const made = { material, shadow: null as Material | null };
    if (stone) made.shadow = treeShadowMaterial(material, form.at, cut, form);
    else if (TREE_KINDS.has(kind)) made.shadow = treeShadowMaterial(material, at, cut, form);
    nearMaterials.set(part, made);
    return made;
  };

  /** The bark of a tree gets its lid for the stump (own geometry: the registry keeps its own). */
  const withLids = (variant: NearVariant): NearVariant => {
    const y = footOf(variant).y + STUMP_M;
    const parts = variant.parts.map((part) => {
      if (Array.isArray(part.material) || !isBark(part.material)) return part;
      const drawn = new Matrix4().multiplyMatrices(variant.fit, part.matrix);
      const geometry = withStumpLid(part.geometry, drawn, y);
      if (geometry !== part.geometry) lids.push(geometry);
      return { ...part, geometry };
    });
    return { parts, fit: variant.fit };
  };

  /**
   * Nobody waits for a shader: leaves, stems and low plants have programs of their own, and behind the loading screen perhaps none of them stands
   * near. A hidden speck for each part has them made there; otherwise the first tree of the first wood would be missing for a moment.
   */
  const specks: InstancedMesh[] = [];
  const keepReady = (kind: ScatterKind, near: KindLook['near']) => {
    for (const variant of near) {
      for (const part of variant.parts) {
        const { material, shadow } = materialFor(kind, variant, part);
        const speck = new InstancedMesh(part.geometry, material, 1);
        speck.name = `scatter:speck:${kind}`;
        speck.setMatrixAt(0, scratch.makeScale(0, 0, 0));
        speck.instanceColor = new InstancedBufferAttribute(new Float32Array(3), 3);
        speck.receiveShadow = true;
        if (shadow) {
          speck.customDepthMaterial = shadow;
          speck.castShadow = true;
        }
        speck.visible = false;
        specks.push(drawOnceCovered(speck));
        group.add(speck);
      }
    }
  };

  const visualOf = (kind: ScatterKind): PropVisual | null =>
    options.visuals?.props[kind as MapProp['model']] ?? null;

  /** Loads the GLB variants of a kind once (null look when it has none or they fail). */
  const requestLook = (kind: ScatterKind) => {
    if (requested.has(kind) || !options.registry) return;
    requested.add(kind);
    const visual = visualOf(kind);
    const variants = visual?.variants ?? [];
    if (!visual || variants.length === 0) {
      looks.set(kind, null);
      return;
    }
    const registry = options.registry;
    const size = DEFAULT_PROP_SIZE[kind as MapProp['model']];
    const load = (ids: readonly string[]) =>
      Promise.all(
        ids.map((id) =>
          registry.model(id).then(
            (model) => templateParts(model.scene),
            () => null,
          ),
        ),
      );
    void Promise.all([
      load(variants),
      visual.far_variants ? load(visual.far_variants) : Promise.resolve(null),
    ]).then(([near, far]) => {
      if (disposed) return;
      const nearLooks: KindLook['near'] = [];
      const farLooks: NonNullable<KindLook['far']> = [];
      near.forEach((parts, i) => {
        if (!parts || parts.length === 0) return;
        const fit = fitMatrix(partsBounds(parts), visual.fit, size).matrix;
        nearLooks.push(TREE_KINDS.has(kind) ? withLids({ parts, fit }) : { parts, fit });
        const farParts = far?.[i];
        if (farParts && farParts.length > 0) farLooks.push({ parts: farParts, fit });
      });
      const look =
        nearLooks.length > 0
          ? { near: nearLooks, far: farLooks.length === nearLooks.length ? farLooks : null }
          : null;
      looks.set(kind, look);
      // Round 4: bake the NEAR variants of tree kinds into the impostor atlas (once), so the far
      // band shows exactly the painted near look.
      if (look && IMPOSTOR_KIND_ROWS[kind] !== undefined) {
        if (!impostorsTried) {
          impostorsTried = true;
          impostors = createImpostorAtlas(activeRenderer(), {
            uniforms: options.uniforms,
            circles,
            thin,
          });
          if (impostors) planX = Number.NaN;
        }
        impostors?.bake(kind, look.near);
      }
      if (look) keepReady(kind, look.near);
      // Rebuild what uses the procedural stand-in of this kind.
      for (const sector of sectors)
        if (sector.data?.has(kind)) sector.built = sector.built === 'none' ? 'none' : 'stale';
      nearDirty = true;
    });
  };

  /**
   * Round 3: true while a kind of the sector has GLB variants that have not resolved yet. Such a
   * sector keeps its previous band instead of entering `mid` with procedural stand-ins (the mid
   * band never mixes procedural crowns with GLB trees).
   */
  const looksPending = (data: SectorInstances): boolean => {
    if (!quality.propModels || !options.registry) return false;
    for (const kind of data.keys()) {
      if (looks.has(kind)) continue;
      if ((visualOf(kind)?.variants?.length ?? 0) > 0) return true;
    }
    return false;
  };

  /** M4.15: the GLB variants of a kind were requested and have not resolved yet. */
  const kindLoading = (kind: ScatterKind): boolean =>
    quality.propModels && requested.has(kind) && !looks.has(kind);

  const clearSector = (sector: SectorState) => {
    for (const child of [...sector.group.children]) {
      // Shell geometry is cached on the sector; merged band geometry belongs to the mesh.
      if (child instanceof Mesh) {
        const geometry = (child as Mesh).geometry;
        if (geometry !== sector.shell) geometry.dispose();
      }
      child.removeFromParent();
    }
    sector.built = 'none';
  };

  const buildSector = (sector: SectorState, band: SectorBand) => {
    clearSector(sector);
    sector.built = band;
    const data = sector.data;
    if (!data || band === 'none') return;
    if (band === 'shell') {
      const stride = farMeshStride(quality);
      if (sector.shell !== undefined && sector.shellStride !== stride) {
        sector.shell?.dispose();
        sector.shell = undefined;
      }
      if (sector.shell === undefined) {
        sector.shell = shellGeometry(data, farGroundAt);
        sector.shellStride = stride;
      }
      if (sector.shell) {
        const mesh = new Mesh(sector.shell, shellMaterial);
        mesh.name = 'scatter:shell';
        sector.group.add(mesh);
      }
      return;
    }
    // Mid and far: every plant of the sector in ONE merged mesh (one draw call); round 4: far
    // trees with a baked impostor in one impostor mesh (one more call).
    const useImpostors = impostorsOn();
    const keep = useImpostors ? 1 : keepShare(sector.distance, quality);
    sector.keep = keep;
    const entries: MergeEntry[] = [];
    const billboards: ImpostorInstance[] = [];
    for (const [kind, list] of data) {
      // M4.15: no stand-in for plants whose models are on their way (the sector is rebuilt then).
      if (kindLoading(kind)) continue;
      const total = list.length / STRIDE;
      // Round 3: the far band thins every kind by the preset density (medium 0.7), not only the
      // low plants (fill rate and the 800k triangle budget; far crowns overlap anyway).
      const density =
        !useImpostors && (THINNED.has(kind) || band === 'far') ? quality.vegetationDensity : 1;
      const look = quality.propModels ? looks.get(kind) : null;
      // One shape at every distance with impostors: there are few stones and reeds, and their simple shapes are small.
      const detailed = band === 'mid' || useImpostors;
      const variants = detailed && look?.far ? look.far : null;
      const baked = useImpostors ? impostors?.variantsOf(kind) : null;
      // M6.3: the trees of the coast are all drawn (2 triangles each); its undergrowth ends with the
      // prop view distance, where other sectors turn into crown shells.
      const low = LOW_PLANTS.has(kind);
      if (isSouth(sector) && (low || !baked) && sector.distance > quality.propViewM) continue;
      const allTrees = isSouth(sector) && !low;
      const count = Math.min(total, Math.ceil(total * keep * density));
      if (count === 0) continue;
      // M4.17: never a smooth far variant beside leafy trees, in the whole zone (M6.3 on the coast): what the near
      // set does not draw is an impostor of the same painted look, and it folds up under the near set.
      const glbIndices: number[] = [];
      if (baked && baked.length > 0) {
        for (let i = 0; i < count; i++) {
          const k = i * STRIDE;
          const x = list[k] ?? 0;
          const z = list[k + 2] ?? 0;
          const v = Math.min(
            Math.floor(hash01(Math.round(x * 8), Math.round(z * 8), 71) * baked.length),
            baked.length - 1,
          );
          const y = list[k + 1] ?? 0;
          billboards.push({
            x,
            y,
            z,
            yaw: list[k + 3] ?? 0,
            scale: list[k + 4] ?? 1,
            shade: shadeOf(list, i) * (kind === 'bush' ? BUSH_LIGHT : 1),
            drop: Math.max(0, y - farGroundAt(x, z)),
            rank: allTrees ? 0 : (i + 0.5) / total,
            variant: baked[v] as ImpostorInstance['variant'],
          });
        }
        continue;
      } else {
        for (let i = 0; i < count; i++) glbIndices.push(i);
      }
      // Anchor w: sway scale, + NO_NEAR_FLAG when no near look draws the kind (never hidden).
      const wind =
        (STILL.has(kind) ? 0 : (WIND_SCALE[kind] ?? 1)) +
        (look ? 0 : NO_NEAR_FLAG) +
        (LOW_PLANTS.has(kind) ? LOW_PLANT_FLAG : 0);
      for (const i of glbIndices) {
        const k = i * STRIDE;
        // Round 3: far-band plants stand on the coarse far mesh where it is lower (convex ridges).
        const y =
          band === 'far'
            ? Math.min(list[k + 1] ?? 0, farGroundAt(list[k] ?? 0, list[k + 2] ?? 0))
            : (list[k + 1] ?? 0);
        const anchor = [list[k] ?? 0, y, list[k + 2] ?? 0] as const;
        const shade = shadeOf(list, i);
        if (variants) {
          const v = Math.min(
            Math.floor(
              hash01(Math.round(anchor[0] * 8), Math.round(anchor[2] * 8), 71) * variants.length,
            ),
            variants.length - 1,
          );
          const variant = variants[v] as KindLook['near'][number];
          for (const part of variant.parts) {
            const material = Array.isArray(part.material) ? part.material[0] : part.material;
            entries.push({
              geometry: part.geometry,
              matrix: instanceMatrix(list, i, new Matrix4())
                .multiply(variant.fit)
                .multiply(part.matrix),
              shade,
              color: (material as { color?: Color } | undefined)?.color ?? null,
              anchor,
              wind,
            });
          }
        } else {
          const matrix = instanceMatrix(list, i, new Matrix4());
          matrix.elements[13] = y;
          entries.push({
            geometry: detailed ? vegetationDetail(kind) : vegetationBlob(kind),
            matrix,
            shade,
            color: null,
            anchor,
            wind,
          });
        }
      }
    }
    const geometry = mergeSector(entries);
    if (geometry) {
      const mesh = new Mesh(geometry, mergedMaterial);
      mesh.name = `scatter:${band}`;
      mesh.receiveShadow = true;
      sector.group.add(mesh);
    }
    const billboardGeometry = impostors ? impostorGeometry(billboards) : null;
    if (billboardGeometry && impostors) {
      const mesh = new Mesh(billboardGeometry, impostors.material);
      mesh.name = 'scatter:impostors';
      mesh.receiveShadow = true;
      sector.group.add(mesh);
    }
  };

  /** True while a sector may give plants to the near set (either of its two circles). */
  const inNearReach = (sector: SectorState, radius: number): boolean =>
    sectorDistance(sector.sx, sector.sz, nearCX, nearCZ) <= radius + NEAR_MOVE_M ||
    sectorDistance(sector.sx, sector.sz, cameraX, cameraZ) <= radius + CAMERA_MOVE_M;
  const nearRadius = () => (quality.propModels ? quality.treeLodDistanceM : 0);
  /** `nearUsed` of this frame (NaN before the first time). */
  const nearRoomUsed = () =>
    nearUsed(
      Math.hypot(nearCX - nearBuilt.x, nearCZ - nearBuilt.z),
      Math.hypot(cameraX - nearBuilt.cameraX, cameraZ - nearBuilt.cameraZ),
    );

  /** Near GLB set: every plant whose near form may be drawn before the next rebuild (kinds with a loaded near look). */
  const rebuildNear = () => {
    for (const mesh of nearMeshes) {
      mesh.dispose();
      mesh.removeFromParent();
    }
    nearMeshes = [];
    nearTrees = [];
    nearCount = 0;
    const radius = nearRadius();
    Object.assign(nearBuilt, { x: nearCX, z: nearCZ, cameraX, cameraZ });
    nearFull = radius + NEAR_MOVE_M;
    if (radius <= 0) return;
    // Nearest first; at most NEAR_MAX get the GLB look (the circle shrinks to the last one taken).
    const candidates: Array<{ place: number; kind: ScatterKind; list: Float32Array; i: number }> =
      [];
    for (const sector of sectors) {
      if (!sector.data || !inNearReach(sector, radius) || sector.built !== 'mid') continue;
      for (const [kind, list] of sector.data) {
        if (!looks.get(kind)) continue;
        const low = LOW_PLANTS.has(kind);
        for (let i = 0; i < list.length / STRIDE; i++) {
          const x = list[i * STRIDE] ?? 0;
          const z = list[i * STRIDE + 2] ?? 0;
          const body = Math.hypot(x - nearCX, z - nearCZ);
          // Round 4: trees right in front of the camera (overview and over-the-shoulder shots far from
          // the character) get the GLB look too.
          const camera = Math.hypot(x - cameraX, z - cameraZ);
          const place = nearQueue(body, camera, radius, low);
          if (place !== null) candidates.push({ place, kind, list, i });
        }
      }
    }
    candidates.sort((a, b) => a.place - b.place);
    // Round 2: fewer full GLB plants below the high preset's radius (triangle budget).
    const nearMax = radius >= NEAR_FULL_RADIUS_M ? NEAR_MAX : NEAR_MAX_REDUCED;
    if (candidates.length > nearMax) {
      nearFull = (candidates[nearMax] as (typeof candidates)[number]).place;
      candidates.length = nearMax;
    }
    const batches = new Map<
      string,
      {
        kind: ScatterKind;
        variant: NearVariant;
        shadowed: boolean;
        matrices: Matrix4[];
        shades: number[];
        feet: number[];
      }
    >();
    for (const { kind, list, i } of candidates) {
      const look = looks.get(kind) as KindLook;
      const k = i * STRIDE;
      const v = Math.min(
        Math.floor(
          hash01(Math.round((list[k] ?? 0) * 8), Math.round((list[k + 2] ?? 0) * 8), 71) *
            look.near.length,
        ),
        look.near.length - 1,
      );
      const shadowed = throwsShadow(list, i);
      const key = `${kind}:${v}${shadowed ? '' : ':ledge'}`;
      let batch = batches.get(key);
      if (!batch) {
        batch = {
          kind,
          variant: look.near[v] as NearVariant,
          shadowed,
          matrices: [],
          shades: [],
          feet: [],
        };
        batches.set(key, batch);
      }
      const plant = instanceMatrix(list, i, new Matrix4());
      batch.feet.push(...position.copy(footOf(batch.variant)).applyMatrix4(plant).toArray());
      batch.matrices.push(plant.multiply(batch.variant.fit));
      batch.shades.push(shadeOf(list, i));
    }
    for (const [key, batch] of batches) {
      // One buffer for all parts of the tree.
      const looks = new InstancedBufferAttribute(
        new Float32Array(batch.shades.flatMap((shade) => [shade, shade, shade])),
        3,
      );
      if (TREE_KINDS.has(batch.kind)) {
        looks.setUsage(DynamicDrawUsage);
        nearTrees.push({ feet: new Float32Array(batch.feet), looks });
      }
      for (const part of batch.variant.parts) {
        const { material, shadow } = materialFor(batch.kind, batch.variant, part);
        const mesh = new InstancedMesh(part.geometry, material, batch.matrices.length);
        if (shadow) mesh.customDepthMaterial = shadow;
        mesh.name = `scatter:near:${key}`;
        batch.matrices.forEach((matrix, n) => {
          mesh.setMatrixAt(n, scratch.multiplyMatrices(matrix, part.matrix));
        });
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor = looks;
        // Before the ground, whose points are dear: what a crown or a stem covers of it is not counted at all.
        mesh.renderOrder = NEAR_ORDER;
        // Stones too: without a shadow they lay on the grass like cut-outs.
        mesh.castShadow = batch.shadowed && (TREE_KINDS.has(batch.kind) || STILL.has(batch.kind));
        mesh.receiveShadow = true;
        mesh.computeBoundingSphere();
        nearGroup.add(mesh);
        nearMeshes.push(mesh);
      }
      nearCount += batch.matrices.length;
    }
  };

  const gone = { crown: 0, shadow: 0 };
  /** Once per frame, after the near set and the points to keep visible are what they are: how far each near tree gives way. */
  const giveWay = () => {
    const { see } = windSwitch;
    for (const { feet: at, looks: known } of nearTrees) {
      const values = known.array as Float32Array;
      let changed = false;
      for (let k = 0; k < at.length; k += 3) {
        const [x, y, z] = [at[k] as number, at[k + 1] as number, at[k + 2] as number];
        treeGone(see.eye.value, see.value, see.motion.value, x, y, z, gone);
        const crown = Math.fround(gone.crown);
        const size = Math.fround(shadowSize(gone, see.motion.value));
        if (values[k + 1] === crown && values[k + 2] === size) continue;
        values[k + 1] = crown;
        values[k + 2] = size;
        changed = true;
      }
      if (changed) known.needsUpdate = true;
    }
  };

  const plan = () => {
    for (const sector of sectors) {
      // Round 3: sectors overlapping the near circle (around the character) count as close too.
      const toFocus = sectorDistance(sector.sx, sector.sz, focusX, focusZ);
      const toNear = sectorDistance(sector.sx, sector.sz, nearCX, nearCZ);
      // Round 4: bands are measured from the camera too (min of focus and camera distance), so in
      // overview and over-the-shoulder shots the trees nearest the CAMERA get the GLB look.
      const toCamera = sectorDistance(sector.sx, sector.sz, cameraX, cameraZ);
      const base = Math.min(toFocus, toCamera);
      sector.distance = toNear <= nearRadius() ? Math.min(base, toNear) : base;
      sector.wanted = sectorBand(sector.distance, quality, impostorsOn());
      // M6.3: no crown shells on the coast: the impostors go on to the end of the fog.
      if (sector.wanted === 'shell' && quality.propModels && isSouth(sector)) sector.wanted = 'far';
      // M6.3: the dense woods of the rim and the capes: `low` keeps the detailed shapes only near.
      if (
        sector.wanted === 'mid' &&
        !quality.propModels &&
        isSouth(sector) &&
        sector.distance > COAST_LITE_MID_M
      )
        sector.wanted = 'far';
      // Thinning follows the distance: rebuild a sector once its share drifted noticeably.
      const banded = sector.built === 'mid' || sector.built === 'far';
      if (
        banded &&
        !impostorsOn() &&
        sector.built === sector.wanted &&
        Math.abs(keepShare(sector.distance, quality) - sector.keep) > 0.12
      ) {
        sector.built = 'stale';
      }
    }
  };

  let pendingCount = 0;

  return {
    group,
    setQuality(next) {
      const rebuild =
        next.propModels !== quality.propModels ||
        next.vegetationDensity !== quality.vegetationDensity;
      quality = { ...next };
      thin.value.set(quality.vegetationDensity, quality.propViewM);
      windSwitch.on.value = quality.vegetationWind ? 1 : 0;
      planX = Number.NaN;
      if (rebuild)
        for (const sector of sectors) if (sector.built !== 'none') sector.built = 'stale';
      nearDirty = true;
    },
    setCollision(grid) {
      if (grid === collision) return;
      collision = grid;
      for (const sector of sectors) {
        sector.data = null;
        sector.shell?.dispose();
        sector.shell = undefined;
        if (sector.built !== 'none') sector.built = 'stale';
      }
    },
    update(x, z, camX = x, camZ = z, targetX = x, targetZ = z) {
      if (disposed) return false;
      const movedCamera = Math.hypot(camX - cameraX, camZ - cameraZ);
      cameraX = camX;
      cameraZ = camZ;
      focusX = x;
      focusZ = z;
      // Round 3: the near circle around the target, pulled a little towards the camera.
      const camD = Math.hypot(camX - targetX, camZ - targetZ);
      const radius = nearRadius();
      const pull = camD > 1e-3 ? Math.min(NEAR_PULL, (radius * NEAR_PULL_RADIUS) / camD) : 0;
      const cx = targetX + (camX - targetX) * pull;
      const cz = targetZ + (camZ - targetZ) * pull;
      const moved = Math.max(movedCamera, Math.hypot(cx - nearCX, cz - nearCZ));
      nearCX = cx;
      nearCZ = cz;
      if (
        !(Math.hypot(x - planX, z - planZ) < PLAN_MOVE_M) ||
        !(Math.hypot(nearCX - planCX, nearCZ - planCZ) < PLAN_MOVE_M) ||
        !(Math.hypot(camX - planCamX, camZ - planCamZ) < PLAN_MOVE_M)
      ) {
        planCamX = camX;
        planCamZ = camZ;
        planX = x;
        planZ = z;
        planCX = nearCX;
        planCZ = nearCZ;
        plan();
      }
      // One heavy job per frame: compute the nearest missing sector, else rebuild the nearest
      // sector whose band changed; drop the meshes of sectors that left every band at once.
      let job: SectorState | null = null;
      pendingCount = 0;
      for (const sector of sectors) {
        if (sector.wanted === 'none') {
          if (sector.built !== 'none') clearSector(sector);
          continue;
        }
        if (sector.built === sector.wanted && sector.data) continue;
        pendingCount++;
        if (
          sector.data &&
          (sector.wanted === 'mid' || (sector.wanted === 'far' && isSouth(sector))) &&
          looksPending(sector.data)
        ) {
          for (const kind of sector.data.keys()) requestLook(kind);
          continue;
        }
        // M4.15: what the sector draws now stays until the awaited models are in.
        if (sector.built === 'stale' && sector.data && [...sector.data.keys()].some(kindLoading)) {
          continue;
        }
        if (!job || sector.distance < job.distance) job = sector;
      }
      if (job) {
        if (!job.data) {
          job.data = sectorInstances(
            { heights, collision, isBare },
            job.sx,
            job.sz,
            placed.get(job.sz * 4096 + job.sx),
          );
          if (job.distance <= REGION_LOAD_M && quality.propModels)
            for (const kind of job.data.keys()) requestLook(kind);
        } else {
          buildSector(job, job.wanted);
          pendingCount--;
          // The near set takes only built sectors: one that comes after the models (entering the
          // world, a journey) has to fill it, or its trees stay hidden until the character walks.
          if (radius > 0 && inNearReach(job, radius)) nearDirty = true;
        }
      }
      if (quality.propModels) {
        for (const sector of sectors) {
          if (sector.data && (sector.distance <= REGION_LOAD_M || isSouth(sector)))
            for (const kind of sector.data.keys()) requestLook(kind);
        }
      }
      if (nearDirty || !(nearRoomUsed() < NEAR_MOVE_M)) {
        nearDirty = false;
        rebuildNear();
      }
      circles.at.value.set(nearCX, nearCZ, cameraX, cameraZ);
      circles.reach.value = nextReach(circles.reach.value, radius, nearFull, nearRoomUsed(), moved);
      return job !== null;
    },
    lookThrough(camera, focus, others, dtS) {
      lookThrough(windSwitch.see, camera, focus, others, dtS);
      giveWay();
    },
    loadingKinds: () => [...requested].filter(kindLoading).length,
    pending: () => pendingCount,
    stats() {
      let meshes = nearMeshes.length;
      let built = 0;
      for (const sector of sectors) {
        meshes += sector.group.children.length;
        if (sector.built !== 'none') built++;
      }
      return { sectors: built, meshes, near: nearCount };
    },
    dispose() {
      disposed = true;
      for (const sector of sectors) {
        clearSector(sector);
        sector.shell?.dispose();
      }
      for (const mesh of [...nearMeshes, ...specks]) mesh.dispose();
      for (const { material, shadow } of nearMaterials.values()) {
        material.dispose();
        shadow?.dispose();
      }
      for (const geometry of lids) geometry.dispose();
      mergedMaterial.dispose();
      shellMaterial.dispose();
      impostors?.dispose();
      group.removeFromParent();
    },
  };
}
