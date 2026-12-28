/**
 * Common document operations of the asset pipeline (docs/milestones/M4.3.md §4.2): attribute and
 * material clean-up, WebP textures, simplification, joins, quantisation, roles.
 */
import {
  type Document,
  type Material,
  type Mesh,
  type Node,
  type Primitive,
  type Texture,
} from '@gltf-transform/core';
import { EXTTextureWebP } from '@gltf-transform/extensions';
import {
  compactPrimitive,
  dedup,
  getBounds,
  join,
  joinPrimitives,
  prune,
  quantize,
  normals,
  simplify,
  unweld,
  weld,
} from '@gltf-transform/functions';
import type { MeshRole } from '@ronnage/content-schema';
import { MeshoptSimplifier } from 'meshoptimizer';
import { type ImageOptions, toWebp } from './image';

/** Vertex attributes the client uses (Lambert, skinning, vertex colours). */
const KEEP_ATTRIBUTES = new Set(['POSITION', 'NORMAL', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0']);

/** Remove unused attributes; `COLOR_0` survives only when `keepColors` and not all white. */
export function stripAttributes(doc: Document, keepColors: boolean): void {
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      for (const semantic of prim.listSemantics()) {
        if (KEEP_ATTRIBUTES.has(semantic)) continue;
        if (semantic === 'COLOR_0' && keepColors && !isAllWhite(prim)) continue;
        prim.setAttribute(semantic, null);
      }
      for (const target of prim.listTargets()) target.dispose();
    }
  }
}

function isAllWhite(prim: Primitive): boolean {
  const color = prim.getAttribute('COLOR_0');
  if (!color) return true;
  const el: number[] = [];
  for (let i = 0; i < color.getCount(); i++) {
    color.getElement(i, el);
    for (let k = 0; k < Math.min(3, el.length); k++) if ((el[k] ?? 1) < 0.99) return false;
  }
  return true;
}

/**
 * Lambert-ready materials: drop normal/ORM/emissive/occlusion maps and material extensions,
 * metallic 0, roughness 1. Base colour, alpha mode and double-sidedness stay.
 */
export function simplifyMaterials(doc: Document): void {
  for (const material of doc.getRoot().listMaterials()) {
    material
      .setNormalTexture(null)
      .setOcclusionTexture(null)
      .setEmissiveTexture(null)
      .setMetallicRoughnessTexture(null)
      .setEmissiveFactor([0, 0, 0])
      .setMetallicFactor(0)
      .setRoughnessFactor(1);
    for (const extension of material.listExtensions())
      material.setExtension(extension.extensionName, null);
  }
  for (const extension of doc.getRoot().listExtensionsUsed()) {
    if (extension.extensionName !== EXTTextureWebP.EXTENSION_NAME) extension.dispose();
  }
}

/** Replace a material's base colour texture image (e.g. a lighter skin variant). */
export function replaceImage(texture: Texture, image: Uint8Array, mimeType: string): void {
  texture.setImage(image).setMimeType(mimeType);
}

/**
 * Convert every remaining texture to WebP (`options` per texture, `null` drops the texture from
 * every material that uses it). Adds EXT_texture_webp when any texture remains.
 */
export async function webpTextures(
  doc: Document,
  options: (texture: Texture, materials: Material[]) => ImageOptions | null,
): Promise<void> {
  const root = doc.getRoot();
  const users = new Map<Texture, Material[]>();
  for (const material of root.listMaterials()) {
    const texture = material.getBaseColorTexture();
    if (!texture) continue;
    users.set(texture, [...(users.get(texture) ?? []), material]);
  }
  for (const texture of root.listTextures()) {
    // Made by src/fine-picture.ts.
    if (texture.getMimeType() === 'image/webp') continue;
    const materials = users.get(texture) ?? [];
    const image = texture.getImage();
    const opts = options(texture, materials);
    if (!opts || !image || image.byteLength === 0 || materials.length === 0) {
      for (const material of materials) material.setBaseColorTexture(null);
      texture.dispose();
      continue;
    }
    const processed = await toWebp(image, opts);
    texture
      .setImage(processed.data)
      .setMimeType('image/webp')
      .setURI('')
      .setName(texture.getName() || 'texture');
  }
  if (root.listTextures().length > 0) {
    doc.createExtension(EXTTextureWebP).setRequired(true);
  }
}

/**
 * Untextured primitives: move the material colour into COLOR_0 and share one white material, so
 * multi-colour models (weapons, creatures, ruins) join into a single draw call per node.
 * Alpha-blended or alpha-tested materials are left alone.
 */
export function bakeColorsToVertices(doc: Document): void {
  let shared: Material | undefined;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const material = prim.getMaterial();
      if (!material || material.getBaseColorTexture() || material.getAlphaMode() !== 'OPAQUE') {
        continue;
      }
      const position = prim.getAttribute('POSITION');
      if (!position) continue;
      const [r, g, b] = material.getBaseColorFactor();
      const existing = prim.getAttribute('COLOR_0');
      const count = position.getCount();
      const colors = new Float32Array(count * 3);
      const el: number[] = [];
      for (let i = 0; i < count; i++) {
        if (existing) existing.getElement(i, el);
        colors[i * 3] = r * (existing ? (el[0] ?? 1) : 1);
        colors[i * 3 + 1] = g * (existing ? (el[1] ?? 1) : 1);
        colors[i * 3 + 2] = b * (existing ? (el[2] ?? 1) : 1);
      }
      prim.setAttribute(
        'COLOR_0',
        doc.createAccessor().setType('VEC3').setArray(colors).setBuffer(position.getBuffer()),
      );
      shared ??= doc
        .createMaterial('vertex_color')
        .setBaseColorFactor([1, 1, 1, 1])
        .setMetallicFactor(0)
        .setRoughnessFactor(1)
        .setDoubleSided(material.getDoubleSided())
        .setExtras(material.getExtras());
      prim.setMaterial(shared);
    }
  }
}

/** Material names → colour factors (sRGB hex), e.g. FBX colours fixed by a recipe. */
export function overrideColors(doc: Document, colors: Readonly<Record<string, string>>): void {
  for (const material of doc.getRoot().listMaterials()) {
    const hex = colors[material.getName()] ?? colors['*'];
    if (hex === undefined) continue;
    const [r, g, b] = hexToLinear(hex);
    const alpha = material.getBaseColorFactor()[3] ?? 1;
    material.setBaseColorFactor([r, g, b, alpha]);
  }
}

/** `#rrggbb` (sRGB) → linear RGB (glTF colour factors are linear). */
export function hexToLinear(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.replace('#', ''), 16);
  const channel = (c: number): number => {
    const s = c / 255;
    return Number((s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4).toFixed(5));
  };
  return [channel((value >> 16) & 255), channel((value >> 8) & 255), channel(value & 255)];
}

/** Set the role on a mesh node (and its mesh/materials, so every three.js object carries it). */
export function setRole(node: Node, role: MeshRole): void {
  node.setExtras({ ...node.getExtras(), role });
  const mesh = node.getMesh();
  if (mesh) {
    mesh.setExtras({ ...mesh.getExtras(), role });
    for (const prim of mesh.listPrimitives()) {
      const material = prim.getMaterial();
      if (material) material.setExtras({ ...material.getExtras(), role });
    }
  }
}

/**
 * Merge the skinned mesh nodes of `nodes` that share a skin into one node per material
 * (outfit parts: one draw call per material instead of one per part).
 */
export function mergeSkinnedByMaterial(doc: Document, nodes: Node[], name: string): Node[] {
  const groups = new Map<
    string,
    { material: Material | null; prims: Primitive[]; skinNode: Node }
  >();
  for (const node of nodes) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    for (const prim of mesh.listPrimitives()) {
      const material = prim.getMaterial();
      const key = material ? material.getName() : '';
      const entry = groups.get(key) ?? { material, prims: [], skinNode: node };
      entry.prims.push(prim);
      groups.set(key, entry);
    }
  }
  const out: Node[] = [];
  const parent = nodes[0]?.getParentNode() ?? null;
  const scene = doc.getRoot().listScenes()[0];
  for (const [key, entry] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    unifyAttributes(doc, entry.prims);
    const joined = joinPrimitives(entry.prims);
    joined.setMaterial(entry.material);
    const mesh: Mesh = doc.createMesh(key ? `${name}_${key}` : name).addPrimitive(joined);
    const node = doc
      .createNode(key ? `${name}_${key}` : name)
      .setMesh(mesh)
      .setSkin(entry.skinNode.getSkin());
    if (parent) parent.addChild(node);
    else scene?.addChild(node);
    out.push(node);
  }
  for (const node of nodes) {
    const mesh = node.getMesh();
    node.dispose();
    mesh?.dispose();
  }
  return out;
}

/** Make primitives joinable: same attribute set and component types (float, u16 joints, …). */
function unifyAttributes(doc: Document, prims: Primitive[]): void {
  const common = new Set([...KEEP_ATTRIBUTES, 'COLOR_0']);
  for (const prim of prims) {
    for (const semantic of prim.listSemantics()) {
      if (!common.has(semantic)) prim.setAttribute(semantic, null);
    }
  }
  const present = [...common].filter((semantic) =>
    prims.every((prim) => prim.getAttribute(semantic)),
  );
  for (const prim of prims) {
    for (const semantic of prim.listSemantics()) {
      if (!present.includes(semantic)) prim.setAttribute(semantic, null);
    }
    for (const semantic of present) {
      const accessor = prim.getAttribute(semantic);
      if (!accessor) continue;
      const elementSize = accessor.getElementSize();
      const count = accessor.getCount();
      const el: number[] = [];
      let array: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>;
      if (semantic === 'JOINTS_0') {
        array = new Uint16Array(count * elementSize);
      } else {
        array = new Float32Array(count * elementSize);
      }
      for (let i = 0; i < count; i++) {
        accessor.getElement(i, el);
        for (let k = 0; k < elementSize; k++) array[i * elementSize + k] = el[k] ?? 0;
      }
      const next = doc
        .createAccessor()
        .setType(accessor.getType())
        .setArray(array)
        .setBuffer(accessor.getBuffer());
      prim.setAttribute(semantic, next);
    }
  }
}

export interface OptimizeOptions {
  /** meshoptimizer simplification target (fraction of indices kept); none when absent. */
  readonly simplifyRatio?: number;
  /** Max simplification error (fraction of the mesh extent). */
  readonly simplifyError?: number;
  /** Join compatible primitives of sibling static nodes. */
  readonly join?: boolean;
  /** Keep empty leaf nodes (skeleton joints, animation targets). */
  readonly keepLeaves?: boolean;
  /** Apply KHR_mesh_quantization (default true). */
  readonly quantize?: boolean;
  /**
   * Flat-shaded sources (one vertex per face corner): drop normals, weld by position/UV,
   * simplify to this ratio, then rebuild flat normals (faceted look kept, far fewer triangles).
   */
  readonly flatSimplify?: number;
  /** Max error of the flat simplification (fraction of the mesh extent). */
  readonly flatError?: number;
}

export async function optimize(doc: Document, options: OptimizeOptions = {}): Promise<void> {
  // UVs are useless without a texture (and block welding/simplification).
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      if (!prim.getMaterial()?.getBaseColorTexture()) prim.setAttribute('TEXCOORD_0', null);
    }
  }
  if (options.flatSimplify !== undefined) {
    for (const mesh of doc.getRoot().listMeshes()) {
      for (const prim of mesh.listPrimitives()) prim.setAttribute('NORMAL', null);
    }
    await MeshoptSimplifier.ready;
    await doc.transform(
      dedup(),
      prune({ keepAttributes: false }),
      join({ keepNamed: false }),
      weld(),
    );
    // Sloppy simplification: modelled bricks are separate closed boxes that the topology-preserving
    // simplifier cannot merge; the sloppy one clusters them into a faceted shell.
    for (const mesh of doc.getRoot().listMeshes()) {
      for (const prim of mesh.listPrimitives()) {
        sloppySimplify(prim, options.flatSimplify, options.flatError ?? 0.01);
      }
    }
    await doc.transform(unweld(), normals({ overwrite: true }));
  }
  await doc.transform(
    dedup(),
    prune({ keepLeaves: options.keepLeaves ?? false, keepAttributes: false }),
    weld(),
  );
  if (options.simplifyRatio !== undefined) {
    await MeshoptSimplifier.ready;
    await doc.transform(
      simplify({
        simplifier: MeshoptSimplifier,
        ratio: options.simplifyRatio,
        error: options.simplifyError ?? 0.002,
        lockBorder: false,
      }),
    );
  }
  if (options.join) await doc.transform(join({ keepNamed: false }));
  if (options.quantize ?? true) {
    await doc.transform(
      quantize({
        // The outfit tint mask stays a plain float (M4.3.1, ADR 0017 §8).
        pattern: /^(?!_TINT_MASK$).*$/,
        quantizePosition: 14,
        quantizeNormal: 10,
        quantizeTexcoord: 12,
        quantizeColor: 8,
        quantizeWeight: 8,
        quantizeGeneric: 12,
        normalizeWeights: true,
      }),
    );
  }
  await doc.transform(prune({ keepLeaves: options.keepLeaves ?? false, keepAttributes: false }));
}

function sloppySimplify(prim: Primitive, ratio: number, error: number): void {
  const position = prim.getAttribute('POSITION');
  const indices = prim.getIndices();
  if (!position || !indices) return;
  const positions = new Float32Array(position.getCount() * 3);
  const el: number[] = [];
  for (let i = 0; i < position.getCount(); i++) {
    position.getElement(i, el);
    positions.set([el[0] ?? 0, el[1] ?? 0, el[2] ?? 0], i * 3);
  }
  const source = new Uint32Array(indices.getCount());
  for (let i = 0; i < source.length; i++) source[i] = indices.getScalar(i);
  const target = Math.max(3, Math.floor((source.length * ratio) / 3) * 3);
  const [result] = MeshoptSimplifier.simplifySloppy(source, positions, 3, null, target, error);
  const IndexArray = position.getCount() > 65535 ? Uint32Array : Uint16Array;
  indices.setArray(new IndexArray(result));
  compactPrimitive(prim);
}

/**
 * Bounds of the posed scene: skinned vertices go through their joints (world × inverse bind)
 * like the renderer does, static meshes through their node's world matrix.
 */
export function posedBounds(doc: Document): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const el: number[] = [];
  const j: number[] = [];
  const w: number[] = [];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const skin = node.getSkin();
    const ibm = skin?.getInverseBindMatrices();
    const jointMatrices = skin
      ? skin
          .listJoints()
          .map((joint, index) =>
            mul4([...joint.getWorldMatrix()], ibm ? ibm.getElement(index, []) : identity4()),
          )
      : [];
    const nodeMatrix = [...node.getWorldMatrix()];
    for (const prim of mesh.listPrimitives()) {
      const position = prim.getAttribute('POSITION');
      const joints = prim.getAttribute('JOINTS_0');
      const weights = prim.getAttribute('WEIGHTS_0');
      if (!position) continue;
      for (let i = 0; i < position.getCount(); i++) {
        position.getElement(i, el);
        let m = nodeMatrix;
        if (skin && joints && weights) {
          joints.getElement(i, j);
          weights.getElement(i, w);
          m = new Array<number>(16).fill(0);
          for (let k = 0; k < 4; k++) {
            const jm = jointMatrices[j[k] ?? 0];
            if (!jm) continue;
            for (let z = 0; z < 16; z++) m[z] = (m[z] ?? 0) + (jm[z] ?? 0) * (w[k] ?? 0);
          }
        }
        for (let axis = 0; axis < 3; axis++) {
          const v =
            (m[axis] ?? 0) * (el[0] ?? 0) +
            (m[4 + axis] ?? 0) * (el[1] ?? 0) +
            (m[8 + axis] ?? 0) * (el[2] ?? 0) +
            (m[12 + axis] ?? 0);
          min[axis] = Math.min(min[axis] ?? v, v);
          max[axis] = Math.max(max[axis] ?? v, v);
        }
      }
    }
  }
  return { min, max };
}

function identity4(): number[] {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

function mul4(a: number[], b: number[]): number[] {
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += (a[k * 4 + r] ?? 0) * (b[c * 4 + k] ?? 0);
      out[c * 4 + r] = sum;
    }
  }
  return out;
}

/** World-space bounds of the scene. */
export function sceneBounds(doc: Document): { min: number[]; max: number[] } {
  const scene = doc.getRoot().listScenes()[0];
  if (!scene) throw new Error('document without scene');
  const bounds = getBounds(scene);
  return { min: [...bounds.min], max: [...bounds.max] };
}
