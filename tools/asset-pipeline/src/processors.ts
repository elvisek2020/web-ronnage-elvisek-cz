/**
 * Recipe processors: one pack source → one shipped file (docs/milestones/M4.3.md §4.2). Every
 * processor is deterministic for equal input bytes and recipe options.
 */
import {
  type Animation,
  type Accessor,
  type Document,
  type Mesh,
  type Node,
  type mat4,
} from '@gltf-transform/core';
import { copyToDocument, resample, transformPrimitive } from '@gltf-transform/functions';
import type * as THREE from 'three';
import { Group } from 'three';
import type { PackSource } from './archive';
import { readGltf, writeGlb } from './gltf-io';
import {
  bakeColorsToVertices,
  hexToLinear,
  mergeSkinnedByMaterial,
  optimize,
  overrideColors,
  posedBounds,
  sceneBounds,
  setRole,
  simplifyMaterials,
  stripAttributes,
  webpTextures,
} from './gltf-ops';
import { toWebp } from './image';
import { identity, type Mat4, multiply, rotationXYZ, scaling, translation } from './matrix';
import type { MeshRole } from '@ronnage/content-schema';
import type { ProcessOf, TextureRecipe } from './recipes';
import { insetAlongNormals, keepTrianglesByJoints } from './skin-filter';
import { parseFbx, parseObj, threeToDocument } from './three-convert';

export interface ProcessResult {
  readonly bytes: Uint8Array;
  /** Animation clip names inside the file (model/animations). */
  readonly clips?: readonly string[];
}

function imageOptions(t: TextureRecipe) {
  return {
    maxPx: t.px,
    quality: t.quality,
    desaturate: t.desaturate,
    ...(t.target_mean !== undefined ? { targetMean: t.target_mean } : {}),
    lossless: t.lossless,
  };
}

/** Dispose an animation with its channels and samplers (orphan samplers would keep accessors). */
function disposeAnimation(animation: Animation): void {
  for (const channel of animation.listChannels()) channel.dispose();
  for (const sampler of animation.listSamplers()) sampler.dispose();
  animation.dispose();
}

function meshNodes(doc: Document): Node[] {
  return doc
    .getRoot()
    .listNodes()
    .filter((node) => node.getMesh() !== null);
}

/** Sorted clip names of a document. */
function clipNames(doc: Document): string[] {
  return doc
    .getRoot()
    .listAnimations()
    .map((a) => a.getName())
    .sort();
}

// ---------------------------------------------------------------------------------------------
// Characters

export async function processBody(
  source: PackSource,
  p: ProcessOf<'body'>,
): Promise<ProcessResult> {
  const doc = await readGltf(source, p.source);
  const root = doc.getRoot();
  for (const animation of root.listAnimations()) disposeAnimation(animation);
  stripAttributes(doc, false);
  simplifyMaterials(doc);
  const skinImage = new Uint8Array(await source.read(p.skin_texture));
  const keep = new Set(p.keep_joints);
  for (const node of meshNodes(doc)) {
    const mesh = node.getMesh();
    const skin = node.getSkin();
    if (!mesh || !skin) continue;
    const name = node.getName().toLowerCase();
    if (name.includes('eyebrow')) {
      setRole(node, 'hair');
      for (const prim of mesh.listPrimitives()) {
        const material = prim.getMaterial();
        if (!material) continue;
        material.setBaseColorTexture(null);
        const g = p.eyebrow_grey;
        material.setBaseColorFactor([g, g, g, 1]).setName('eyebrows');
      }
    } else if (name.includes('eye')) {
      setRole(node, 'eyes');
    } else {
      setRole(node, 'skin');
      for (const prim of mesh.listPrimitives()) {
        keepTrianglesByJoints(prim, skin, keep);
        const texture = prim.getMaterial()?.getBaseColorTexture();
        if (texture) texture.setImage(skinImage).setMimeType('image/png');
        prim.getMaterial()?.setName('skin');
      }
    }
  }
  await webpTextures(doc, (_texture, materials) => {
    const roles = materials.map((m) => (m.getExtras() as { role?: string }).role);
    if (roles.includes('eyes')) return imageOptions(p.eyes);
    return imageOptions(p.skin);
  });
  await optimize(doc, {
    keepLeaves: true,
    ...(p.simplify !== undefined ? { simplifyRatio: p.simplify } : {}),
  });
  return { bytes: await writeGlb(doc) };
}

/** Opens another pack (cached by the build). */
export type SourceResolver = (packId: string) => Promise<PackSource>;

export async function processPart(
  source: PackSource,
  p: ProcessOf<'part'>,
  resolve: SourceResolver,
): Promise<ProcessResult> {
  const doc = await readGltf(source, p.source);
  for (const animation of doc.getRoot().listAnimations()) disposeAnimation(animation);
  stripAttributes(doc, false);
  simplifyMaterials(doc);
  const exclude = p.exclude.map((pattern) => new RegExp(pattern));
  const rules = p.roles.map((rule) => ({ re: new RegExp(rule.match), role: rule.role }));
  const byRole = new Map<MeshRole, Node[]>();
  const grey = srgbToLinear(p.skin_grey);
  for (const node of meshNodes(doc)) {
    const name = node.getName();
    if (exclude.some((re) => re.test(name))) {
      const mesh = node.getMesh();
      node.dispose();
      mesh?.dispose();
      continue;
    }
    const role = rules.find((rule) => rule.re.test(name))?.role ?? p.role;
    if (role === 'skin') {
      // Own material (the outfit atlas would carry the painted skin colour into the tint).
      const mesh = node.getMesh();
      for (const prim of mesh?.listPrimitives() ?? []) {
        const material = doc
          .createMaterial('skin_plain')
          .setBaseColorFactor([grey, grey, grey, 1])
          .setMetallicFactor(0)
          .setRoughnessFactor(1);
        prim.setMaterial(material);
      }
    }
    setRole(node, role);
    byRole.set(role, [...(byRole.get(role) ?? []), node]);
  }
  if (p.merge) {
    for (const [role, nodes] of [...byRole].sort(([a], [b]) => a.localeCompare(b))) {
      if (nodes.length < 2 || nodes.some((node) => !node.getSkin())) continue;
      for (const merged of mergeSkinnedByMaterial(doc, nodes, role)) setRole(merged, role);
    }
  }
  if (p.body_skin) await addBodySkin(doc, await resolve(p.body_skin.pack), p.body_skin);
  await webpTextures(doc, (_texture, materials) =>
    materials.some((m) => m.getName() === 'skin') && p.body_skin
      ? imageOptions(p.body_skin.skin)
      : imageOptions(p.texture),
  );
  await optimize(doc, {
    keepLeaves: true,
    simplifyError: p.simplify_error,
    ...(p.simplify !== undefined ? { simplifyRatio: p.simplify } : {}),
  });
  return { bytes: await writeGlb(doc) };
}

function srgbToLinear(value: number): number {
  const s = value / 255;
  return Number((s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4).toFixed(5));
}

/**
 * Copy the bare-skin piece of the base body into a part: the body primitive filtered by joints,
 * bound to the part's own joint nodes (matched by name) through a second skin that keeps the
 * body's inverse bind matrices.
 */
async function addBodySkin(
  doc: Document,
  source: PackSource,
  spec: NonNullable<ProcessOf<'part'>['body_skin']>,
): Promise<void> {
  const bodyDoc = await readGltf(source, spec.source);
  stripAttributes(bodyDoc, false);
  simplifyMaterials(bodyDoc);
  const bodyNode = meshNodes(bodyDoc).find(
    (node) => node.getSkin() && !/eye/i.test(node.getName()),
  );
  const bodySkin = bodyNode?.getSkin();
  const bodyMesh = bodyNode?.getMesh();
  const ibm = bodySkin?.getInverseBindMatrices();
  if (!bodyNode || !bodySkin || !bodyMesh || !ibm) throw new Error(`${spec.source}: no body mesh`);
  const skinImage = new Uint8Array(await source.read(spec.skin_texture));
  const keep = new Set(spec.keep_joints);
  for (const prim of bodyMesh.listPrimitives()) {
    keepTrianglesByJoints(prim, bodySkin, keep, spec.min_y);
    insetAlongNormals(prim, spec.inset_m);
    prim.getMaterial()?.setName('skin');
    prim.getMaterial()?.getBaseColorTexture()?.setImage(skinImage).setMimeType('image/png');
  }
  const copied = copyToDocument(doc, bodyDoc, [bodyMesh, ibm]);
  const mesh = copied.get(bodyMesh) as Mesh;
  const ibmCopy = copied.get(ibm) as Accessor;
  const partSkin = doc.getRoot().listSkins()[0];
  if (!partSkin) throw new Error('part without skin');
  const joints = new Map(partSkin.listJoints().map((joint) => [joint.getName(), joint]));
  const skin = doc.createSkin('body_skin').setInverseBindMatrices(ibmCopy);
  for (const joint of bodySkin.listJoints()) {
    const target = joints.get(joint.getName());
    if (!target) throw new Error(`part skeleton lacks joint ${joint.getName()}`);
    skin.addJoint(target);
  }
  const node = doc.createNode('body_skin').setMesh(mesh.setName('body_skin')).setSkin(skin);
  const scene = doc.getRoot().listScenes()[0];
  const anchor = meshNodes(doc)
    .find((n) => n !== node)
    ?.getParentNode();
  if (anchor) anchor.addChild(node);
  else scene?.addChild(node);
  setRole(node, 'skin');
}

// ---------------------------------------------------------------------------------------------
// Animations

/** Remove linear x/z drift of a translation track (loops end where they start). */
function removeDrift(values: Float32Array, times: Float32Array): void {
  const n = times.length;
  if (n < 2) return;
  const t0 = times[0] ?? 0;
  const span = (times[n - 1] ?? 0) - t0;
  if (span <= 0) return;
  for (const axis of [0, 2]) {
    const start = values[axis] ?? 0;
    const drift = (values[(n - 1) * 3 + axis] ?? 0) - start;
    if (Math.abs(drift) < 1e-4) continue;
    for (let i = 0; i < n; i++) {
      const f = ((times[i] ?? 0) - t0) / span;
      values[i * 3 + axis] = (values[i * 3 + axis] ?? 0) - drift * f;
    }
  }
}

function isConstant(values: ArrayLike<number>, size: number, epsilon: number): boolean {
  for (let i = size; i < values.length; i++) {
    if (Math.abs((values[i] ?? 0) - (values[i % size] ?? 0)) > epsilon) return false;
  }
  return true;
}

/**
 * Drop channels that hold their target node at its rest value for the whole clip (the mixer
 * restores the rest pose for untouched bones), which shrinks the JSON of clip libraries.
 */
function dropRestChannels(
  doc: Document,
  keepJoints: ReadonlySet<string> = new Set(),
  epsilon = 1e-3,
): void {
  for (const animation of doc.getRoot().listAnimations()) {
    for (const channel of animation.listChannels()) {
      const node = channel.getTargetNode();
      if (node && keepJoints.has(node.getName())) continue;
      const sampler = channel.getSampler();
      const values = sampler?.getOutput()?.getArray();
      const path = channel.getTargetPath();
      if (!node || !sampler || !values || path === 'weights' || path === null) continue;
      const rest: number[] =
        path === 'rotation'
          ? [...node.getRotation()]
          : path === 'translation'
            ? [...node.getTranslation()]
            : [...node.getScale()];
      const size = rest.length;
      let same = true;
      for (let i = 0; i < values.length && same; i += size) {
        if (path === 'rotation') {
          let dot = 0;
          for (let k = 0; k < 4; k++) dot += (values[i + k] ?? 0) * (rest[k] ?? 0);
          same = Math.abs(Math.abs(dot) - 1) < epsilon;
        } else {
          for (let k = 0; k < size; k++) {
            if (Math.abs((values[i + k] ?? 0) - (rest[k] ?? 0)) > epsilon) same = false;
          }
        }
      }
      if (same) {
        channel.dispose();
        sampler.dispose();
      }
    }
  }
}

/** Rotation outputs → normalised int16 (glTF core allows it for rotation samplers). */
function quantizeRotations(doc: Document): void {
  for (const animation of doc.getRoot().listAnimations()) {
    for (const channel of animation.listChannels()) {
      if (channel.getTargetPath() !== 'rotation') continue;
      const sampler = channel.getSampler();
      const output = sampler?.getOutput();
      const array = output?.getArray();
      if (!sampler || !output || !(array instanceof Float32Array)) continue;
      const shorts = new Int16Array(array.length);
      for (let i = 0; i < array.length; i++) {
        shorts[i] = Math.round(Math.max(-1, Math.min(1, array[i] ?? 0)) * 32767);
      }
      const next = doc
        .createAccessor()
        .setType('VEC4')
        .setArray(shorts)
        .setNormalized(true)
        .setBuffer(output.getBuffer());
      sampler.setOutput(next);
    }
  }
}

function trimAnimation(
  animation: Animation,
  translationJoints: ReadonlySet<string>,
  loop: boolean,
) {
  for (const channel of animation.listChannels()) {
    const node = channel.getTargetNode();
    const sampler = channel.getSampler();
    const path = channel.getTargetPath();
    const output = sampler?.getOutput();
    const input = sampler?.getInput();
    const values = output?.getArray();
    if (!node || !sampler || !output || !input || !values) {
      channel.dispose();
      sampler?.dispose();
      continue;
    }
    if (path === 'scale' && isConstant(values, 3, 1e-4)) {
      channel.dispose();
      sampler.dispose();
      continue;
    }
    if (path === 'translation') {
      if (!translationJoints.has(node.getName())) {
        channel.dispose();
        sampler.dispose();
        continue;
      }
      if (loop && values instanceof Float32Array && node.getName() !== 'root') {
        const times = input.getArray();
        if (times instanceof Float32Array) removeDrift(values, times);
      }
    }
    if (path === 'weights') {
      channel.dispose();
      sampler.dispose();
    }
  }
}

export async function processAnimations(
  source: PackSource,
  p: ProcessOf<'animations'>,
): Promise<ProcessResult> {
  const doc = await readGltf(source, p.source);
  const root = doc.getRoot();
  const keep = new Set(p.clips);
  const found = new Set(root.listAnimations().map((a) => a.getName()));
  const missing = p.clips.filter((clip) => !found.has(clip));
  if (missing.length > 0) throw new Error(`clips not in ${p.source}: ${missing.join(', ')}`);
  for (const animation of root.listAnimations()) {
    if (!keep.has(animation.getName())) disposeAnimation(animation);
  }
  // Skeleton only: no meshes, no skins, no materials.
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (mesh) {
      node.setMesh(null).setSkin(null);
      mesh.dispose();
      if (node.listChildren().length === 0) node.dispose();
    }
  }
  for (const skin of root.listSkins()) skin.dispose();
  for (const material of root.listMaterials()) material.dispose();
  for (const texture of root.listTextures()) texture.dispose();
  const translationJoints = new Set(p.translation_joints);
  for (const animation of root.listAnimations()) {
    trimAnimation(animation, translationJoints, animation.getName().endsWith('_Loop'));
  }
  await doc.transform(resample({ tolerance: p.tolerance }));
  dropRestChannels(doc, new Set(p.keep_rest_channels));
  quantizeRotations(doc);
  simplifyMaterials(doc);
  await optimize(doc, { keepLeaves: true, quantize: false });
  return { bytes: await writeGlb(doc), clips: clipNames(doc) };
}

// ---------------------------------------------------------------------------------------------
// Static models (gear, nature, town props, structures)

/** Bake every node transform into its mesh, so all mesh nodes sit at the scene root. */
function bakeTransforms(doc: Document, extra: Mat4): void {
  const scene = doc.getRoot().listScenes()[0];
  if (!scene) throw new Error('document without scene');
  const nodes = meshNodes(doc);
  // Pass 1: instanced meshes get deep copies (primitives and accessors) while still pristine,
  // so a transform never applies twice.
  const seen = new Set<Mesh>();
  for (const node of nodes) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    if (!seen.has(mesh)) {
      seen.add(mesh);
      continue;
    }
    const copy = doc.createMesh(mesh.getName());
    for (const prim of mesh.listPrimitives()) {
      const clone = prim.clone();
      for (const semantic of clone.listSemantics()) {
        const accessor = clone.getAttribute(semantic);
        if (accessor) clone.setAttribute(semantic, accessor.clone());
      }
      const indices = clone.getIndices();
      if (indices) clone.setIndices(indices.clone());
      copy.addPrimitive(clone);
    }
    node.setMesh(copy);
  }
  // Primitives sharing attribute accessors (exporter output for multi-material geometry) get
  // their own copies, so each vertex is transformed exactly once.
  const users = new Set<Accessor>();
  for (const node of nodes) {
    for (const prim of node.getMesh()?.listPrimitives() ?? []) {
      for (const semantic of prim.listSemantics()) {
        const accessor = prim.getAttribute(semantic);
        if (!accessor) continue;
        if (users.has(accessor)) prim.setAttribute(semantic, accessor.clone());
        else users.add(accessor);
      }
    }
  }
  // Pass 2: bake world matrices and move every mesh to a flat node at the scene root.
  for (const node of nodes) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const world = multiply(extra, [...node.getWorldMatrix()]);
    for (const prim of mesh.listPrimitives()) transformPrimitive(prim, world as unknown as mat4);
    const flat = doc.createNode(node.getName()).setMesh(mesh).setExtras(node.getExtras());
    scene.addChild(flat);
    node.setMesh(null);
  }
  // Former parents are now empty and removed by prune.
}

function originOffset(
  axis: 'keep' | 'min' | 'center' | 'max' | number,
  min: number,
  max: number,
): number {
  if (axis === 'keep') return 0;
  if (axis === 'min') return -min;
  if (axis === 'max') return -max;
  if (axis === 'center') return -(min + max) / 2;
  return -(min + (max - min) * axis);
}

/** Apply scale/rotation/fit/origin of a static recipe by baking into vertices. */
function placeStatic(
  doc: Document,
  p: Pick<ProcessOf<'static'>, 'scale' | 'rotate_deg' | 'height_m' | 'length_m' | 'origin'>,
): void {
  bakeTransforms(doc, multiply(rotationXYZ(...p.rotate_deg), scaling(p.scale)));
  let bounds = sceneBounds(doc);
  const size = [0, 1, 2].map((k) => (bounds.max[k] ?? 0) - (bounds.min[k] ?? 0));
  let fit = 1;
  if (p.height_m !== undefined) fit = p.height_m / (size[1] || 1);
  if (p.length_m !== undefined) fit = p.length_m / (Math.max(...size) || 1);
  if (fit !== 1) {
    for (const node of meshNodes(doc)) {
      for (const prim of node.getMesh()?.listPrimitives() ?? []) {
        transformPrimitive(prim, scaling(fit) as unknown as mat4);
      }
    }
    bounds = sceneBounds(doc);
  }
  const offset = translation(
    originOffset(p.origin.x, bounds.min[0] ?? 0, bounds.max[0] ?? 0),
    originOffset(p.origin.y, bounds.min[1] ?? 0, bounds.max[1] ?? 0),
    originOffset(p.origin.z, bounds.min[2] ?? 0, bounds.max[2] ?? 0),
  );
  for (const node of meshNodes(doc)) {
    for (const prim of node.getMesh()?.listPrimitives() ?? []) {
      transformPrimitive(prim, offset as unknown as mat4);
    }
  }
}

function dropMaterials(doc: Document, names: readonly string[]): void {
  if (names.length === 0) return;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const name = prim.getMaterial()?.getName();
      if (name !== undefined && names.includes(name)) {
        mesh.removePrimitive(prim);
        prim.dispose();
      }
    }
  }
}

async function loadStaticSource(
  source: PackSource,
  path: string,
  mtl: string | undefined,
): Promise<Document> {
  const lower = path.toLowerCase();
  if (lower.endsWith('.gltf') || lower.endsWith('.glb')) return readGltf(source, path);
  if (lower.endsWith('.obj')) {
    const text = (await source.read(path)).toString('utf8');
    const mtlText = mtl ? (await source.read(mtl)).toString('utf8') : undefined;
    return threeToDocument(parseObj(text, mtlText));
  }
  if (lower.endsWith('.fbx')) {
    const group = parseFbx(new Uint8Array(await source.read(path)));
    return threeToDocument(group);
  }
  throw new Error(`unsupported model format: ${path}`);
}

export async function processStatic(
  source: PackSource,
  p: ProcessOf<'static'>,
): Promise<ProcessResult> {
  const doc = await loadStaticSource(source, p.source, p.mtl);
  for (const animation of doc.getRoot().listAnimations()) disposeAnimation(animation);
  for (const skin of doc.getRoot().listSkins()) skin.dispose();
  dropMaterials(doc, p.drop_materials);
  stripAttributes(doc, p.keep_colors);
  simplifyMaterials(doc);
  overrideColors(doc, p.colors);
  if (p.vertex_colors) bakeColorsToVertices(doc);
  placeStatic(doc, p);
  if (p.role) for (const node of meshNodes(doc)) setRole(node, p.role);
  const texture = p.texture;
  await webpTextures(doc, () => (texture ? imageOptions(texture) : null));
  await optimize(doc, {
    join: true,
    simplifyError: p.simplify_error,
    ...(p.simplify !== undefined ? { simplifyRatio: p.simplify } : {}),
    ...(p.flat_simplify !== undefined
      ? { flatSimplify: p.flat_simplify, flatError: p.flat_error }
      : {}),
  });
  return { bytes: await writeGlb(doc) };
}

// ---------------------------------------------------------------------------------------------
// Creatures (skinned + clips)

export async function processCreature(
  source: PackSource,
  p: ProcessOf<'creature'>,
): Promise<ProcessResult> {
  let doc: Document;
  if (p.source.toLowerCase().endsWith('.fbx')) {
    const group = parseFbx(new Uint8Array(await source.read(p.source)));
    // FBX clip names carry the armature ("Armature|Rat_Walk"): keep the action name only.
    for (const clip of group.animations) clip.name = clip.name.replace(/^.*\|/, '');
    doc = await threeToDocument(group, group.animations);
  } else {
    doc = await readGltf(source, p.source);
  }
  const root = doc.getRoot();
  const keep = new Set(p.clips);
  const found = new Set(root.listAnimations().map((a) => a.getName()));
  const missing = p.clips.filter((clip) => !found.has(clip));
  if (missing.length > 0) {
    throw new Error(
      `clips not in ${p.source}: ${missing.join(', ')} (has ${[...found].join(', ')})`,
    );
  }
  for (const animation of root.listAnimations()) {
    if (!keep.has(animation.getName())) disposeAnimation(animation);
  }
  stripAttributes(doc, false);
  simplifyMaterials(doc);
  overrideColors(doc, p.colors);
  if (p.vertex_colors) bakeColorsToVertices(doc);
  // join() skips skinned meshes: merge their primitives per material here (one draw call each).
  for (const node of meshNodes(doc)) {
    if (node.getSkin() && (node.getMesh()?.listPrimitives().length ?? 0) > 1) {
      mergeSkinnedByMaterial(doc, [node], node.getName() || 'creature');
    }
  }
  for (const node of meshNodes(doc)) setRole(node, p.role);
  // Scale the top-level nodes so the bind-pose height becomes height_m (skeleton included).
  const scene = root.listScenes()[0];
  if (!scene) throw new Error('document without scene');
  for (const top of scene.listChildren()) {
    const s = top.getScale();
    top.setScale([s[0] * p.scale, s[1] * p.scale, s[2] * p.scale]);
    const t = top.getTranslation();
    top.setTranslation([t[0] * p.scale, t[1] * p.scale, t[2] * p.scale]);
  }
  const bounds = posedBounds(doc);
  const height = (bounds.max[1] ?? 0) - Math.min(0, bounds.min[1] ?? 0);
  const fit = p.height_m / (height || 1);
  for (const top of scene.listChildren()) {
    const s = top.getScale();
    top.setScale([s[0] * fit, s[1] * fit, s[2] * fit].map(roundTo) as [number, number, number]);
    const t = top.getTranslation();
    top.setTranslation(
      [t[0] * fit, t[1] * fit, t[2] * fit].map(roundTo) as [number, number, number],
    );
  }
  for (const animation of root.listAnimations()) {
    for (const channel of animation.listChannels()) {
      if (channel.getTargetPath() === 'weights') {
        channel.getSampler()?.dispose();
        channel.dispose();
      }
    }
  }
  await doc.transform(resample({ tolerance: p.tolerance }));
  dropRestChannels(doc);
  quantizeRotations(doc);
  const texture = p.texture;
  await webpTextures(doc, () => (texture ? imageOptions(texture) : null));
  await optimize(doc, {
    keepLeaves: true,
    ...(p.simplify !== undefined ? { simplifyRatio: p.simplify } : {}),
  });
  return { bytes: await writeGlb(doc), clips: clipNames(doc) };
}

function roundTo(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

// ---------------------------------------------------------------------------------------------
// Assemblies (ruined tower from modular FBX pieces)

export async function processAssembly(
  source: PackSource,
  p: ProcessOf<'assembly'>,
): Promise<ProcessResult> {
  const group = new Group();
  const cache = new Map<string, THREE.Group>();
  for (const piece of p.pieces) {
    let template = cache.get(piece.source);
    if (!template) {
      template = parseFbx(new Uint8Array(await source.read(piece.source)));
      cache.set(piece.source, template);
    }
    const holder = new Group();
    holder.add(template.clone(true));
    holder.scale.setScalar(p.unit_scale * piece.scale);
    holder.position.set(...piece.position);
    holder.rotation.set(
      (piece.rotation_deg[0] * Math.PI) / 180,
      (piece.rotation_deg[1] * Math.PI) / 180,
      (piece.rotation_deg[2] * Math.PI) / 180,
    );
    group.add(holder);
  }
  const doc = await threeToDocument(group);
  for (const animation of doc.getRoot().listAnimations()) disposeAnimation(animation);
  stripAttributes(doc, false);
  simplifyMaterials(doc);
  overrideColors(doc, p.colors);
  if (p.vertex_colors) bakeColorsToVertices(doc);
  bakeTransforms(doc, identity());
  const bounds = sceneBounds(doc);
  const footprint = Math.max(
    (bounds.max[0] ?? 0) - (bounds.min[0] ?? 0),
    (bounds.max[2] ?? 0) - (bounds.min[2] ?? 0),
  );
  const fit = p.footprint_m / (footprint || 1);
  const center = translation(
    -((bounds.min[0] ?? 0) + (bounds.max[0] ?? 0)) / 2,
    -(bounds.min[1] ?? 0),
    -((bounds.min[2] ?? 0) + (bounds.max[2] ?? 0)) / 2,
  );
  const m = multiply(scaling(fit), center);
  for (const node of meshNodes(doc)) {
    for (const prim of node.getMesh()?.listPrimitives() ?? []) {
      transformPrimitive(prim, m as unknown as mat4);
    }
  }
  await webpTextures(doc, () => null);
  await optimize(doc, {
    join: true,
    ...(p.flat_simplify !== undefined
      ? { flatSimplify: p.flat_simplify, flatError: p.flat_error }
      : {}),
  });
  return { bytes: await writeGlb(doc) };
}

// ---------------------------------------------------------------------------------------------
// Textures, fonts, copies

export async function processTexture(
  source: PackSource,
  p: ProcessOf<'texture'>,
): Promise<ProcessResult> {
  const image = new Uint8Array(await source.read(p.source));
  return { bytes: (await toWebp(image, imageOptions(p.image))).data };
}

/** Glyphs kept in subset fonts: ASCII, Latin-1 punctuation and Czech letters. */
export const FONT_GLYPHS = (() => {
  let text = '';
  for (let c = 0x20; c < 0x7f; c++) text += String.fromCharCode(c);
  text += 'ÁČĎÉĚÍŇÓŘŠŤÚŮÝŽáčďéěíňóřšťúůýž';
  text += '«»„“”‚‘’–—…·•×°±§©®€¡¿ÄÖÜäöüßÀÂÈÊÔàâèêôçÇ';
  return text;
})();

export async function processFont(
  source: PackSource,
  p: ProcessOf<'font'>,
): Promise<ProcessResult> {
  const { default: subsetFont } = await import('subset-font');
  const input = await source.read(p.source);
  const output = await subsetFont(input, FONT_GLYPHS, {
    targetFormat: 'woff2',
    ...(Object.keys(p.axes).length > 0 ? { variationAxes: p.axes } : {}),
  });
  return { bytes: new Uint8Array(output) };
}

export async function processCopy(
  source: PackSource,
  p: ProcessOf<'copy'>,
): Promise<ProcessResult> {
  return { bytes: new Uint8Array(await source.read(p.source)) };
}

export { hexToLinear };
