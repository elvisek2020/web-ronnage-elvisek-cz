/**
 * Map props with the M4.3 look (docs/milestones/M4.3.md §7.8, §8.3): the procedural props of
 * `props.ts` are always built (cheap) and shown on presets without `propModels` and for every model
 * whose assets failed; with `propModels` the GLB look of each model is built once its assets are
 * loaded. M4.15: while they load nothing is drawn in their place, and a look that arrives in sight
 * of the player fades in (`look-fade.ts`). Only props already on screen when a preset turns
 * `propModels` on stay until their GLB look is ready.
 *
 * | model                 | GLB look                                                            |
 * | --------------------- | ------------------------------------------------------------------- |
 * | trees, bushes, rocks  | instanced variant by hash, `fit` to the prop size (± jitter)          |
 * | house                 | textured procedural box (`textures`) + door/window/chimney (`decor`) |
 * | bridge                | textured procedural deck and stone abutments                         |
 * | wall, fence           | `variants[0]` repeated every segment, stretched, `tint`              |
 * | gate                  | open archway of `variants[0]` pieces (towers + lintel), `tint`       |
 * | ruin_tower            | `variants[0]` fitted                                                 |
 * | stall                 | variant by hash, fitted, barrels/crates beside it (`decor`)          |
 * | well, signpost        | procedural (signposts are drawn by `signposts.ts`)                   |
 *
 * `vegetationDensity` thins bushes only (deterministic); rocks and trees block movement.
 *
 * M4.3.1 (docs/milestones/M4.3.1.md §5):
 * - `wall`/`gate` with `textures` → textured procedural masonry (`masonry.ts`): walls merged per
 *   material (2 draw calls), the gate with towers, pyramid roofs, lintel, battlements, a raised
 *   portcullis (`decor[0]`, procedural bars while it is missing) and banners (`decor[1]`);
 * - `well` → `variants` fitted (+ a bucket, `decor[0]`); while the model is missing, a masonry well
 *   (ring, posts, pyramid roof) from the wall/house textures; house lantern (`decor[3]`), stall
 *   produce (`decor[2..3]`);
 * - a missing masonry `wall` texture falls back to stone courses cut from the brick band of the
 *   `cap` trim sheet (`TRIM_BRICK_COURSES`), then to the flat stone colour;
 * - roof fade (`roofFade`): every house roof is its own mesh and material, faded in `updateView`
 *   when it hides the focus (`roof-fade.ts`);
 * - tree LOD (`treeLodDistanceM`): each tree chunk batch gets a far twin from `far_variants`
 *   (same matrices, loaded after the near look); `updateView` shows one of the two per chunk.
 */
import type {
  MapProp,
  PropModel,
  PropVisual,
  WorldVisuals,
  ZoneScene,
} from '@ronnage/content-schema';
import { CASTLE_LAND, inCastleRect } from '@ronnage/shared';
import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Euler,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Quaternion,
  RepeatWrapping,
  Vector3,
  type Box3,
  type BufferGeometry,
  type Object3D,
  type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { AssetRegistry, LoadedModel } from '../assets/asset-registry';
import { renderCatalog } from '../assets/catalog';
import { registerNightLight } from '../atmosphere';
import { LANTERN_GLOW, WINDOW_GLASS_MASK, WINDOW_GLOW, nightGlowMaterial } from './night-glow';
import { lightPoolMesh, type LightPool } from './light-pools';
import { textureAnisotropy } from '../renderer';
import {
  INSTANCED_MODELS,
  PROP_SINK_M,
  THINNED_MODELS,
  buildProps,
  instancedPlacement,
  keptCount,
  propBaseY,
  propSize,
  thinningOrder,
  type HeightAt,
  type InstancedModel,
  type Props,
} from '../props';
import {
  BRIDGE_TEXTURE_KEYS,
  HOUSE_TEXTURE_KEYS,
  SLOT_COLORS,
  TEXTURE_REPEAT_M,
  bridgePartsLocal,
  housePartsLocal,
  mergeTexturedProps,
} from './house-model';
import { buildInstances, partsBounds, templateParts, type TemplatePart } from './model-instances';
import {
  MASONRY_COLORS,
  TRIM_BRICK_COURSES,
  buildMasonry,
  foundationDepth,
  gateBanners,
  gateLayout,
  gateShape,
  portcullisBars,
  wallShape,
  wellShape,
  type MasonryItem,
  type MasonryKey,
  type MasonryOptions,
} from './masonry';
import { isShape, shapeParts } from '../npc-kit-shapes';
import { worldCovered } from '../world-cover';
import {
  HOUSE_DECOR_SLOTS,
  HOUSE_FREE_DECOR,
  STALL_DECOR_SLOTS,
  alignLongAxis,
  alignedFitMatrix,
  boxSize,
  fitMatrix,
  gatePieces,
  houseDecor,
  propShade,
  stallDecor,
  treeLodFar,
  variantIndex,
  wallSegments,
  wellDecor,
  wellDressing,
  WELL_DRESSING_SLOTS,
  LAMP_HEIGHT_M,
} from './prop-placement';
import { LookFade } from './look-fade';
import { ROOF_FADE_OPACITY, roofBoxOf, roofsToFade, stepOpacity, type RoofBox } from './roof-fade';

/** Shipped assets for the GLB look (null = procedural only). */
export interface PropLayerAssets {
  readonly registry: AssetRegistry;
  readonly visuals: WorldVisuals;
}

/** The subset of `RenderQuality` the props follow. */
export interface PropLayerQuality {
  readonly propModels: boolean;
  readonly vegetationDensity: number;
  /** M4.3.1 (§5.2): trees beyond this camera distance draw `far_variants` (0/absent = never). */
  readonly treeLodDistanceM?: number;
  /** M4.3.1 (§5.4): fade house roofs that hide the focus (own character). */
  readonly roofFade?: boolean;
  /**
   * M6.3: how far landmarks are drawn (m). A model whose nearest prop is farther than
   * `PROP_VIEW_SHARE` of it is not drawn at all (0/absent = always drawn).
   */
  readonly landmarkViewM?: number;
}

/**
 * M6.3: share of `landmarkViewM` up to which a prop model is drawn. The zone is 1.5 km long, the
 * looks are merged over the whole map, so without this Lipovec's houses were drawn from Kotvín.
 */
export const PROP_VIEW_SHARE = 0.75;

export interface PropLayer {
  readonly group: Group;
  setQuality(quality: PropLayerQuality): void;
  /**
   * M4.3.1 (§5.2, §5.4): called every frame by the world scene with the camera position and the
   * point the camera follows (own character): tree LOD per chunk, roof fade. Must be cheap
   * (no allocation per frame; skip work while neither moved noticeably).
   */
  updateView(camera: Vector3, focus: Vector3): void;
  /** M4.15: models still loading with a prop within `radius` m of the point (0 = all there). */
  loadingNear(x: number, z: number, radius: number): number;
  /** Resolves once every GLB look has been built or given up (tests, debug). */
  settled(): Promise<void>;
  dispose(): void;
}

/** Models that cast sun shadows in the GLB look (§7.6: trees and buildings). */
const SHADOW_CASTERS: ReadonlySet<PropModel> = new Set([
  'tree_oak',
  'tree_pine',
  'house',
  'wall',
  'gate',
  'stall',
  'ruin_tower',
]);
/** Brightness jitter of instanced vegetation and rocks. */
const NATURE_SHADE = 0.08;
/** Brightness jitter of repeated wall segments. */
const WALL_SHADE = 0.05;
/** Edge of the square chunks instanced vegetation and rocks are split into (m). */
export const PROP_CHUNK_M = 32;

/** Chunk of a world position (`PROP_CHUNK_M` squares). */
export function chunkKey(x: number, z: number): string {
  return `${Math.floor(x / PROP_CHUNK_M)},${Math.floor(z / PROP_CHUNK_M)}`;
}

/** Wall decor sinks this far into the wall so no gap shows (m). */
const DECOR_EMBED_M = 0.03;
/** Depth the portcullis model is stretched to (m). */
const PORTCULLIS_MODEL_DEPTH_M = 0.16;

/** One instanced batch of trees (variant × chunk) with its far twin (M4.3.1 §5.5). */
interface LodBatch {
  /** Near variant id actually drawn (a fallback when the hashed one failed). */
  readonly nearId: string;
  readonly near: readonly InstancedMesh[];
  readonly matrices: readonly Matrix4[];
  readonly colors: readonly Color[];
  /** Far meshes once built (null = none: the near batch stays at every distance). */
  far: InstancedMesh[] | null;
}

/** A 32 m chunk of trees: its centre and which set it draws. */
interface LodChunk {
  readonly x: number;
  readonly z: number;
  far: boolean;
  readonly batches: LodBatch[];
}

/** Far-variant state of an instanced tree look. */
interface TreeLod {
  readonly visual: PropVisual;
  readonly chunks: LodChunk[];
  /** The far variants were requested (loaded once per look). */
  requested: boolean;
}

/** One house roof that can fade (own mesh and material clone, M4.3.1 §5.4). */
interface HouseRoof {
  readonly mesh: Mesh;
  readonly material: MeshLambertMaterial;
  opacity: number;
}

/** A built GLB look of one model. */
interface Look {
  readonly group: Group;
  /** Instanced meshes thinned by density with their prop order. */
  readonly thinned: ReadonlyArray<{ mesh: InstancedMesh; sorted: number[] }>;
  /** Materials, geometries and textures this look owns (template ones are the registry's). */
  readonly owned: Array<{ dispose(): void }>;
  /** Trees with `far_variants`. */
  readonly lod?: TreeLod;
  /** Houses: fading roofs and their volumes (same order). */
  readonly roofs?: { readonly boxes: readonly RoofBox[]; readonly list: readonly HouseRoof[] };
}

/**
 * A layer-owned clone of a shared registry texture with anisotropic filtering (M4.3.1 §4.4:
 * crisp masonry and roofs at grazing angles). The clone shares the image; dispose it with the look.
 */
function ownedTexture(texture: Texture, owned: Array<{ dispose(): void }>): Texture {
  const level = textureAnisotropy();
  if (level <= 1) return texture;
  const clone = texture.clone();
  clone.anisotropy = level;
  clone.needsUpdate = true;
  owned.push(clone);
  return clone;
}

const yawQuaternion = (yaw: number) => new Quaternion().setFromEuler(new Euler(0, yaw, 0));

/** World matrix of a sized prop standing on the ground (no scale). */
function propWorld(prop: MapProp, heightAt: HeightAt): Matrix4 {
  // M6.2: bridges rest on their banks (`propBaseY`, 0 in the flat valley as before).
  const y = propBaseY(prop, heightAt);
  return new Matrix4().compose(
    new Vector3(prop.x, y, prop.z),
    yawQuaternion(prop.rot),
    new Vector3(1, 1, 1),
  );
}

/** Loads models, keeping the ones that succeed (failures are cached and logged by the registry). */
async function loadModels(
  registry: AssetRegistry,
  ids: readonly string[],
): Promise<Map<string, LoadedModel>> {
  const unique = [...new Set(ids)];
  const results = await Promise.allSettled(unique.map((id) => registry.model(id)));
  const loaded = new Map<string, LoadedModel>();
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') loaded.set(unique[i] as string, result.value);
  });
  return loaded;
}

async function loadTextures(
  registry: AssetRegistry,
  ids: Readonly<Record<string, string>>,
): Promise<Map<string, Texture>> {
  const keys = Object.keys(ids);
  const results = await Promise.allSettled(keys.map((key) => registry.texture(ids[key] as string)));
  const loaded = new Map<string, Texture>();
  results.forEach((result, i) => {
    if (result.status !== 'fulfilled') return;
    const texture = result.value;
    // Metre-based UVs need repeat wrapping (the registry sets it; make sure).
    if (texture.wrapS !== RepeatWrapping || texture.wrapT !== RepeatWrapping) {
      texture.wrapS = RepeatWrapping;
      texture.wrapT = RepeatWrapping;
      texture.needsUpdate = true;
    }
    loaded.set(keys[i] as string, texture);
  });
  return loaded;
}

/** Template parts + bounds of a loaded model (null when it has no meshes). */
function templateOf(
  model: LoadedModel,
): { parts: TemplatePart[]; bounds: ReturnType<typeof partsBounds> } | null {
  const parts = templateParts(model.scene);
  const bounds = partsBounds(parts);
  if (parts.length === 0 || bounds.isEmpty()) return null;
  return { parts, bounds };
}

/** Placements grouped by asset id, then instanced in one go. */
class InstanceBatch {
  private readonly byAsset = new Map<string, { matrices: Matrix4[]; colors: Color[] }>();

  add(assetId: string, matrix: Matrix4, color: Color): void {
    const entry = this.byAsset.get(assetId) ?? { matrices: [], colors: [] };
    entry.matrices.push(matrix);
    entry.colors.push(color);
    this.byAsset.set(assetId, entry);
  }

  build(
    name: string,
    templates: ReadonlyMap<string, { parts: TemplatePart[] }>,
    castShadow: boolean,
  ): InstancedMesh[] {
    const meshes: InstancedMesh[] = [];
    for (const [assetId, entry] of this.byAsset) {
      const template = templates.get(assetId);
      if (!template) continue;
      meshes.push(
        ...buildInstances(`${name}:${assetId}`, template.parts, entry.matrices, {
          colors: entry.colors,
          castShadow,
        }),
      );
    }
    return meshes;
  }
}

function templatesOf(
  loaded: ReadonlyMap<string, LoadedModel>,
): Map<string, { parts: TemplatePart[]; bounds: ReturnType<typeof partsBounds> }> {
  const templates = new Map<
    string,
    { parts: TemplatePart[]; bounds: ReturnType<typeof partsBounds> }
  >();
  for (const [id, model] of loaded) {
    const template = templateOf(model);
    if (template) templates.set(id, template);
  }
  return templates;
}

const grey = (value: number) => new Color(value, value, value);

/** `group.add(...objects)` without three's error for an empty list. */
function addAll(group: Group, objects: readonly Object3D[]): void {
  if (objects.length > 0) group.add(...objects);
}

// --- looks ----------------------------------------------------------------------------------------

async function instancedLook(
  model: InstancedModel,
  indices: readonly number[],
  props: readonly MapProp[],
  heightAt: HeightAt,
  visual: PropVisual,
  registry: AssetRegistry,
): Promise<Look | null> {
  const variants = visual.variants ?? [];
  const templates = templatesOf(await loadModels(registry, variants));
  const available = variants.filter((id) => templates.has(id));
  if (available.length === 0) return null;

  const thinnedModel = THINNED_MODELS.has(model);
  const ordered = thinnedModel ? thinningOrder(indices) : [...indices];
  // One instanced mesh per (variant, chunk, part): chunks let frustum culling (camera and sun
  // shadow) skip the vegetation out of view instead of drawing the whole forest every frame.
  const batches = new Map<string, { id: string; list: number[] }>();
  for (const index of ordered) {
    const wanted = variants[variantIndex(index, variants.length)] as string;
    const id = templates.has(wanted)
      ? wanted
      : (available[variantIndex(index, available.length)] as string);
    const prop = props[index] as MapProp;
    const key = `${id}@${chunkKey(prop.x, prop.z)}`;
    const batch = batches.get(key) ?? { id, list: [] };
    batch.list.push(index);
    batches.set(key, batch);
  }

  const group = new Group();
  group.name = `props:glb:${model}`;
  const thinned: Look['thinned'][number][] = [];
  const farVariants = visual.far_variants;
  const lodChunks =
    farVariants && farVariants.length === variants.length ? new Map<string, LodChunk>() : null;
  for (const [key, { id, list }] of batches) {
    const template = templates.get(id);
    if (!template) continue;
    const matrices = list.map((index) => {
      const prop = props[index] as MapProp;
      const placement = instancedPlacement(prop, index, heightAt);
      const size = propSize(prop);
      const target = {
        width: size.width * placement.jitter,
        height: size.height * placement.jitter,
        depth: size.depth * placement.jitter,
      };
      const fit = fitMatrix(template.bounds, visual.fit, target).matrix;
      return new Matrix4()
        .compose(placement.position, yawQuaternion(placement.yaw), new Vector3(1, 1, 1))
        .multiply(fit);
    });
    const colors = list.map((index) => grey(propShade(index, NATURE_SHADE)));
    const meshes = buildInstances(`props:glb:${model}:${id}`, template.parts, matrices, {
      colors,
      castShadow: SHADOW_CASTERS.has(model),
    });
    addAll(group, meshes);
    if (thinnedModel) for (const mesh of meshes) thinned.push({ mesh, sorted: list });
    if (lodChunks) {
      const chunkId = key.slice(key.indexOf('@') + 1);
      let chunk = lodChunks.get(chunkId);
      if (!chunk) {
        const [cx, cz] = chunkId.split(',').map(Number) as [number, number];
        chunk = {
          x: (cx + 0.5) * PROP_CHUNK_M,
          z: (cz + 0.5) * PROP_CHUNK_M,
          far: false,
          batches: [],
        };
        lodChunks.set(chunkId, chunk);
      }
      chunk.batches.push({ nearId: id, near: meshes, matrices, colors, far: null });
    }
  }
  const lod = lodChunks ? { visual, chunks: [...lodChunks.values()], requested: false } : undefined;
  return { group, thinned, owned: [], ...(lod ? { lod } : {}) };
}

/**
 * Builds the far twins of every batch of a tree look from `far_variants` (same matrices and
 * colours; a variant whose far model fails keeps its near batch). Hidden until `updateView`.
 */
async function attachFarTrees(
  look: Look,
  model: PropModel,
  registry: AssetRegistry,
): Promise<boolean> {
  const lod = look.lod;
  const variants = lod?.visual.variants ?? [];
  const farVariants = lod?.visual.far_variants ?? [];
  if (!lod || farVariants.length !== variants.length) return false;
  const templates = templatesOf(await loadModels(registry, farVariants));
  let built = false;
  for (const chunk of lod.chunks) {
    for (const batch of chunk.batches) {
      const farId = farVariants[(variants as readonly string[]).indexOf(batch.nearId)];
      const template = farId ? templates.get(farId) : undefined;
      if (!farId || !template) continue;
      const meshes = buildInstances(
        `props:glb:${model}:far:${farId}`,
        template.parts,
        batch.matrices,
        { colors: batch.colors, castShadow: SHADOW_CASTERS.has(model) },
      );
      for (const mesh of meshes) mesh.visible = false;
      addAll(look.group, meshes);
      batch.far = meshes;
      built = true;
    }
  }
  return built;
}

function texturedMaterials<K extends string>(
  keys: readonly K[],
  textures: ReadonlyMap<string, Texture>,
  owned: Array<{ dispose(): void }>,
  colors: Readonly<Record<string, number>> = SLOT_COLORS,
): Map<K, MeshLambertMaterial> {
  const materials = new Map<K, MeshLambertMaterial>();
  for (const key of keys) {
    const source = textures.get(key);
    const map = source ? ownedTexture(source, owned) : null;
    const material = new MeshLambertMaterial({
      map,
      color: map ? 0xffffff : (colors[key] ?? 0xffffff),
      vertexColors: true,
    });
    material.name = `props:${key}`;
    materials.set(key, material);
    owned.push(material);
  }
  return materials;
}

function mergedMeshes<K extends string>(
  name: string,
  geometries: ReadonlyMap<K, BufferGeometry>,
  materials: ReadonlyMap<K, MeshLambertMaterial>,
  castShadow: boolean,
): Mesh[] {
  const meshes: Mesh[] = [];
  for (const [key, geometry] of geometries) {
    const material = materials.get(key);
    if (!material) continue;
    const mesh = new Mesh(geometry, material);
    mesh.name = `${name}:${key}`;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    meshes.push(mesh);
  }
  return meshes;
}

type HouseParts = ReturnType<typeof housePartsLocal>;

/** House parts without the roof (merged over all houses). */
function houseBodyParts(prop: MapProp, index: number): HouseParts {
  const parts = housePartsLocal(prop, index);
  for (const part of parts.roof) part.geometry.dispose();
  return { ...parts, roof: [] };
}

/** Only the roof of a house (one mesh per house, so it can fade on its own). */
function houseRoofParts(prop: MapProp, index: number): HouseParts {
  const parts = housePartsLocal(prop, index);
  for (const key of HOUSE_TEXTURE_KEYS) {
    if (key === 'roof') continue;
    for (const part of parts[key]) part.geometry.dispose();
  }
  return { wall: [], timber: [], roof: parts.roof, base: [] };
}

/** Wall decor model: back on the wall plane (centre moved out by half its depth), else as placed. */
function decorMatrix(
  world: Matrix4,
  bounds: Box3,
  spot: { x: number; y: number; z: number; yaw: number; height: number },
  onWall: boolean,
): Matrix4 {
  const fit = fitMatrix(bounds, 'height', {
    width: spot.height,
    height: spot.height,
    depth: spot.height,
  });
  const outward = onWall ? fit.size.depth / 2 - DECOR_EMBED_M : 0;
  const local = new Matrix4()
    .compose(new Vector3(spot.x, spot.y, spot.z), yawQuaternion(spot.yaw), new Vector3(1, 1, 1))
    .multiply(new Matrix4().makeTranslation(0, 0, outward))
    .multiply(fit.matrix);
  return new Matrix4().multiplyMatrices(world, local);
}

/** Round 4 light pools: distance in front of the wall (m), radius (m) and strength. */
const POOL_WINDOW = { reach: 2.2, radius: 3.6, strength: 0.75 } as const;
const POOL_LANTERN = { reach: 2.6, radius: 5.2, strength: 1 } as const;

async function houseLook(
  indices: readonly number[],
  props: readonly MapProp[],
  heightAt: HeightAt,
  visual: PropVisual,
  registry: AssetRegistry,
): Promise<Look | null> {
  const [textures, decorModels] = await Promise.all([
    loadTextures(registry, visual.textures ?? {}),
    loadModels(registry, visual.decor ?? []),
  ]);
  if (textures.size === 0 && decorModels.size === 0) return null;
  const group = new Group();
  group.name = 'props:glb:house';
  const owned: Array<{ dispose(): void }> = [];
  const materials = texturedMaterials(HOUSE_TEXTURE_KEYS, textures, owned);
  const repeat = (key: (typeof HOUSE_TEXTURE_KEYS)[number]) => TEXTURE_REPEAT_M[key];
  const geometries = mergeTexturedProps(indices, props, heightAt, houseBodyParts, repeat);
  owned.push(...geometries.values());
  addAll(group, mergedMeshes('props:glb:house', geometries, materials, true));

  // One roof mesh and material per house (M4.3.1 §5.4: each roof fades on its own).
  const roofMaterial = materials.get('roof') as MeshLambertMaterial;
  const boxes: RoofBox[] = [];
  const roofs: HouseRoof[] = [];
  for (const index of indices) {
    const prop = props[index] as MapProp;
    const geometry = mergeTexturedProps([index], props, heightAt, houseRoofParts, repeat).get(
      'roof',
    );
    if (!geometry) continue;
    const material = roofMaterial.clone();
    material.name = `props:roof:${index}`;
    const mesh = new Mesh(geometry, material);
    mesh.name = `props:glb:house:roof:${index}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    owned.push(geometry, material);
    boxes.push(roofBoxOf(prop, heightAt(prop.x, prop.z) - PROP_SINK_M));
    roofs.push({ mesh, material, opacity: 1 });
  }

  const templates = templatesOf(decorModels);
  const batch = new InstanceBatch();
  const decor = visual.decor ?? [];
  for (const index of indices) {
    const prop = props[index] as MapProp;
    const world = propWorld(prop, heightAt);
    for (const spot of houseDecor(prop, index)) {
      const assetId = decor[HOUSE_DECOR_SLOTS.indexOf(spot.slot)];
      const template = assetId ? templates.get(assetId) : undefined;
      if (!assetId || !template) continue;
      batch.add(
        assetId,
        decorMatrix(world, template.bounds, spot, !HOUSE_FREE_DECOR.has(spot.slot)),
        grey(1),
      );
    }
  }
  const decorMeshes = batch.build('props:glb:house_decor', templates, false);
  const pools: LightPool[] = [];
  // M6.2: windows and lanterns glow at night; every lantern is a source of W4's light pool.
  const windowId = decor[HOUSE_DECOR_SLOTS.indexOf('window')];
  const lanternId = decor[HOUSE_DECOR_SLOTS.indexOf('lantern')];
  for (const mesh of decorMeshes) {
    const isWindow = windowId !== undefined && mesh.name.includes(`:${windowId}:`);
    const isLantern = lanternId !== undefined && mesh.name.includes(`:${lanternId}:`);
    if (!isWindow && !isLantern) continue;
    const source = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (!source) continue;
    // Round 4: only the window glass glows (darker panes, deeper orange) instead of the whole
    // wood model reading as a cream sticker.
    mesh.material = nightGlowMaterial(
      source,
      isWindow ? WINDOW_GLOW : LANTERN_GLOW,
      isWindow ? 1.15 : 1.4,
      isWindow ? WINDOW_GLASS_MASK : null,
    );
    const matrix = new Matrix4();
    const position = new Vector3();
    const facing = new Vector3();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      position.setFromMatrixPosition(matrix);
      // Round 4: a warm pool of light on the ground in front of every lit window and lantern.
      facing.set(matrix.elements[8] ?? 0, 0, matrix.elements[10] ?? 1);
      if (facing.lengthSq() < 1e-8) facing.set(0, 0, 1);
      facing.normalize();
      const reach = isWindow ? POOL_WINDOW.reach : POOL_LANTERN.reach;
      const px = position.x + facing.x * reach;
      const pz = position.z + facing.z * reach;
      pools.push({
        x: px,
        y: heightAt(px, pz),
        z: pz,
        radius: isWindow ? POOL_WINDOW.radius : POOL_LANTERN.radius,
        strength: isWindow ? POOL_WINDOW.strength : POOL_LANTERN.strength,
      });
      if (!isLantern) continue;
      const remove = registerNightLight(position.x, position.y, position.z, 0xffa54f, 6);
      owned.push({ dispose: remove });
    }
  }
  addAll(group, decorMeshes);
  const poolMesh = lightPoolMesh(pools, 'props:glb:house:light-pools');
  if (poolMesh) {
    group.add(poolMesh);
    owned.push(poolMesh.geometry);
  }
  return { group, thinned: [], owned, roofs: { boxes, list: roofs } };
}

async function bridgeLook(
  indices: readonly number[],
  props: readonly MapProp[],
  heightAt: HeightAt,
  visual: PropVisual,
  registry: AssetRegistry,
): Promise<Look | null> {
  const textures = await loadTextures(registry, visual.textures ?? {});
  if (textures.size === 0) return null;
  const owned: Array<{ dispose(): void }> = [];
  const materials = texturedMaterials(BRIDGE_TEXTURE_KEYS, textures, owned);
  const geometries = mergeTexturedProps(
    indices,
    props,
    heightAt,
    (prop) => bridgePartsLocal(prop),
    (key) => TEXTURE_REPEAT_M[key],
  );
  owned.push(...geometries.values());
  const group = new Group();
  group.name = 'props:glb:bridge';
  addAll(group, mergedMeshes('props:glb:bridge', geometries, materials, false));
  return { group, thinned: [], owned };
}

/** Walls and fences: `variants[0]` repeated along the prop width, each piece fitted. */
async function segmentLook(
  model: PropModel,
  indices: readonly number[],
  props: readonly MapProp[],
  heightAt: HeightAt,
  visual: PropVisual,
  registry: AssetRegistry,
): Promise<Look | null> {
  const assetId = visual.variants?.[0];
  if (!assetId) return null;
  const templates = templatesOf(await loadModels(registry, [assetId]));
  const template = templates.get(assetId);
  if (!template) return null;
  const tint = new Color(visual.tint ?? '#ffffff');
  const batch = new InstanceBatch();
  for (const index of indices) {
    const prop = props[index] as MapProp;
    const size = propSize(prop);
    // Without a configured length a piece keeps its natural proportions at the prop height
    // (measured along its long axis once lined up with the wall).
    const natural = boxSize(
      template.bounds
        .clone()
        .applyMatrix4(alignLongAxis(template.bounds, { width: 2, height: 1, depth: 1 })),
    );
    const pieceLength =
      visual.segment_length_m ?? natural.width * (size.height / Math.max(natural.height, 1e-6));
    const { size: length, centers } = wallSegments(size.width, pieceLength);
    const fit = alignedFitMatrix(template.bounds, visual.fit, {
      width: length,
      height: size.height,
      depth: size.depth,
    }).matrix;
    const rotation = yawQuaternion(prop.rot);
    centers.forEach((offset, segment) => {
      const along = new Vector3(offset, 0, 0).applyQuaternion(rotation);
      const x = prop.x + along.x;
      const z = prop.z + along.z;
      const matrix = new Matrix4()
        .compose(new Vector3(x, heightAt(x, z) - PROP_SINK_M, z), rotation, new Vector3(1, 1, 1))
        .multiply(fit);
      const shade = propShade(index * 64 + segment, WALL_SHADE);
      batch.add(assetId, matrix, tint.clone().multiplyScalar(shade));
    });
  }
  const group = new Group();
  group.name = `props:glb:${model}`;
  addAll(group, batch.build(`props:glb:${model}`, templates, SHADOW_CASTERS.has(model)));
  return { group, thinned: [], owned: [] };
}

/**
 * Ruined tower, stalls and the well: one fitted variant per prop (stalls with barrels, crates and
 * produce; the well with a bucket beside it).
 */
async function fittedLook(
  model: PropModel,
  indices: readonly number[],
  props: readonly MapProp[],
  heightAt: HeightAt,
  visual: PropVisual,
  registry: AssetRegistry,
  stallGoods: StallGoods = () => null,
): Promise<Look | null> {
  const variants = visual.variants ?? [];
  const decor = model === 'stall' || model === 'well' ? (visual.decor ?? []) : [];
  const templates = templatesOf(await loadModels(registry, [...variants, ...decor]));
  const available = variants.filter((id) => templates.has(id));
  if (available.length === 0) return null;
  const tint = new Color(visual.tint ?? '#ffffff');
  const batch = new InstanceBatch();
  const decorBatch = new InstanceBatch();
  const lampPosts: LampPost[] = [];
  for (const index of indices) {
    const prop = props[index] as MapProp;
    const wanted = variants[variantIndex(index, variants.length)] as string;
    const assetId = templates.has(wanted)
      ? wanted
      : (available[variantIndex(index, available.length)] as string);
    const template = templates.get(assetId);
    if (!template) continue;
    const target = propSize(prop);
    const world = propWorld(prop, heightAt);
    // Stretched models are lined up with the prop width; stalls keep their facing.
    const fitted =
      visual.fit === 'stretch'
        ? alignedFitMatrix(template.bounds, visual.fit, target)
        : fitMatrix(template.bounds, visual.fit, target);
    batch.add(assetId, new Matrix4().multiplyMatrices(world, fitted.matrix), tint.clone());
    if (model === 'well') {
      const bucketId = decor[0];
      const bucket = bucketId ? templates.get(bucketId) : undefined;
      if (bucketId && bucket) {
        const spot = wellDecor(index, fitted.size.width, fitted.size.depth);
        decorBatch.add(
          bucketId,
          decorMatrix(world, bucket.bounds, { ...spot, y: 0 }, false),
          grey(1),
        );
      }
      // H1: the well of a castle stands alone, benches and market lamps belong to a plaza.
      if (inCastleRect(CASTLE_LAND, prop.x, prop.z)) continue;
      // Round 4 plaza dressing: benches, lamp posts with lanterns, produce (decor[1..4]).
      for (const spot of wellDressing(index, fitted.size.width, fitted.size.depth)) {
        const decorId = decor[1 + WELL_DRESSING_SLOTS.indexOf(spot.slot)];
        if (spot.slot === 'lamp') {
          lampPosts.push({ world, spot, lanternId: decorId ?? null });
          continue;
        }
        const decorTemplate = decorId ? templates.get(decorId) : undefined;
        if (!decorId || !decorTemplate) continue;
        decorBatch.add(
          decorId,
          decorMatrix(world, decorTemplate.bounds, { ...spot, y: 0 }, false),
          grey(1),
        );
      }
      continue;
    }
    if (model !== 'stall') continue;
    const goods = stallGoods(prop.x, prop.z);
    if (goods !== null && isShape(goods) && !templates.has(goods)) {
      const parts = [...shapeParts(goods)];
      templates.set(goods, { parts, bounds: partsBounds(parts) });
    }
    for (const spot of stallDecor(prop, index)) {
      // M6: beside a smith the fruit makes room for his goods.
      if (goods !== null && spot.slot === 'barrel_produce') continue;
      const own = goods !== null && spot.slot === 'crate_produce';
      const decorId = own ? goods : decor[STALL_DECOR_SLOTS.indexOf(spot.slot)];
      const decorTemplate = decorId ? templates.get(decorId) : undefined;
      if (!decorId || !decorTemplate) continue;
      const place = own ? { ...spot, height: STALL_GOODS_HEIGHT_M } : spot;
      decorBatch.add(decorId, decorMatrix(world, decorTemplate.bounds, place, false), grey(1));
    }
  }
  const group = new Group();
  group.name = `props:glb:${model}`;
  addAll(group, batch.build(`props:glb:${model}`, templates, SHADOW_CASTERS.has(model)));
  addAll(group, decorBatch.build(`props:glb:${model}_decor`, templates, false));
  const owned: Array<{ dispose(): void }> = [];
  if (lampPosts.length > 0) buildLampPosts(group, owned, lampPosts, templates, heightAt);
  return { group, thinned: [], owned };
}

interface LampPost {
  readonly world: Matrix4;
  readonly spot: { x: number; z: number; yaw: number; height: number };
  readonly lanternId: string | null;
}

/** Colour of the lamp posts (dark stained wood, linear-ish sRGB hex). */
const LAMP_POST_COLOR = 0x3b2c22;

/**
 * Round 4 lamp posts: one merged mesh of tapered poles with a cross arm, the wall lantern hanging
 * from the arm (glowing at night, a light pool on the ground and a source of W4's light pool).
 */
function buildLampPosts(
  group: Group,
  owned: Array<{ dispose(): void }>,
  posts: readonly LampPost[],
  templates: ReturnType<typeof templatesOf>,
  heightAt: HeightAt,
): void {
  const parts: BufferGeometry[] = [];
  const lanterns = new InstanceBatch();
  const pools: LightPool[] = [];
  const position = new Vector3();
  for (const post of posts) {
    const { spot } = post;
    const local = new Matrix4().compose(
      new Vector3(spot.x, 0, spot.z),
      yawQuaternion(spot.yaw),
      new Vector3(1, 1, 1),
    );
    const placed = new Matrix4().multiplyMatrices(post.world, local);
    position.setFromMatrixPosition(placed);
    const ground = heightAt(position.x, position.z);
    // Poles stand on the local ground (the well's frame sits at the well's base).
    placed.elements[13] = ground;
    const pole = new CylinderGeometry(0.07, 0.1, spot.height, 6).translate(0, spot.height / 2, 0);
    const arm = new BoxGeometry(0.08, 0.08, 0.7).translate(0, spot.height - 0.12, 0.3);
    const base = new CylinderGeometry(0.16, 0.2, 0.3, 6).translate(0, 0.15, 0);
    for (const g of [pole, arm, base]) {
      g.applyMatrix4(placed);
      g.deleteAttribute('uv');
      parts.push(g);
    }
    const template = post.lanternId ? templates.get(post.lanternId) : undefined;
    if (post.lanternId && template) {
      // The bracket lantern hangs under the arm's end (its wall side towards the pole).
      const lantern = decorMatrix(
        placed,
        template.bounds,
        { x: 0, y: spot.height - 0.12 - LAMP_HEIGHT_M, z: 0.42, yaw: 0, height: LAMP_HEIGHT_M },
        false,
      );
      lanterns.add(post.lanternId, lantern, grey(1));
      position.setFromMatrixPosition(lantern);
      const remove = registerNightLight(position.x, position.y + 0.3, position.z, 0xffa54f, 7);
      owned.push({ dispose: remove });
      pools.push({ x: position.x, y: ground, z: position.z, radius: 6, strength: 1.1 });
    }
  }
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (merged) {
    const material = new MeshLambertMaterial({ color: LAMP_POST_COLOR });
    material.name = 'props:lamp-post';
    const mesh = new Mesh(merged, material);
    mesh.name = 'props:lamp-posts';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    owned.push(merged, material);
  }
  for (const mesh of lanterns.build('props:glb:lamp_lantern', templates, false)) {
    const source = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (source) mesh.material = nightGlowMaterial(source, LANTERN_GLOW, 1.4);
    group.add(mesh);
  }
  const poolMesh = lightPoolMesh(pools, 'props:lamp-posts:light-pools');
  if (poolMesh) {
    group.add(poolMesh);
    owned.push(poolMesh.geometry);
  }
}

/**
 * The town gate: an open archway of `variants[0]` pieces (the castle wall), two towers beside the
 * walkable opening and a lintel over it, tinted like the walls.
 */
async function gateLook(
  indices: readonly number[],
  props: readonly MapProp[],
  heightAt: HeightAt,
  visual: PropVisual,
  registry: AssetRegistry,
): Promise<Look | null> {
  const assetId = visual.variants?.[0];
  if (!assetId) return null;
  const templates = templatesOf(await loadModels(registry, [assetId]));
  const template = templates.get(assetId);
  if (!template) return null;
  const tint = new Color(visual.tint ?? '#ffffff');
  const batch = new InstanceBatch();
  for (const index of indices) {
    const prop = props[index] as MapProp;
    const world = propWorld(prop, heightAt);
    gatePieces(prop).forEach((piece, i) => {
      const fit = alignedFitMatrix(template.bounds, visual.fit, piece).matrix;
      const local = new Matrix4().makeTranslation(piece.x, piece.y, 0).multiply(fit);
      const shade = propShade(index * 8 + i, WALL_SHADE);
      batch.add(
        assetId,
        new Matrix4().multiplyMatrices(world, local),
        tint.clone().multiplyScalar(shade),
      );
    });
  }
  const group = new Group();
  group.name = 'props:glb:gate';
  addAll(group, batch.build('props:glb:gate', templates, true));
  return { group, thinned: [], owned: [] };
}

// --- masonry (M4.3.1 §5.1, §5.2) -----------------------------------------------------------------

/** Ground heights along a prop's centre line and both faces (to sink the foundation). */
function groundSamples(prop: MapProp, heightAt: HeightAt, halfLength: number, halfDepth: number) {
  const cos = Math.cos(prop.rot);
  const sin = Math.sin(prop.rot);
  const samples: number[] = [];
  for (const t of [-1, -0.5, 0, 0.5, 1]) {
    for (const s of [-1, 0, 1]) {
      const lx = t * halfLength;
      const lz = s * halfDepth;
      // Local → world (three's rotation about +Y).
      samples.push(heightAt(prop.x + lx * cos + lz * sin, prop.z - lx * sin + lz * cos));
    }
  }
  return samples;
}

/**
 * Loads the masonry textures. A missing `wall` texture falls back to stone courses cut from the
 * brick band of the `cap` trim sheet (`TRIM_BRICK_COURSES`), or to the flat stone colour.
 */
async function masonryMaterials(
  visual: PropVisual,
  registry: AssetRegistry,
  owned: Array<{ dispose(): void }>,
): Promise<{
  materials: Map<MasonryKey, MeshLambertMaterial>;
  loaded: number;
  options: MasonryOptions;
}> {
  const textures = await loadTextures(registry, visual.textures ?? {});
  const loaded = textures.size;
  const cap = textures.get('cap');
  const courses = !textures.has('wall') && cap !== undefined;
  if (courses) textures.set('wall', cap);
  const materials = texturedMaterials(
    ['wall', 'cap', 'roof', 'iron', 'timber'] as const,
    textures,
    owned,
    MASONRY_COLORS,
  );
  return { materials, loaded, options: courses ? { wallCourses: TRIM_BRICK_COURSES } : {} };
}

/**
 * Town walls as textured masonry: every wall prop is a box (map size) with plinth, cap course and
 * battlements, all merged per material (2 draw calls), per-wall shade jitter.
 */
async function masonryWallLook(
  indices: readonly number[],
  props: readonly MapProp[],
  heightAt: HeightAt,
  visual: PropVisual,
  registry: AssetRegistry,
): Promise<Look | null> {
  const owned: Array<{ dispose(): void }> = [];
  const { materials, loaded, options } = await masonryMaterials(visual, registry, owned);
  if (loaded === 0) {
    for (const item of owned) item.dispose();
    return null;
  }
  const items: MasonryItem[] = indices.map((index) => {
    const prop = props[index] as MapProp;
    const size = propSize(prop);
    const world = propWorld(prop, heightAt);
    const originY = world.elements[13];
    const foundation = foundationDepth(
      originY,
      groundSamples(prop, heightAt, size.width / 2, size.depth / 2),
    );
    return {
      shape: wallShape(prop, visual.battlements, foundation, propShade(index, WALL_SHADE)),
      world,
    };
  });
  const geometries = buildMasonry(items, options);
  owned.push(...geometries.values());
  const group = new Group();
  group.name = 'props:glb:wall';
  addAll(group, mergedMeshes('props:glb:wall', geometries, materials, true));
  return { group, thinned: [], owned };
}

/**
 * The town gate as textured masonry: towers with pyramid roofs beside the walkable opening, a
 * lintel with battlements, the raised portcullis (`decor[0]`, procedural iron bars while it is
 * missing) and banners on the towers (`decor[1]`).
 */
async function masonryGateLook(
  indices: readonly number[],
  props: readonly MapProp[],
  heightAt: HeightAt,
  visual: PropVisual,
  registry: AssetRegistry,
): Promise<Look | null> {
  const owned: Array<{ dispose(): void }> = [];
  const decor = visual.decor ?? [];
  const [{ materials, loaded, options }, decorModels] = await Promise.all([
    masonryMaterials(visual, registry, owned),
    loadModels(registry, decor),
  ]);
  if (loaded === 0) {
    for (const item of owned) item.dispose();
    return null;
  }
  const templates = templatesOf(decorModels);
  const portcullisId = decor[0];
  const bannerId = decor[1];
  const portcullis = portcullisId ? templates.get(portcullisId) : undefined;
  const banner = bannerId ? templates.get(bannerId) : undefined;
  const decorBatch = new InstanceBatch();
  const items: MasonryItem[] = [];
  for (const index of indices) {
    const prop = props[index] as MapProp;
    const layout = gateLayout(prop);
    const world = propWorld(prop, heightAt);
    const originY = world.elements[13];
    const halfLength = layout.opening / 2 + layout.towerSize;
    const foundation = foundationDepth(
      originY,
      groundSamples(prop, heightAt, halfLength, layout.towerSize / 2),
    );
    const shape = gateShape(prop, visual.battlements, foundation);
    if (portcullisId && portcullis) {
      const { y, height, width } = layout.portcullis;
      const fit = alignedFitMatrix(portcullis.bounds, 'stretch', {
        width,
        height,
        depth: PORTCULLIS_MODEL_DEPTH_M,
      }).matrix;
      const local = new Matrix4().makeTranslation(0, y, 0).multiply(fit);
      decorBatch.add(portcullisId, new Matrix4().multiplyMatrices(world, local), grey(1));
    } else {
      shape.boxes.push(...portcullisBars(layout));
    }
    if (bannerId && banner) {
      for (const spot of gateBanners(layout)) {
        decorBatch.add(bannerId, decorMatrix(world, banner.bounds, spot, true), grey(1));
      }
    }
    items.push({ shape, world });
  }
  const geometries = buildMasonry(items, options);
  owned.push(...geometries.values());
  const group = new Group();
  group.name = 'props:glb:gate';
  addAll(group, mergedMeshes('props:glb:gate', geometries, materials, true));
  addAll(group, decorBatch.build('props:glb:gate_decor', templates, true));
  return { group, thinned: [], owned };
}

/**
 * Textures of the masonry well (fallback while `asset.town_well` is missing): the stone of the
 * town wall, roof tiles and timber of the houses. Null when the world has no textured walls.
 */
function wellFallbackVisual(visuals: WorldVisuals): PropVisual | null {
  const stone = visuals.props.wall?.textures;
  const house = visuals.props.house?.textures;
  if (!stone) return null;
  const textures: NonNullable<PropVisual['textures']> = { ...stone };
  const roof = house?.roof ?? visuals.props.gate?.textures?.roof;
  if (roof) textures.roof = roof;
  if (house?.timber) textures.timber = house.timber;
  const decor = visuals.props.well?.decor;
  return { textures, fit: 'footprint', ...(decor ? { decor } : {}) };
}

/** The well as procedural masonry (ring, posts, pyramid roof) with the bucket beside it. */
async function masonryWellLook(
  indices: readonly number[],
  props: readonly MapProp[],
  heightAt: HeightAt,
  visual: PropVisual,
  registry: AssetRegistry,
): Promise<Look | null> {
  const owned: Array<{ dispose(): void }> = [];
  const decor = visual.decor ?? [];
  const [{ materials, loaded, options }, decorModels] = await Promise.all([
    masonryMaterials(visual, registry, owned),
    loadModels(registry, decor),
  ]);
  if (loaded === 0) {
    for (const item of owned) item.dispose();
    return null;
  }
  const templates = templatesOf(decorModels);
  const bucketId = decor[0];
  const bucket = bucketId ? templates.get(bucketId) : undefined;
  const decorBatch = new InstanceBatch();
  const items: MasonryItem[] = indices.map((index) => {
    const prop = props[index] as MapProp;
    const world = propWorld(prop, heightAt);
    if (bucketId && bucket) {
      // Ring diameter (`wellShape`) + a margin, so the bucket stands clear of the ring.
      const size = Math.min(propSize(prop).width, propSize(prop).depth) * 0.72 + 0.4;
      const spot = wellDecor(index, size, size);
      decorBatch.add(
        bucketId,
        decorMatrix(world, bucket.bounds, { ...spot, y: 0 }, false),
        grey(1),
      );
    }
    return { shape: wellShape(prop), world };
  });
  const geometries = buildMasonry(items, options);
  owned.push(...geometries.values());
  const group = new Group();
  group.name = 'props:glb:well';
  addAll(group, mergedMeshes('props:glb:well', geometries, materials, true));
  addAll(group, decorBatch.build('props:glb:well_decor', templates, false));
  return { group, thinned: [], owned };
}

const INSTANCED: ReadonlySet<PropModel> = new Set(INSTANCED_MODELS);

/** M6.2: GLB looks of models in the lazy `region` group load within this focus distance (m). */
export const REGION_LOAD_M = 400;

/** Whether every asset a visual references belongs to the lazy `region` group (M6.2 §9). */
export function isRegionVisual(visual: PropVisual): boolean {
  const catalog = renderCatalog();
  if (!catalog) return false;
  const ids = [...(visual.variants ?? []), ...(visual.decor ?? [])];
  return ids.length > 0 && ids.every((id) => catalog.assets[id]?.group === 'region');
}

/** M6: height of the goods of a tradesman on the crate of a stall (m). */
const STALL_GOODS_HEIGHT_M = 0.3;

/** M6: goods (`shape:<name>`) of the market stall at a point in place of the fruit, null = fruit. */
export type StallGoods = (x: number, z: number) => string | null;

/** The GLB look builder of a model (null = stays procedural). */
function lookBuilder(
  model: PropModel,
):
  | ((
      model: PropModel,
      indices: readonly number[],
      props: readonly MapProp[],
      heightAt: HeightAt,
      visual: PropVisual,
      registry: AssetRegistry,
    ) => Promise<Look | null>)
  | null {
  if (INSTANCED.has(model)) {
    return (m, ...rest) => instancedLook(m as InstancedModel, ...rest);
  }
  switch (model) {
    case 'house':
      return (_m, ...rest) => houseLook(...rest);
    case 'bridge':
      return (_m, ...rest) => bridgeLook(...rest);
    case 'wall':
      // M4.3.1: textured masonry; an entry with only `variants` keeps the M4.3 segment look.
      return (m, indices, props, heightAt, visual, registry) =>
        visual.textures
          ? masonryWallLook(indices, props, heightAt, visual, registry)
          : segmentLook(m, indices, props, heightAt, visual, registry);
    case 'fence':
      return segmentLook;
    case 'gate':
      return (_m, indices, props, heightAt, visual, registry) =>
        visual.textures
          ? masonryGateLook(indices, props, heightAt, visual, registry)
          : gateLook(indices, props, heightAt, visual, registry);
    // M6.2 (§3.6): from `waystone` on the GLB variants of the `region` group, fitted.
    case 'ruin_tower':
    case 'stall':
    case 'well':
    case 'waystone':
    case 'tree_giant':
    case 'ruin_arch':
    case 'ruin_wall':
    case 'ruin_column':
    case 'statue_stag':
    case 'standing_stone':
    case 'dock':
    case 'fortress_tower':
    case 'campfire':
    case 'tent':
      return fittedLook;
    case 'fortress_wall':
    case 'palisade':
      return segmentLook;
    default:
      return null;
  }
}

function disposeLook(look: Look): void {
  look.group.traverse((object: Object3D) => {
    if (object instanceof InstancedMesh) object.dispose();
  });
  for (const item of look.owned) item.dispose();
  look.group.removeFromParent();
}

/** Options of `createPropLayer` (tests). */
export interface PropLayerOptions {
  /** Milliseconds clock for the roof fade (default `performance.now`). */
  readonly now?: () => number;
  /**
   * M6.2 (docs/milestones/M6.2.md §10.6): models another layer draws. The world scene passes the
   * instanced vegetation (trees, bushes, rocks, reeds): the vegetation layer draws the hand-placed
   * ones with the scatter (near GLB set, merged sectors, crown shells) at a fraction of the draw
   * calls.
   */
  readonly skipModels?: ReadonlySet<PropModel>;
  readonly stallGoods?: StallGoods;
}

/** M4.15: a look with a prop this close to the focus fades in, farther ones hide in the haze (m). */
const FADE_SIGHT_M = 200;
/** Longest step fed to the roof fade (s): a background tab resumes without a jump. */
const MAX_FADE_STEP_S = 0.1;
/** The tree LOD is re-evaluated once the camera moved this far (m) or the setup changed. */
const LOD_MOVE_M = 1;

/** Shows the near or the far meshes of a batch (near when it has no far twin). */
function showLod(batch: LodBatch, far: boolean): void {
  const useFar = far && batch.far !== null;
  for (const mesh of batch.near) mesh.visible = !useFar;
  if (batch.far) for (const mesh of batch.far) mesh.visible = useFar;
}

/** Applies a roof opacity: transparent without depth writes only while it is faded. */
function setRoofOpacity(roof: HouseRoof, opacity: number): void {
  roof.opacity = opacity;
  const material = roof.material;
  material.opacity = opacity;
  const transparent = opacity < 0.999;
  if (material.transparent !== transparent) {
    material.transparent = transparent;
    material.depthWrite = !transparent;
    // `transparent` is part of the shader program (OPAQUE define).
    material.needsUpdate = true;
  }
}

/** Props of `scene` on `heightAt`, procedural until (and unless) the GLB look is ready. */
export function createPropLayer(
  scene: ZoneScene,
  heightAt: HeightAt,
  assets: PropLayerAssets | null = null,
  options: PropLayerOptions = {},
): PropLayer {
  const group = new Group();
  group.name = `props:${scene.id}`;
  const skip = options.skipModels ?? null;
  const procedural: Props = buildProps(scene, heightAt, skip);
  group.add(procedural.group);
  const now = options.now ?? (() => performance.now());

  const looks = new Map<PropModel, Look>();
  /** M4.15: models whose GLB look is on its way: nothing is drawn for them meanwhile. */
  const waiting = new Set<PropModel>();
  /** The procedural props are on screen (a preset without prop models was shown before). */
  let keepShown = false;
  let configured = false;
  const fades = new LookFade();
  /** Focus of the last frame (null before the first). */
  let focusAt: { x: number; z: number } | null = null;
  let quality: PropLayerQuality = { propModels: false, vegetationDensity: 1 };
  let disposed = false;
  let building: Promise<void> | null = null;
  /** Far-variant loads in flight (settled() waits for them too). */
  const pending = new Set<Promise<void>>();
  // updateView state (preallocated: no allocation per frame).
  let lastFrameMs: number | null = null;
  let fadeFlags = new Uint8Array(0);
  let lodDirty = true;
  let lodCameraX = Number.NaN;
  let lodCameraZ = Number.NaN;
  /** M6.3: prop positions (x, z pairs) per model and the models out of view (see `updateFar`). */
  const pointsByModel = new Map<PropModel, number[]>();
  for (const prop of scene.props) {
    if (skip?.has(prop.model)) continue;
    const points = pointsByModel.get(prop.model) ?? [];
    points.push(prop.x, prop.z);
    pointsByModel.set(prop.model, points);
  }
  const farModels = new Set<PropModel>();
  /** Every tree chunk with a LOD and the house roofs (rebuilt in `apply`, read per frame). */
  let lodChunks: LodChunk[] = [];
  let houseRoofs: Look['roofs'] | null = null;

  const lodDistance = () => (quality.propModels ? (quality.treeLodDistanceM ?? 0) : 0);

  /** Starts loading the far trees of every tree look once a preset uses them. */
  const requestFar = () => {
    if (!assets || lodDistance() <= 0) return;
    for (const [model, look] of looks) {
      const lod = look.lod;
      if (!lod || lod.requested) continue;
      lod.requested = true;
      const job: Promise<void> = attachFarTrees(look, model, assets.registry).then(
        (built) => {
          if (disposed || looks.get(model) !== look) return;
          if (built) lodDirty = true;
        },
        () => {},
      );
      pending.add(job);
      void job.finally(() => pending.delete(job));
    }
  };

  /**
   * Which look of a model is drawn: GLB, procedural or none: too far away (M6.3), or its GLB is still
   * on the way (M4.15: never the stand-in, unless the player already sees it).
   */
  const showModel = (model: PropModel) => {
    const near = !farModels.has(model);
    const look = looks.get(model);
    if (look) look.group.visible = quality.propModels && near;
    const replaced = look !== undefined || (waiting.has(model) && !keepShown);
    procedural.setModelVisible(model, !(quality.propModels && replaced) && near);
  };

  const apply = () => {
    for (const model of procedural.byModel.keys()) showModel(model);
    procedural.setDensity(quality.vegetationDensity);
    for (const [model, look] of looks) {
      showModel(model);
      for (const { mesh, sorted } of look.thinned) {
        mesh.count = keptCount(sorted, quality.vegetationDensity);
      }
    }
    const roofs = looks.get('house')?.roofs;
    if (roofs && fadeFlags.length !== roofs.list.length)
      fadeFlags = new Uint8Array(roofs.list.length);
    lodChunks = [...looks.values()].flatMap((look) => look.lod?.chunks ?? []);
    houseRoofs = looks.get('house')?.roofs ?? null;
    lodDirty = true;
    requestFar();
  };

  /** M4.15: a look finished now would appear before the player's eyes. */
  const inSight = (indices: readonly number[]): boolean =>
    quality.propModels &&
    !worldCovered() &&
    focusAt !== null &&
    nearest(indices, focusAt.x, focusAt.z) <= FADE_SIGHT_M;

  /** Distance from a point to the nearest of these props (m). */
  const nearest = (indices: readonly number[], x: number, z: number): number => {
    let best = Infinity;
    for (const index of indices) {
      const prop = scene.props[index] as MapProp;
      best = Math.min(best, Math.hypot(prop.x - x, prop.z - z));
    }
    return best;
  };

  /** Starts building the GLB look of one model (null job when it has no visual or builder). */
  const buildModel = (
    source: PropLayerAssets,
    model: PropModel,
    indices: readonly number[],
  ): Promise<void> | null => {
    const wellFallback = wellFallbackVisual(source.visuals);
    const visual = source.visuals.props[model] ?? (model === 'well' ? wellFallback : undefined);
    const builder = lookBuilder(model);
    if (!visual || !builder) return null;
    const { registry } = source;
    const { stallGoods } = options;
    const look =
      model === 'stall'
        ? fittedLook(model, indices, scene.props, heightAt, visual, registry, stallGoods)
        : builder(model, indices, scene.props, heightAt, visual, registry);
    const job = look.then(
      // M4.3.1: without the well model, the well is built as masonry from the town textures.
      async (built) =>
        built ??
        (model === 'well' && wellFallback
          ? masonryWellLook(indices, scene.props, heightAt, wellFallback, registry)
          : null),
    );
    waiting.add(model);
    return job.then(
      (look) => {
        waiting.delete(model);
        if (disposed) {
          if (look) disposeLook(look);
          return;
        }
        if (look) {
          looks.set(model, look);
          group.add(look.group);
          // House roofs run their own fade (they hide the own character), so houses appear at once.
          if (!keepShown && !look.roofs && inSight(indices)) {
            fades.start(
              look.group,
              [...looks.values()].filter((other) => other !== look).map((other) => other.group),
            );
          }
        }
        apply();
      },
      // A broken template (the registry already logged the failed load): the procedural look.
      () => {
        waiting.delete(model);
        if (!disposed) apply();
      },
    );
  };

  /**
   * M6.2 (§9, §10.6): models whose GLB variants all live in the lazy asset group `region` wait
   * until the camera focus comes within `REGION_LOAD_M` of one of their props.
   */
  const deferred = new Map<
    PropModel,
    { indices: number[]; points: Array<[number, number]>; assets: readonly string[] }
  >();

  const build = (source: PropLayerAssets): Promise<void> => {
    const byModel = new Map<PropModel, number[]>();
    scene.props.forEach((prop, index) => {
      if (skip?.has(prop.model)) return;
      const list = byModel.get(prop.model) ?? [];
      list.push(index);
      byModel.set(prop.model, list);
    });
    const jobs: Promise<void>[] = [];
    for (const [model, indices] of byModel) {
      const visual = source.visuals.props[model];
      if (visual && isRegionVisual(visual)) {
        waiting.add(model);
        deferred.set(model, {
          indices,
          points: indices.map((index) => [
            (scene.props[index] as MapProp).x,
            (scene.props[index] as MapProp).z,
          ]),
          assets: [...(visual.variants ?? []), ...(visual.decor ?? [])],
        });
        continue;
      }
      const job = buildModel(source, model, indices);
      if (job) jobs.push(job);
    }
    return Promise.all(jobs).then(() => undefined);
  };

  /** Starts the deferred region models near the focus (cheap: a few props per model). */
  const startNearRegionModels = (focus: Vector3) => {
    if (deferred.size === 0 || !assets || !quality.propModels) return;
    const r2 = REGION_LOAD_M * REGION_LOAD_M;
    for (const [model, entry] of deferred) {
      const near = entry.points.some(([x, z]) => (x - focus.x) ** 2 + (z - focus.z) ** 2 <= r2);
      // M4.15: far ones too once the idle prefetch has their files (nothing is fetched for them).
      if (!near && !entry.assets.every((id) => assets.registry.peekModel(id) !== null)) continue;
      deferred.delete(model);
      const job = buildModel(assets, model, entry.indices);
      if (job) {
        pending.add(job);
        void job.finally(() => pending.delete(job));
      }
    }
  };

  /** Roof fade (§5.4): every frame while a look with roofs is shown. */
  const updateRoofs = (camera: Vector3, focus: Vector3, dtS: number) => {
    const roofs = houseRoofs;
    if (!roofs || roofs.list.length === 0) return;
    const fade = quality.propModels && quality.roofFade === true;
    if (fade) roofsToFade(roofs.boxes, camera, focus, fadeFlags);
    for (let i = 0; i < roofs.list.length; i++) {
      const roof = roofs.list[i] as HouseRoof;
      const target = fade && fadeFlags[i] === 1 ? ROOF_FADE_OPACITY : 1;
      if (roof.opacity === target) continue;
      // Without fading (preset switched) the roofs snap back at once.
      setRoofOpacity(roof, fade ? stepOpacity(roof.opacity, target, dtS) : target);
    }
  };

  /** M6.3: hides the models whose nearest prop is out of view (see `PROP_VIEW_SHARE`). */
  const updateFar = (camera: Vector3) => {
    const view = (quality.landmarkViewM ?? 0) * PROP_VIEW_SHARE;
    for (const [model, points] of pointsByModel) {
      let near = view <= 0;
      for (let i = 0; i < points.length && !near; i += 2) {
        const dx = (points[i] as number) - camera.x;
        const dz = (points[i + 1] as number) - camera.z;
        near = dx * dx + dz * dz <= view * view;
      }
      if (near !== farModels.has(model)) continue;
      if (near) farModels.delete(model);
      else farModels.add(model);
      showModel(model);
    }
  };

  /** Tree LOD (§5.5): per chunk, near or far set by the camera distance to the chunk centre. */
  const updateLod = (camera: Vector3) => {
    const dx = camera.x - lodCameraX;
    const dz = camera.z - lodCameraZ;
    if (!lodDirty && dx * dx + dz * dz < LOD_MOVE_M * LOD_MOVE_M) return;
    lodDirty = false;
    lodCameraX = camera.x;
    lodCameraZ = camera.z;
    updateFar(camera);
    const distance = lodDistance();
    for (let l = 0; l < lodChunks.length; l++) {
      const chunk = lodChunks[l] as LodChunk;
      const far = treeLodFar(
        chunk.far,
        Math.hypot(camera.x - chunk.x, camera.z - chunk.z),
        distance,
      );
      chunk.far = far;
      for (let b = 0; b < chunk.batches.length; b++) showLod(chunk.batches[b] as LodBatch, far);
    }
  };

  apply();
  return {
    group,
    setQuality(next) {
      // What the player already sees stays until its GLB look is ready.
      if (configured && !quality.propModels && next.propModels) keepShown = true;
      configured = true;
      quality = {
        propModels: next.propModels,
        vegetationDensity: next.vegetationDensity,
        ...(next.treeLodDistanceM !== undefined ? { treeLodDistanceM: next.treeLodDistanceM } : {}),
        ...(next.roofFade !== undefined ? { roofFade: next.roofFade } : {}),
        ...(next.landmarkViewM !== undefined ? { landmarkViewM: next.landmarkViewM } : {}),
      };
      if (quality.propModels && assets && !building) building = build(assets);
      apply();
    },
    updateView(camera, focus) {
      const ms = now();
      const dtS =
        lastFrameMs === null ? 0 : Math.min(Math.max(ms - lastFrameMs, 0) / 1000, MAX_FADE_STEP_S);
      lastFrameMs = ms;
      if (disposed) return;
      focusAt ??= { x: 0, z: 0 };
      focusAt.x = focus.x;
      focusAt.z = focus.z;
      startNearRegionModels(focus);
      fades.update(ms);
      updateLod(camera);
      if (looks.size > 0) updateRoofs(camera, focus, dtS);
    },
    loadingNear(x, z, radius) {
      if (!quality.propModels || waiting.size === 0) return 0;
      let count = 0;
      for (const model of waiting) {
        const indices = scene.props.flatMap((prop, i) => (prop.model === model ? [i] : []));
        if (nearest(indices, x, z) <= radius) count++;
      }
      return count;
    },
    async settled() {
      await (building ?? Promise.resolve());
      while (pending.size > 0) await Promise.all([...pending]);
    },
    dispose() {
      disposed = true;
      for (const look of looks.values()) disposeLook(look);
      looks.clear();
      procedural.dispose();
      group.removeFromParent();
    },
  };
}
