/**
 * Loads and caches shipped assets for the renderers (M4.3, docs/milestones/M4.3.md §7.2).
 * CONTRACT FINAL (designer), BODY = W3. Every caller keeps its procedural fallback (while loading,
 * on load errors and on the `low` preset).
 *
 * Rules for the implementation:
 * - one `GLTFLoader` (three/addons), no Draco/meshopt decoders (no extra wasm, CSP unchanged;
 *   ADR 0014); WebP textures via EXT_texture_webp (built into GLTFLoader);
 * - cache per asset id: one fetch + parse per page lifetime; concurrent calls share the promise;
 *   a missing or broken file is cached as failed (logged once with `console.warn('[assets] …')`,
 *   no retries); a failed download (network, 5xx) stays pending and is repeated (load-retry.ts);
 * - materials: `MeshStandardMaterial` → `MeshLambertMaterial` (copy `map`, `color`,
 *   `vertexColors`, `transparent`, `alphaTest`, `side`; flat look like the rest of the scene),
 *   `userData.role` (glTF node `extras.role`) is kept on the objects;
 * - textures: sRGB colour space, `RepeatWrapping`, mipmaps; `maxTexturePx` from the quality preset
 *   (downscale on load when an image is larger);
 * - templates are never added to a scene: callers clone them (`cloneModel`) and own the clone.
 *
 * Implementation notes (W3):
 * - Embedded GLB textures are decoded through `TextureLoader` (an `<img>` on a blob URL), never
 *   through `ImageBitmapLoader`: that one `fetch`es the blob URL, which `connect-src 'self'` of
 *   the CSP forbids, while `img-src` allows `blob:`.
 * - Every mesh of a template gets `userData.role` (its own, else the nearest ancestor's), so the
 *   role survives when a caller re-parents the mesh (character parts onto the body skeleton).
 * - Tests inject a fake loader through the internal `AssetRegistryInternals` fields.
 */
import type { AssetLoadGroup } from '@ronnage/content-schema';
import {
  type AnimationClip,
  Color,
  type Group,
  type Material,
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  type Object3D,
  RepeatWrapping,
  SkinnedMesh,
  SRGBColorSpace,
  Texture,
  TextureLoader,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { fitBody, fitClothes, type BodyFit } from '../figures/build/body-fit';
import { bodyParts } from '../figures/build/body-parts';
import type { RenderCatalog } from './catalog';
import { assetIdsOfGroup, assetUrl, renderCatalog } from './catalog';
import { classifyFailure, loadWithRetry, waitForRetry, type LoadFailure } from './load-retry';

/** A parsed GLB: template scene + its animation clips. */
export interface LoadedModel {
  readonly assetId: string;
  /** Template (do not add to a scene; `cloneModel` it). */
  readonly scene: Group;
  readonly animations: readonly AnimationClip[];
}

export interface AssetRegistry {
  /** The model of an `asset.*` id of kind `model` or `animations`. Rejects on unknown id or load error. */
  model(assetId: string): Promise<LoadedModel>;
  /** A texture asset (kind `texture`), shared (never dispose it yourself). Rejects on error. */
  texture(assetId: string): Promise<Texture>;
  /**
   * M6.5: a texture that is the atlas of GLB models (glTF UVs, edges clamped), shared like `texture`.
   * It may be larger than other textures: all clothes of a class share one picture.
   */
  atlas(assetId: string): Promise<Texture>;
  /** The model if it is already loaded (synchronous swap-in), else null. */
  peekModel(assetId: string): LoadedModel | null;
  /** M6.5: the atlas if it is already loaded, else null. */
  peekAtlas(assetId: string): Texture | null;
  /** The build of a body (option id of the slot `body`, docs/modules/client-figure.md), null = as its files are. */
  fit?(body: string): Promise<BodyFit | null>;
  /** Starts loading every asset of a group in the background (errors are swallowed and cached). */
  prefetch(group: AssetLoadGroup): void;
  /** Frees every cached geometry, material and texture (page teardown, tests). */
  dispose(): void;
}

export interface AssetRegistryOptions {
  /** Defaults to the baked catalog; null = nothing can load (every call rejects). */
  readonly catalog?: RenderCatalog | null;
  /** Largest texture edge in pixels (`RenderQuality.textureMaxPx`). */
  readonly maxTexturePx?: number;
}

/** What a loader returns for one URL (the subset of GLTFLoader's result the registry uses). */
export interface ParsedModel {
  readonly scene: Group;
  readonly animations: readonly AnimationClip[];
}

/**
 * Internal (tests and the shared registry): injectable loaders, the warning sink and a way to
 * change the texture limit later. Not part of the designer contract.
 */
export interface AssetRegistryInternals extends AssetRegistryOptions {
  readonly loadModel?: (url: string) => Promise<ParsedModel>;
  readonly loadTexture?: (url: string) => Promise<Texture>;
  readonly warn?: (message: string) => void;
  /** Read on every texture load (wins over `maxTexturePx`). */
  readonly maxTexturePxRef?: () => number;
  /** M4.15: why a load failed. Default: asks the server; with injected loaders every failure is final. */
  readonly classify?: (error: unknown, url: string) => Promise<LoadFailure>;
  readonly wait?: (ms: number) => Promise<void>;
}

/** Default texture limit when no preset is known (= the `high` preset). */
const DEFAULT_MAX_TEXTURE_PX = 1024;
/**
 * M6.5: an atlas may be this many times larger than the preset's texture limit: 2048 px on `high`, 1024 px
 * on `medium`. The general limit would blur the faces of plates and the embroidery of robes.
 */
export const ATLAS_LIMIT_FACTOR = 2;
/** The atlas covers a body seen at a slant from 17 m. */
const ATLAS_ANISOTROPY = 8;

// --- helpers (exported for tests) ---------------------------------------------------------------

/** Target size of an image edge pair under `maxPx` (keeps the aspect, powers of two stay). */
export function downscaledSize(
  width: number,
  height: number,
  maxPx: number,
): { width: number; height: number } | null {
  if (!(width > 0 && height > 0 && maxPx > 0)) return null;
  const largest = Math.max(width, height);
  if (largest <= maxPx) return null;
  const factor = maxPx / largest;
  return {
    width: Math.max(1, Math.round(width * factor)),
    height: Math.max(1, Math.round(height * factor)),
  };
}

interface SizedImage {
  width: number;
  height: number;
}

function isSizedImage(image: unknown): image is SizedImage & CanvasImageSource {
  return (
    typeof image === 'object' &&
    image !== null &&
    typeof (image as SizedImage).width === 'number' &&
    typeof (image as SizedImage).height === 'number'
  );
}

/** Replaces the image of `texture` by a smaller canvas copy when it exceeds `maxPx` (browser only). */
function limitTextureSize(texture: Texture, maxPx: number): void {
  const image: unknown = texture.image;
  if (!isSizedImage(image)) return;
  const size = downscaledSize(image.width, image.height, maxPx);
  if (!size || typeof document === 'undefined') return;
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (!context) return;
  context.drawImage(image, 0, 0, size.width, size.height);
  if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) image.close();
  texture.image = canvas;
  texture.needsUpdate = true;
}

/** Colour texture settings shared by every texture the registry hands out. */
function prepareTexture(texture: Texture, maxPx: number, repeat: boolean): void {
  texture.colorSpace = SRGBColorSpace;
  if (repeat) {
    texture.wrapS = RepeatWrapping;
    texture.wrapT = RepeatWrapping;
  }
  texture.generateMipmaps = true;
  limitTextureSize(texture, maxPx);
  texture.needsUpdate = true;
}

/** M6.5: an atlas of GLB models: glTF UVs start at the top left, cells must not wrap round the edge. */
function prepareAtlas(texture: Texture, maxPx: number): void {
  prepareTexture(texture, maxPx * ATLAS_LIMIT_FACTOR, false);
  texture.flipY = false;
  texture.anisotropy = ATLAS_ANISOTROPY;
}

/** Lambert copy of a PBR material (flat look of the scene; normal/ORM maps are dropped). */
export function toLambert(source: MeshStandardMaterial): MeshLambertMaterial {
  const target = new MeshLambertMaterial({
    name: source.name,
    color: source.color.clone(),
    map: source.map,
    vertexColors: source.vertexColors,
    transparent: source.transparent,
    opacity: source.opacity,
    alphaTest: source.alphaTest,
    side: source.side,
    emissive: source.emissive.clone(),
    emissiveMap: source.emissiveMap,
    emissiveIntensity: source.emissiveIntensity,
    depthWrite: source.depthWrite,
  });
  target.userData = { ...source.userData };
  // Heads and hair: `head-atlas.ts` puts the relief beside the paint (the material itself has no use for it).
  if (source.normalMap) target.userData.relief = source.normalMap;
  return target;
}

/** The node as a typed mesh, or null (three's `instanceof Mesh` narrows to `Mesh<any>`). */
function asMesh(node: Object3D): Mesh | null {
  return node instanceof Mesh ? (node as Mesh) : null;
}

function materialsOf(mesh: Mesh): Material[] {
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

/** Nearest `userData.role` on the object or its ancestors (inside the template). */
function inheritedRole(object: Object3D): string | undefined {
  for (let node: Object3D | null = object; node; node = node.parent) {
    const role: unknown = node.userData.role;
    if (typeof role === 'string') return role;
  }
  return undefined;
}

/**
 * Prepares a freshly parsed template: Standard → Lambert (one Lambert per source material),
 * texture settings, roles stamped on every mesh.
 */
export function prepareTemplate(scene: Group, maxTexturePx: number): void {
  const converted = new Map<Material, Material>();
  const textures = new Set<Texture>();
  const convert = (material: Material): Material => {
    let result = converted.get(material);
    if (!result) {
      result = material instanceof MeshStandardMaterial ? toLambert(material) : material;
      if (result !== material) material.dispose();
      converted.set(material, result);
      const map = (result as { map?: Texture | null }).map;
      if (map) textures.add(map);
    }
    return result;
  };
  scene.traverse((node) => {
    const mesh = asMesh(node);
    if (!mesh) return;
    const role = inheritedRole(mesh);
    if (role !== undefined) mesh.userData.role = role;
    mesh.material = Array.isArray(mesh.material)
      ? mesh.material.map(convert)
      : convert(mesh.material);
  });
  for (const texture of textures) prepareTexture(texture, maxTexturePx, false);
  for (const material of converted.values()) {
    const relief = reliefOf(material);
    if (relief) limitTextureSize(relief, maxTexturePx);
  }
}

/** The normal map a head or hair came with, null = none. */
export function reliefOf(material: Material): Texture | null {
  const relief: unknown = material.userData.relief;
  return relief instanceof Texture ? relief : null;
}

/** The models whose pictures the materials under `scene` use instead of own ones (`extras.paint`, docs/assets.md). */
function paintsOf(scene: Object3D): Map<string, MeshLambertMaterial[]> {
  const users = new Map<string, MeshLambertMaterial[]>();
  scene.traverse((node) => {
    for (const material of asMesh(node) ? materialsOf(node as Mesh) : []) {
      const paint: unknown = material.userData.paint;
      if (typeof paint !== 'string' || !(material instanceof MeshLambertMaterial)) continue;
      const known = users.get(paint) ?? [];
      if (!known.includes(material)) users.set(paint, [...known, material]);
    }
  });
  return users;
}

/** Gives the materials the pictures of the first material of `paint`. */
function borrowPictures(materials: readonly MeshLambertMaterial[], paint: Object3D): void {
  let from: MeshLambertMaterial | undefined;
  paint.traverse((node) => {
    const material = asMesh(node) && materialsOf(node as Mesh)[0];
    if (material instanceof MeshLambertMaterial) from ??= material;
  });
  for (const material of materials) {
    material.map = from?.map ?? null;
    material.userData.relief = from ? reliefOf(from) : null;
    material.needsUpdate = true;
  }
}

/** Disposes every geometry, material and texture under `scene`. */
function disposeTree(scene: Object3D): void {
  const seen = new Set<object>();
  scene.traverse((node) => {
    const mesh = asMesh(node);
    if (!mesh) return;
    if (!seen.has(mesh.geometry)) {
      seen.add(mesh.geometry);
      mesh.geometry.dispose();
    }
    for (const material of materialsOf(mesh)) {
      if (seen.has(material)) continue;
      seen.add(material);
      const map = (material as { map?: Texture | null }).map;
      if (map && !seen.has(map)) {
        seen.add(map);
        map.dispose();
      }
      reliefOf(material)?.dispose();
      material.dispose();
    }
  });
}

function defaultLoadModel(): (url: string) => Promise<ParsedModel> {
  let loader: GLTFLoader | null = null;
  return (url) => {
    if (!loader) {
      loader = new GLTFLoader();
      // Decode embedded images with <img> on blob URLs (CSP `img-src blob:`), never `fetch`.
      loader.register((parser) => {
        const textureLoader = new TextureLoader(parser.options.manager);
        textureLoader.setCrossOrigin(parser.options.crossOrigin);
        (parser as unknown as { textureLoader: TextureLoader }).textureLoader = textureLoader;
        return { name: 'ronnage_img_textures' };
      });
    }
    return loader.loadAsync(url);
  };
}

function defaultLoadTexture(url: string): Promise<Texture> {
  return new TextureLoader().loadAsync(url);
}

/** Creates a registry over a catalog (the shared one serves the whole page). */
export function createAssetRegistry(options: AssetRegistryOptions = {}): AssetRegistry {
  const internals = options as AssetRegistryInternals;
  const catalog = options.catalog === undefined ? renderCatalog() : options.catalog;
  const loadModel = internals.loadModel ?? defaultLoadModel();
  const loadTexture = internals.loadTexture ?? defaultLoadTexture;
  // eslint-disable-next-line no-console -- one line per failed asset (spec §7.2)
  const warn = internals.warn ?? ((message: string) => console.warn(message));
  const maxPx = (): number =>
    internals.maxTexturePxRef?.() ?? options.maxTexturePx ?? DEFAULT_MAX_TEXTURE_PX;

  const models = new Map<string, Promise<LoadedModel>>();
  const loadedModels = new Map<string, LoadedModel>();
  const textures = new Map<string, Promise<Texture>>();
  const loadedTextures = new Map<string, Texture>();
  const atlases = new Map<string, Promise<Texture>>();
  const loadedAtlases = new Map<string, Texture>();
  /** Bodies with a build and the clothes made for them get it as they come in. */
  const parts = bodyParts(catalog);
  const fits = new Map<string, BodyFit>();
  let generation = 0;

  const injected = internals.loadModel !== undefined || internals.loadTexture !== undefined;
  const classify =
    internals.classify ?? (injected ? () => Promise.resolve<LoadFailure>('gone') : classifyFailure);
  /** One load; a failed download is repeated until the registry is disposed. */
  const fetchAsset = <T>(url: string, load: (url: string) => Promise<T>): Promise<T> => {
    const started = generation;
    return loadWithRetry(url, load, {
      classify,
      wait: internals.wait ?? waitForRetry,
      wanted: () => started === generation,
    });
  };

  const fail = (assetId: string, reason: unknown): Error => {
    const message = reason instanceof Error ? reason.message : String(reason);
    warn(`[assets] ${assetId} failed to load: ${message}`);
    return reason instanceof Error ? reason : new Error(message);
  };

  const urlOf = (assetId: string, kinds: readonly string[]): string => {
    if (!catalog) throw new Error('no render catalog');
    const entry = Object.hasOwn(catalog.assets, assetId) ? catalog.assets[assetId] : undefined;
    if (!entry) throw new Error('unknown asset id');
    if (!kinds.includes(entry.kind)) throw new Error(`asset of kind ${entry.kind}`);
    const url = assetUrl(catalog, assetId);
    if (url === null) throw new Error('unknown asset id');
    return url;
  };

  const startModel = (assetId: string): Promise<LoadedModel> => {
    const started = generation;
    let promise: Promise<LoadedModel>;
    try {
      const url = urlOf(assetId, ['model', 'animations']);
      promise = fetchAsset(url, loadModel).then(async (parsed) => {
        prepareTemplate(parsed.scene, maxPx());
        for (const [paint, materials] of paintsOf(parsed.scene)) {
          // Without its pictures hair still has a colour.
          const lent = await model(paint).catch(() => null);
          if (lent) borrowPictures(materials, lent.scene);
        }
        const part = parts.of(assetId);
        if (part?.kind === 'body') fits.set(part.body, fitBody(parsed.scene, part.figure));
        else if (part) {
          const worn = await fit(part.body);
          if (worn) fitClothes(parsed.scene, worn);
        }
        parsed.scene.updateMatrixWorld(true);
        const loaded: LoadedModel = {
          assetId,
          scene: parsed.scene,
          animations: parsed.animations,
        };
        if (started === generation) loadedModels.set(assetId, loaded);
        else disposeTree(parsed.scene);
        return loaded;
      });
    } catch (error) {
      promise = Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    const cached = promise.catch((error: unknown) => {
      throw fail(assetId, error);
    });
    // The cached promise may never be awaited (prefetch): keep it from reporting unhandled.
    cached.catch(() => {});
    return cached;
  };

  const startTexture = (
    assetId: string,
    prepare: (texture: Texture) => void,
    loaded: Map<string, Texture>,
  ): Promise<Texture> => {
    const started = generation;
    let promise: Promise<Texture>;
    try {
      const url = urlOf(assetId, ['texture']);
      promise = fetchAsset(url, loadTexture).then((texture) => {
        prepare(texture);
        if (started === generation) loaded.set(assetId, texture);
        else texture.dispose();
        return texture;
      });
    } catch (error) {
      promise = Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    const cached = promise.catch((error: unknown) => {
      throw fail(assetId, error);
    });
    cached.catch(() => {});
    return cached;
  };

  const model = (assetId: string): Promise<LoadedModel> => {
    let promise = models.get(assetId);
    if (!promise) {
      promise = startModel(assetId);
      models.set(assetId, promise);
    }
    return promise;
  };

  /** Any file of the body will do: they share one rest pose. */
  const fit = async (body: string): Promise<BodyFit | null> => {
    const files = parts.filesOf(body);
    const file = files.find((id) => models.has(id)) ?? files[0];
    if (file === undefined) return null;
    await model(file);
    return fits.get(body) ?? null;
  };

  return {
    model,
    fit,
    texture(assetId) {
      let promise = textures.get(assetId);
      if (!promise) {
        promise = startTexture(
          assetId,
          (texture) => prepareTexture(texture, maxPx(), true),
          loadedTextures,
        );
        textures.set(assetId, promise);
      }
      return promise;
    },
    atlas(assetId) {
      let promise = atlases.get(assetId);
      if (!promise) {
        promise = startTexture(assetId, (texture) => prepareAtlas(texture, maxPx()), loadedAtlases);
        atlases.set(assetId, promise);
      }
      return promise;
    },
    peekModel(assetId) {
      return loadedModels.get(assetId) ?? null;
    },
    peekAtlas(assetId) {
      return loadedAtlases.get(assetId) ?? null;
    },
    prefetch(group) {
      if (!catalog) return;
      for (const assetId of assetIdsOfGroup(catalog, group)) {
        const kind = catalog.assets[assetId]?.kind;
        if (kind === 'model' || kind === 'animations') this.model(assetId).catch(() => {});
        else if (kind === 'texture') this.texture(assetId).catch(() => {});
      }
    },
    dispose() {
      generation += 1;
      for (const loaded of loadedModels.values()) disposeTree(loaded.scene);
      for (const texture of loadedTextures.values()) texture.dispose();
      for (const texture of loadedAtlases.values()) texture.dispose();
      models.clear();
      loadedModels.clear();
      textures.clear();
      loadedTextures.clear();
      atlases.clear();
      loadedAtlases.clear();
      fits.clear();
    },
  };
}

let shared: AssetRegistry | null = null;
let sharedMaxTexturePx = DEFAULT_MAX_TEXTURE_PX;

/**
 * The page-wide registry over the baked catalog (shared by the world view and the lobby preview:
 * CPU-side assets are loaded once; every WebGL renderer uploads its own copy).
 */
export function sharedAssetRegistry(): AssetRegistry {
  const options: AssetRegistryInternals = {
    catalog: renderCatalog(),
    maxTexturePxRef: () => sharedMaxTexturePx,
  };
  shared ??= createAssetRegistry(options);
  return shared;
}

/**
 * Texture limit of the shared registry (`RenderQuality.textureMaxPx`); applies to textures loaded
 * from now on (already loaded ones keep their size until the next page load).
 */
export function setSharedTextureMaxPx(px: number): void {
  if (Number.isFinite(px) && px > 0) sharedMaxTexturePx = px;
}

/**
 * A clone of a model's template that the caller owns: `SkeletonUtils.clone` for skinned meshes
 * (bones re-bound to the clone), geometries and textures shared, materials cloned so per-figure
 * tint, hit flash and fade never leak into other figures. Meshes that share a material in the
 * template share one clone. Dispose only the materials (`disposeClone`).
 */
export function cloneModel(model: LoadedModel): Group {
  const copy = cloneSkeleton(model.scene) as Group;
  const cloned = new Map<Material, Material>();
  const cloneMaterial = (material: Material): Material => {
    let result = cloned.get(material);
    if (!result) {
      result = material.clone();
      result.userData = { ...material.userData, baseColor: colorOf(material) };
      cloned.set(material, result);
    }
    return result;
  };
  copy.traverse((node) => {
    const mesh = asMesh(node);
    if (!mesh) return;
    mesh.userData = { ...mesh.userData };
    mesh.material = Array.isArray(mesh.material)
      ? mesh.material.map(cloneMaterial)
      : cloneMaterial(mesh.material);
  });
  return copy;
}

function colorOf(material: Material): string | undefined {
  const color = (material as { color?: Color }).color;
  return color instanceof Color ? `#${color.getHexString()}` : undefined;
}

/**
 * Disposes what a `cloneModel` result has for itself: its materials and the bone textures of its skeletons
 * (geometries and other textures are shared).
 */
export function disposeClone(root: Object3D): void {
  const seen = new Set<Material>();
  root.traverse((node) => {
    const mesh = asMesh(node);
    if (!mesh) return;
    if (mesh instanceof SkinnedMesh) mesh.skeleton.dispose();
    for (const material of materialsOf(mesh)) {
      if (seen.has(material)) continue;
      seen.add(material);
      material.dispose();
    }
  });
}
