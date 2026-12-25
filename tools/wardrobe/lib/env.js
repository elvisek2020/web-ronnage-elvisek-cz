// Where the generator reads from, and the packages of the asset pipeline (this folder has no package.json of its own).
import { createRequire } from 'node:module';

/** Set once by `buildWardrobe` (index.js) before anything is built. */
export const folders = {
  /** Shipped models (`apps/client/public/game`): bodies and haircuts. */
  game: '',
  /** Unpacked CC0 parts: `outfits/`, `base/` (plain glTF, never inside the repository). */
  parts: '',
  /** The project's own painted sheets (`<name>.png`). */
  paintings: '',
};

/** Files that went into the piece being built (`parts:outfits/…`, `paintings:guild`): the sources of the manifest. */
let read = new Set();
export const reads = (kind, name) => read.add(`${kind}:${name}`);
/** What was read since the last call. */
export function takeReads() {
  const list = [...read].sort();
  read = new Set();
  return list;
}

// Not called `require`: the dependency check would look for the packages in this folder.
const load = createRequire(new URL('../../asset-pipeline/package.json', import.meta.url));
export const THREE = await import(load.resolve('three').replace(/three\.cjs$/, 'three.module.js'));
export const { NodeIO, Document } = load('@gltf-transform/core');
export const { ALL_EXTENSIONS, KHRMeshQuantization } = load('@gltf-transform/extensions');
export const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

let vipsModule;
/** wasm-vips, started once. Its workers keep Node alive: the command ends with process.exit(). */
export async function vips() {
  vipsModule ??= await load('wasm-vips')({ dynamicLibraries: [] });
  return vipsModule;
}
/** RGBA bytes of a square picture as WebP. */
export async function toWebp(rgba, size, options) {
  const v = await vips();
  const image = v.Image.newFromMemory(rgba, size, size, 4, 'uchar');
  return image.copy({ interpretation: 'srgb' }).writeToBuffer('.webp', options);
}
/** The simplifier of meshoptimizer: only thins out triangles while building, the files hold no compression. */
export async function simplifier() {
  const { MeshoptSimplifier } = await import(load.resolve('meshoptimizer'));
  await MeshoptSimplifier.ready;
  return MeshoptSimplifier;
}
