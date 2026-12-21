/**
 * Map props with the M4.3 look (docs/milestones/M4.3.md §7.8, §8.3): the procedural props of
 * `props.ts` are always built (cheap) and shown on presets without `propModels`, while loading and
 * for every model whose assets failed; with `propModels` the GLB look of each model is built once
 * its assets are loaded and replaces that model's procedural objects.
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
 */
import type {
  MapProp,
  PropModel,
  PropVisual,
  WorldVisuals,
  ZoneScene,
} from '@ronnage/content-schema';
import {
  Color,
  Euler,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Quaternion,
  RepeatWrapping,
  Vector3,
  type BufferGeometry,
  type Object3D,
  type Texture,
} from 'three';
import type { AssetRegistry, LoadedModel } from '../assets/asset-registry';
import {
  INSTANCED_MODELS,
  PROP_SINK_M,
  THINNED_MODELS,
  buildProps,
  instancedPlacement,
  keptCount,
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
  HOUSE_DECOR_SLOTS,
  STALL_DECOR_SLOTS,
  alignLongAxis,
  alignedFitMatrix,
  boxSize,
  fitMatrix,
  gatePieces,
  houseDecor,
  propShade,
  stallDecor,
  variantIndex,
  wallSegments,
} from './prop-placement';

/** Shipped assets for the GLB look (null = procedural only). */
export interface PropLayerAssets {
  readonly registry: AssetRegistry;
  readonly visuals: WorldVisuals;
}

/** The subset of `RenderQuality` the props follow. */
export interface PropLayerQuality {
  readonly propModels: boolean;
  readonly vegetationDensity: number;
}

export interface PropLayer {
  readonly group: Group;
  setQuality(quality: PropLayerQuality): void;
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

/** A built GLB look of one model. */
interface Look {
  readonly group: Group;
  /** Instanced meshes thinned by density with their prop order. */
  readonly thinned: ReadonlyArray<{ mesh: InstancedMesh; sorted: number[] }>;
  /** Materials and geometries this look owns (template ones are the registry's). */
  readonly owned: ReadonlyArray<{ dispose(): void }>;
}

const yawQuaternion = (yaw: number) => new Quaternion().setFromEuler(new Euler(0, yaw, 0));

/** World matrix of a sized prop standing on the ground (no scale). */
function propWorld(prop: MapProp, heightAt: HeightAt): Matrix4 {
  const y = prop.model === 'bridge' ? 0 : heightAt(prop.x, prop.z) - PROP_SINK_M;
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
  for (const { id, list } of batches.values()) {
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
  }
  return { group, thinned, owned: [] };
}

function texturedMaterials<K extends string>(
  keys: readonly K[],
  textures: ReadonlyMap<string, Texture>,
): Map<K, MeshLambertMaterial> {
  const materials = new Map<K, MeshLambertMaterial>();
  for (const key of keys) {
    const map = textures.get(key) ?? null;
    const material = new MeshLambertMaterial({
      map,
      color: map ? 0xffffff : SLOT_COLORS[key as keyof typeof SLOT_COLORS],
      vertexColors: true,
    });
    material.name = `props:${key}`;
    materials.set(key, material);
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
  const materials = texturedMaterials(HOUSE_TEXTURE_KEYS, textures);
  const geometries = mergeTexturedProps(
    indices,
    props,
    heightAt,
    housePartsLocal,
    (key) => TEXTURE_REPEAT_M[key],
  );
  addAll(group, mergedMeshes('props:glb:house', geometries, materials, true));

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
      const fit = fitMatrix(template.bounds, 'height', {
        width: spot.height,
        height: spot.height,
        depth: spot.height,
      });
      // Wall decor: back on the wall plane, so the model centre moves out by half its depth.
      const outward = spot.slot === 'chimney' ? 0 : fit.size.depth / 2 - DECOR_EMBED_M;
      const local = new Matrix4()
        .compose(new Vector3(spot.x, spot.y, spot.z), yawQuaternion(spot.yaw), new Vector3(1, 1, 1))
        .multiply(new Matrix4().makeTranslation(0, 0, outward))
        .multiply(fit.matrix);
      batch.add(assetId, new Matrix4().multiplyMatrices(world, local), grey(1));
    }
  }
  addAll(group, batch.build('props:glb:house_decor', templates, false));
  return {
    group,
    thinned: [],
    owned: [...materials.values(), ...geometries.values()],
  };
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
  const materials = texturedMaterials(BRIDGE_TEXTURE_KEYS, textures);
  const geometries = mergeTexturedProps(
    indices,
    props,
    heightAt,
    (prop) => bridgePartsLocal(prop),
    (key) => TEXTURE_REPEAT_M[key],
  );
  const group = new Group();
  group.name = 'props:glb:bridge';
  addAll(group, mergedMeshes('props:glb:bridge', geometries, materials, false));
  return { group, thinned: [], owned: [...materials.values(), ...geometries.values()] };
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

/** Ruined tower and stalls: one fitted variant per prop (stalls with barrels and crates). */
async function fittedLook(
  model: PropModel,
  indices: readonly number[],
  props: readonly MapProp[],
  heightAt: HeightAt,
  visual: PropVisual,
  registry: AssetRegistry,
): Promise<Look | null> {
  const variants = visual.variants ?? [];
  const decor = model === 'stall' ? (visual.decor ?? []) : [];
  const templates = templatesOf(await loadModels(registry, [...variants, ...decor]));
  const available = variants.filter((id) => templates.has(id));
  if (available.length === 0) return null;
  const tint = new Color(visual.tint ?? '#ffffff');
  const batch = new InstanceBatch();
  const decorBatch = new InstanceBatch();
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
    if (model !== 'stall') continue;
    for (const spot of stallDecor(prop, index)) {
      const decorId = decor[STALL_DECOR_SLOTS.indexOf(spot.slot)];
      const decorTemplate = decorId ? templates.get(decorId) : undefined;
      if (!decorId || !decorTemplate) continue;
      const fit = fitMatrix(decorTemplate.bounds, 'height', {
        width: spot.height,
        height: spot.height,
        depth: spot.height,
      }).matrix;
      const local = new Matrix4()
        .compose(new Vector3(spot.x, 0, spot.z), yawQuaternion(spot.yaw), new Vector3(1, 1, 1))
        .multiply(fit);
      decorBatch.add(decorId, new Matrix4().multiplyMatrices(world, local), grey(1));
    }
  }
  const group = new Group();
  group.name = `props:glb:${model}`;
  addAll(group, batch.build(`props:glb:${model}`, templates, SHADOW_CASTERS.has(model)));
  addAll(group, decorBatch.build(`props:glb:${model}_decor`, templates, false));
  return { group, thinned: [], owned: [] };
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

const INSTANCED: ReadonlySet<PropModel> = new Set(INSTANCED_MODELS);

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
    case 'fence':
      return segmentLook;
    case 'gate':
      return (_m, ...rest) => gateLook(...rest);
    case 'ruin_tower':
    case 'stall':
      return fittedLook;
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

/** Props of `scene` on `heightAt`, procedural until (and unless) the GLB look is ready. */
export function createPropLayer(
  scene: ZoneScene,
  heightAt: HeightAt,
  assets: PropLayerAssets | null = null,
): PropLayer {
  const group = new Group();
  group.name = `props:${scene.id}`;
  const procedural: Props = buildProps(scene, heightAt);
  group.add(procedural.group);

  const looks = new Map<PropModel, Look>();
  let quality: PropLayerQuality = { propModels: false, vegetationDensity: 1 };
  let disposed = false;
  let building: Promise<void> | null = null;

  const apply = () => {
    for (const model of procedural.byModel.keys()) {
      procedural.setModelVisible(model, !(quality.propModels && looks.has(model)));
    }
    procedural.setDensity(quality.vegetationDensity);
    for (const look of looks.values()) {
      look.group.visible = quality.propModels;
      for (const { mesh, sorted } of look.thinned) {
        mesh.count = keptCount(sorted, quality.vegetationDensity);
      }
    }
  };

  const build = (source: PropLayerAssets): Promise<void> => {
    const byModel = new Map<PropModel, number[]>();
    scene.props.forEach((prop, index) => {
      const list = byModel.get(prop.model) ?? [];
      list.push(index);
      byModel.set(prop.model, list);
    });
    const jobs: Promise<void>[] = [];
    for (const [model, indices] of byModel) {
      const visual = source.visuals.props[model];
      const builder = lookBuilder(model);
      if (!visual || !builder) continue;
      jobs.push(
        builder(model, indices, scene.props, heightAt, visual, source.registry).then(
          (look) => {
            if (!look) return;
            if (disposed) {
              disposeLook(look);
              return;
            }
            looks.set(model, look);
            group.add(look.group);
            apply();
          },
          // A broken template (the registry already logged the failed load): stay procedural.
          () => {},
        ),
      );
    }
    return Promise.all(jobs).then(() => undefined);
  };

  apply();
  return {
    group,
    setQuality(next) {
      quality = { propModels: next.propModels, vegetationDensity: next.vegetationDensity };
      if (quality.propModels && assets && !building) building = build(assets);
      apply();
    },
    settled() {
      return building ?? Promise.resolve();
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
