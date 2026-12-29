/**
 * Recipe processors: one pack source → one shipped file (docs/milestones/M4.3.md §4.2). Every
 * processor is deterministic for equal input bytes and recipe options.
 */
import { basename, extname } from 'node:path';
import {
  type Animation,
  type Accessor,
  Document,
  type Material,
  type Mesh,
  type Node,
  type mat4,
  type Primitive,
} from '@gltf-transform/core';
import { EXTTextureWebP } from '@gltf-transform/extensions';
import {
  copyToDocument,
  dedup,
  join,
  prune,
  resample,
  transformPrimitive,
  weld,
  weldPrimitive,
} from '@gltf-transform/functions';
import type * as THREE from 'three';
import { Group } from 'three';
import type { PackSource } from './archive';
import {
  appendGeometry,
  coneGeometry,
  dropTrianglesByJoints,
  shellGeometry,
  synthesizeDeath,
  synthesizeWalk,
} from './creature-extras';
import { buildFarTree } from './far-tree';
import {
  atlasTextures,
  bakeTextureToVertices,
  limitTriangles,
  mirrorTriangles,
  triangleCount,
} from './cover';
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
import { hexToRgb, toWebp } from './image';
import {
  identity,
  type Mat4,
  multiply,
  rotationXYZ,
  scaling,
  scalingXYZ,
  translation,
} from './matrix';
import type { MeshRole } from '@ronnage/content-schema';
import type { FineRecipe, ProcessOf, TextureRecipe } from './recipes';
import { dominantJoints, insetAlongNormals, keepTrianglesByJoints } from './skin-filter';
import { addTintMask } from './tint-mask';
import { finePicture, type FinePicture, placeUv } from './fine-picture';
import { browSheet, lashSheet, openLids, replaceWith, trianglesOf, type FaceRecipe } from './face';
import { layHair } from './hairline';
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
    ...(t.tileable ? { tileable: true } : {}),
    ...(t.saturation !== undefined ? { saturation: t.saturation } : {}),
    ...(t.mean_color !== undefined ? { meanColor: hexToRgb(t.mean_color) } : {}),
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

/** Paints the skin of a head with colour and relief of its own; `webpTextures` leaves them alone afterwards. */
async function paintFine(
  doc: Document,
  source: PackSource,
  colour: Uint8Array,
  recipe: FineRecipe,
): Promise<void> {
  const prims = meshNodes(doc)
    .filter((node) => (node.getExtras() as { role?: string }).role === 'skin')
    .flatMap((node) => node.getMesh()?.listPrimitives() ?? [])
    .filter((prim) => prim.getMaterial()?.getBaseColorTexture());
  const at = [0, 0];
  for (const uv of new Set(prims.map((prim) => prim.getAttribute('TEXCOORD_0')))) {
    for (let i = 0; uv && i < uv.getCount(); i++) {
      uv.getElement(i, at);
      uv.setElement(i, placeUv(at as [number, number], recipe));
    }
  }
  const relief = recipe.relief ? new Uint8Array(await source.read(recipe.relief)) : null;
  const picture = await finePicture(colour, relief, prims, recipe);
  for (const material of new Set(prims.map((prim) => prim.getMaterial()!))) {
    const old = material.getBaseColorTexture();
    setPictures(doc, material, old?.getName() || 'skin', picture);
    old?.dispose();
  }
}

function setPictures(doc: Document, material: Material, name: string, picture: FinePicture): void {
  const made = (suffix: string, image: Uint8Array) =>
    doc.createTexture(`${name}${suffix}`).setImage(image).setMimeType('image/webp');
  material.setBaseColorTexture(made('_fine', picture.colour));
  if (picture.relief) material.setNormalTexture(made('_relief', picture.relief));
}

/** The pictures of the hair, once for all haircuts: a model needs a mesh, so this one has a single triangle. */
export async function processPaint(
  source: PackSource,
  p: ProcessOf<'paint'>,
): Promise<ProcessResult> {
  const read = async (path: string) => new Uint8Array(await source.read(path));
  const relief = p.fine.relief ? await read(p.fine.relief) : null;
  const picture = await finePicture(await read(p.source), relief, null, p.fine);
  const doc = new Document();
  const buffer = doc.createBuffer();
  const material = doc.createMaterial('paint').setMetallicFactor(0).setRoughnessFactor(1);
  setPictures(doc, material, basename(p.source, extname(p.source)), picture);
  const accessor = (type: 'VEC2' | 'VEC3', values: number[]) =>
    doc.createAccessor().setType(type).setArray(new Float32Array(values)).setBuffer(buffer);
  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', accessor('VEC3', [0, 0, 0, 1, 0, 0, 0, 1, 0]))
    .setAttribute('NORMAL', accessor('VEC3', [0, 0, 1, 0, 0, 1, 0, 0, 1]))
    .setAttribute('TEXCOORD_0', accessor('VEC2', [0, 0, 1, 0, 0, 1]))
    .setMaterial(material);
  const node = doc.createNode('paint').setMesh(doc.createMesh('paint').addPrimitive(prim));
  doc.getRoot().setDefaultScene(doc.createScene('paint').addChild(node));
  doc.createExtension(EXTTextureWebP).setRequired(true);
  return { bytes: await writeGlb(doc) };
}

/**
 * How far past a corner of the mouth its lift reaches, and how far up and down (shares of the half width). Up and down it has to be
 * far more than a lip is high, or upper and lower lip go up by different amounts and come apart.
 */
const CORNER_REACH = 0.62;
const CHEEK_REACH = 1.05;

/** Another expression: the line of the mouth bends up towards its corners, softly into the cheeks. */
function liftMouth(
  prim: Primitive,
  mouth: NonNullable<ProcessOf<'body'>['mouth']>,
  crop = 1,
): void {
  const [position, uv] = [prim.getAttribute('POSITION'), prim.getAttribute('TEXCOORD_0')];
  if (!position || !uv) return;
  const [at, st] = [
    [0, 0, 0],
    [0, 0],
  ];
  for (let i = 0; i < position.getCount(); i++) {
    uv.getElement(i, st);
    const dx = Math.abs(st[0]! / crop - mouth.at[0]) / mouth.half;
    const past = Math.max(dx - 1, 0) / CORNER_REACH;
    const dy = (st[1]! / crop - mouth.at[1]) / mouth.half / CHEEK_REACH;
    const share = Math.min(dx, 1) ** 2 * Math.exp(-(past * past + dy * dy) / 2);
    if (share < 0.02) continue;
    position.getElement(i, at);
    position.setElement(i, [
      at[0]!,
      at[1]! + mouth.up_m * share,
      at[2]! - mouth.up_m * 0.25 * share,
    ]);
  }
}

/** Opens the eyes and lays brows and lashes onto the skin (`face.ts`). */
function drawFace(doc: Document, face: FaceRecipe): void {
  const [skin, eyes, brows] = (['skin', 'eyes', 'hair'] as const).map((role) =>
    meshNodes(doc)
      .filter((node) => (node.getExtras() as { role?: string }).role === role)
      .flatMap((node) => node.getMesh()?.listPrimitives() ?? []),
  ) as [Primitive[], Primitive[], Primitive[]];
  const [ball, hair] = [eyes[0], brows[0]];
  if (!ball || !hair) throw new Error('a face needs eyes and brows');
  for (const prim of skin) openLids(prim, ball, face);
  const surface = skin.flatMap(trianglesOf);
  const eye = trianglesOf(ball);
  replaceWith(doc, hair, [
    browSheet(surface, trianglesOf(hair), eye, face),
    lashSheet(surface, eye, face),
  ]);
}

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
  if (p.fine) await paintFine(doc, source, skinImage, p.fine);
  for (const node of meshNodes(doc)) {
    if (!p.mouth || (node.getExtras() as { role?: string }).role !== 'skin') continue;
    for (const prim of node.getMesh()?.listPrimitives() ?? []) liftMouth(prim, p.mouth);
  }
  if (p.face) drawFace(doc, p.face);
  await webpTextures(doc, (_texture, materials) => {
    const roles = materials.map((m) => (m.getExtras() as { role?: string }).role);
    if (roles.includes('eyes')) return imageOptions(p.eyes);
    return imageOptions(p.skin);
  });
  await optimize(doc, {
    keepLeaves: true,
    simplifyError: p.simplify_error,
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
  if (p.tint_mask) {
    const outfit = meshNodes(doc)
      .filter((node) => (node.getExtras() as { role?: string }).role === 'outfit')
      .flatMap((node) => node.getMesh()?.listPrimitives() ?? []);
    await addTintMask(doc, outfit, p.tint_mask.cloth);
  }
  if (p.hairline) {
    const skin = await skinOf(source, p.hairline, doc);
    const wanted = new Set(p.hairline.joints);
    const joints = doc.getRoot().listSkins()[0]?.listJoints() ?? [];
    const on = new Set(joints.flatMap((joint, i) => (wanted.has(joint.getName()) ? [i] : [])));
    const buffer = doc.getRoot().listBuffers()[0]!;
    for (const prim of meshNodes(doc).flatMap((node) => node.getMesh()?.listPrimitives() ?? []))
      layHair(prim, skin, { ...p.hairline, on }, (colours) =>
        doc
          .createAccessor()
          .setType('VEC4')
          .setArray(colours)
          .setNormalized(true)
          .setBuffer(buffer),
      );
  }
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
  if (p.paint) paintedElsewhere(doc, p.paint);
  return { bytes: await writeGlb(doc) };
}

const jointNames = (doc: Document): string =>
  (doc.getRoot().listSkins()[0]?.listJoints() ?? []).map((joint) => joint.getName()).join();

/** The skin of a body in its rest pose, only what hangs on `joints`; `hair` must hang on the same skeleton. */
async function skinOf(
  source: PackSource,
  line: NonNullable<ProcessOf<'part'>['hairline']>,
  hair: Document,
) {
  const doc = await readGltf(source, line.body);
  if (jointNames(doc) !== jointNames(hair)) throw new Error(`${line.body}: another skeleton`);
  const keep = new Set(line.joints);
  return meshNodes(doc)
    .filter((node) => !/eye/iu.test(node.getName()))
    .flatMap((node) => {
      const prims = node.getMesh()?.listPrimitives() ?? [];
      for (const prim of prims) {
        keepTrianglesByJoints(prim, node.getSkin()!, keep);
        if (line.mouth) liftMouth(prim, line.mouth, line.crop);
      }
      return prims;
    });
}

/** Last step, because `optimize` drops the UVs of whatever has no picture. */
function paintedElsewhere(doc: Document, paint: string): void {
  const root = doc.getRoot();
  for (const texture of root.listTextures()) texture.dispose();
  for (const extension of root.listExtensionsUsed()) {
    if (extension instanceof EXTTextureWebP) extension.dispose();
  }
  for (const material of root.listMaterials()) material.setExtras({ paint });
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

/** The value of a linear track at a time; rotations stay unit quaternions. */
function trackAt(times: ArrayLike<number>, values: ArrayLike<number>, size: number, at: number) {
  const next = Array.from(times).findIndex((time) => time >= at);
  const to = next < 0 ? times.length - 1 : next;
  const from = Math.max(to - 1, 0);
  const span = (times[to] ?? 0) - (times[from] ?? 0);
  const share = span > 0 ? Math.min((at - (times[from] ?? 0)) / span, 1) : 1;
  const one = Array.from({ length: size }, (_, i) => values[from * size + i] ?? 0);
  const two = Array.from({ length: size }, (_, i) => values[to * size + i] ?? 0);
  // The short way round.
  const sign = size === 4 && one.reduce((sum, v, i) => sum + v * two[i]!, 0) < 0 ? -1 : 1;
  const mixed = one.map((v, i) => v + (two[i]! * sign - v) * share);
  const length = size === 4 ? Math.hypot(...mixed) || 1 : 1;
  return mixed.map((v) => v / length);
}

/** R2.2: leaves only `[from, to]` of a clip and lets it begin at 0. */
export function cutAnimation(
  doc: Document,
  animation: Animation,
  [from, to]: readonly [number, number],
): void {
  if (to <= from) throw new Error(`cut of ${animation.getName()}: ${from} is not before ${to}`);
  for (const sampler of animation.listSamplers()) {
    const input = sampler.getInput();
    const output = sampler.getOutput();
    const times = input?.getArray();
    const values = output?.getArray();
    if (!input || !output || !times || !values) continue;
    if (sampler.getInterpolation() !== 'LINEAR') {
      throw new Error(`cut of ${animation.getName()}: only linear tracks`);
    }
    const size = output.getElementSize();
    const inside = Array.from(times).filter((time) => time > from && time < to);
    const keys = [from, ...inside, to];
    const accessor = (type: 'SCALAR' | 'VEC3' | 'VEC4', array: number[]) =>
      doc
        .createAccessor()
        .setType(type)
        .setArray(new Float32Array(array))
        .setBuffer(output.getBuffer());
    sampler.setInput(
      accessor(
        'SCALAR',
        keys.map((time) => time - from),
      ),
    );
    sampler.setOutput(
      accessor(
        size === 4 ? 'VEC4' : 'VEC3',
        keys.flatMap((time) => trackAt(times, values, size, time)),
      ),
    );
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
  const strange = Object.keys(p.cut).filter((clip) => !keep.has(clip));
  if (strange.length > 0) throw new Error(`cut of clips that are not taken: ${strange.join(', ')}`);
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
    const part = p.cut[animation.getName()];
    if (part) cutAnimation(doc, animation, part);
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
  p: Pick<ProcessOf<'static'>, 'scale' | 'rotate_deg' | 'height_m' | 'length_m' | 'origin'> & {
    readonly width_m?: number | undefined;
  },
): void {
  bakeTransforms(doc, multiply(rotationXYZ(...p.rotate_deg), scaling(p.scale)));
  let bounds = sceneBounds(doc);
  const size = [0, 1, 2].map((k) => (bounds.max[k] ?? 0) - (bounds.min[k] ?? 0));
  let fit = 1;
  if (p.height_m !== undefined) fit = p.height_m / (size[1] || 1);
  if (p.length_m !== undefined) fit = p.length_m / (Math.max(...size) || 1);
  if (p.width_m !== undefined) fit = p.width_m / (size[0] || 1);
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

/** Simplify only the primitives whose material name matches a rule (welded first). */
async function simplifyByMaterial(
  doc: Document,
  rules: ProcessOf<'static'>['simplify_materials'],
): Promise<void> {
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const name = prim.getMaterial()?.getName() ?? '';
      const rule = rules.find((r) => new RegExp(r.match).test(name));
      if (!rule) continue;
      weldPrimitive(prim);
      // Seams (UV islands) would block the topological simplifier: weld by position.
      const target = Math.max(4, Math.round(triangleCount(prim) * rule.ratio));
      await limitTriangles(prim, target, { maxError: rule.error });
    }
  }
}

/** Weld and join the (flat, transform-baked) meshes, then cap every primitive's triangles. */
async function capTriangles(doc: Document, max: number): Promise<void> {
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      if (!prim.getMaterial()?.getBaseColorTexture()) prim.setAttribute('TEXCOORD_0', null);
    }
  }
  await doc.transform(
    dedup(),
    prune({ keepAttributes: false }),
    join({ keepNamed: false }),
    weld(),
  );
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const cards = prim.getMaterial()?.getAlphaMode() === 'MASK';
      await limitTriangles(prim, max, { cards });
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

type Rgb = [number, number, number];

const luminance = ([r, g, b]: Rgb): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** M6: vertex colours moved from one palette to another (recipe option `palette`, linear RGB). */
export function repaint(doc: Document, palette: readonly { from: Rgb; to: Rgb }[]): void {
  if (palette.length === 0) return;
  const tone = (color: Rgb): Rgb => {
    const peak = Math.max(...color, 1e-4);
    return [color[0] / peak, color[1] / peak, color[2] / peak];
  };
  const entries = palette.map(({ from, to }) => ({ from, to, tone: tone(from) }));
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const colors = prim.getAttribute('COLOR_0');
      if (!colors) continue;
      const value: number[] = [];
      for (let i = 0; i < colors.getCount(); i += 1) {
        colors.getElement(i, value);
        const color: Rgb = [value[0] ?? 0, value[1] ?? 0, value[2] ?? 0];
        const own = tone(color);
        const distance = (other: Rgb) =>
          (own[0] - other[0]) ** 2 + (own[1] - other[1]) ** 2 + (own[2] - other[2]) ** 2;
        const nearest = entries.reduce((a, b) => (distance(b.tone) < distance(a.tone) ? b : a));
        const light = luminance(color) / Math.max(luminance(nearest.from), 1e-4);
        nearest.to.forEach((channel, k) => (value[k] = Math.min(channel * light, 1)));
        colors.setElement(i, value);
      }
    }
  }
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
  if (p.bake_texture) {
    const mean = p.bake_color !== undefined ? hexToRgb(p.bake_color) : undefined;
    await bakeTextureToVertices(doc, p.vertex_shade, mean);
    repaint(
      doc,
      p.palette.map(({ from, to }) => ({ from: srgbHexToLinear(from), to: srgbHexToLinear(to) })),
    );
  }
  if (p.vertex_colors) bakeColorsToVertices(doc);
  if (p.alpha_cutoff !== undefined) {
    for (const material of doc.getRoot().listMaterials()) {
      if (material.getAlphaMode() === 'MASK') material.setAlphaCutoff(p.alpha_cutoff);
    }
  }
  placeStatic(doc, p);
  if (p.atlas) {
    await atlasTextures(doc, p.alpha_cutoff !== undefined ? { alphaCutoff: p.alpha_cutoff } : {});
  }
  if (p.max_triangles !== undefined) {
    // Cap before the origin is final: dropped pieces may move the bounding box.
    await capTriangles(doc, p.two_sided ? Math.floor(p.max_triangles / 2) : p.max_triangles);
    placeStatic(doc, { scale: 1, rotate_deg: [0, 0, 0], origin: p.origin });
  }
  if (p.simplify_materials.length > 0) await simplifyByMaterial(doc, p.simplify_materials);
  if (p.two_sided) mirrorTriangles(doc);
  if (p.role) for (const node of meshNodes(doc)) setRole(node, p.role);
  const texture = p.texture;
  const gradeRules = p.texture_materials.map((rule) => ({ ...rule, re: new RegExp(rule.match) }));
  await webpTextures(doc, (_texture, materials) => {
    if (!texture) return null;
    const base = imageOptions(texture);
    const rule = gradeRules.find((entry) => materials.some((m) => entry.re.test(m.getName())));
    if (!rule) return base;
    return {
      ...base,
      ...(rule.saturation !== undefined ? { saturation: rule.saturation } : {}),
      ...(rule.mean_color !== undefined ? { meanColor: hexToRgb(rule.mean_color) } : {}),
    };
  });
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
// Far tree variants (M4.3.1)

/** sRGB hex → linear RGB 0–1 (the far tree's vertex colours are linear). */
function srgbHexToLinear(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return [r, g, b];
}

export async function processFarTree(
  source: PackSource,
  p: ProcessOf<'far_tree'>,
): Promise<ProcessResult> {
  const doc = await readGltf(source, p.source);
  for (const animation of doc.getRoot().listAnimations()) disposeAnimation(animation);
  for (const skin of doc.getRoot().listSkins()) skin.dispose();
  stripAttributes(doc, false);
  simplifyMaterials(doc);
  // Same placement as the near tree recipe (transforms baked, source origin and scale kept).
  placeStatic(doc, {
    scale: 1,
    rotate_deg: [0, 0, 0],
    origin: { x: 'keep', y: 'keep', z: 'keep' },
  });
  await buildFarTree(doc, {
    leafMaterial: new RegExp(p.leaf_material),
    crowns: p.crowns,
    detail: p.detail,
    radiusScale: p.radius_scale,
    lumpiness: p.lumpiness,
    undersideDarken: p.underside_darken,
    trunkSides: p.trunk_sides,
    shape: p.shape,
    leafTone: p.leaf_tone,
    barkTone: p.bark_tone,
    subLobes: p.sub_lobes,
    lobeNoise: p.lobe_noise,
    topLight: p.top_light,
    star: p.star,
    ...(p.leaf_color !== undefined ? { leafColor: srgbHexToLinear(p.leaf_color) } : {}),
    ...(p.bark_color !== undefined ? { barkColor: srgbHexToLinear(p.bark_color) } : {}),
  });
  await webpTextures(doc, () => null);
  await optimize(doc, { join: true });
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
    for (const rename of p.rename_clips) {
      const re = new RegExp(rename.from);
      for (const clip of group.animations) clip.name = clip.name.replace(re, rename.to);
    }
    doc = await threeToDocument(group, group.animations);
  } else {
    doc = await readGltf(source, p.source);
  }
  const root = doc.getRoot();
  const keep = new Set(p.clips);
  const found = new Set(root.listAnimations().map((a) => a.getName()));
  const synthesized = new Set(
    [p.synthesize?.walk?.name, p.synthesize?.death?.name].filter(
      (name): name is string => name !== undefined,
    ),
  );
  const missing = p.clips.filter((clip) => !found.has(clip) && !synthesized.has(clip));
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
  kitbashCreature(doc, p);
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
  if (p.synthesize) synthesizeClips(doc, p.synthesize);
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

/** Drop limbs, add shell and cones (M4.3.1 kitbash) on the skinned meshes of a creature. */
function kitbashCreature(doc: Document, p: ProcessOf<'creature'>): void {
  if (p.drop_joints.length === 0 && !p.shell && p.cones.length === 0) return;
  const drop = new Set(p.drop_joints);
  for (const node of meshNodes(doc)) {
    const skin = node.getSkin();
    const prim = node.getMesh()?.listPrimitives()[0];
    if (!skin || !prim) continue;
    const jointIndex = (name: string): number => {
      const index = skin.listJoints().findIndex((joint) => joint.getName() === name);
      if (index < 0) throw new Error(`${p.source}: no joint ${name}`);
      return index;
    };
    if (drop.size > 0) dropTrianglesByJoints(prim, skin, drop);
    if (p.shell) {
      const shell = p.shell;
      appendGeometry(
        doc,
        prim,
        shellGeometry({
          center: shell.center,
          radii: shell.radii,
          up: shell.up,
          forward: shell.forward,
          segments: shell.segments,
          rings: shell.rings,
          ridge: shell.ridge,
          color: hexToLinear(shell.color),
          seamDarken: shell.seam_darken,
          joints: [jointIndex(shell.joints[0]), jointIndex(shell.joints[1])],
          blend: shell.blend,
        }),
      );
    }
    if (p.cones.length > 0) {
      const dominant = dominantJoints(prim, skin);
      const position = prim.getAttribute('POSITION');
      const points: [number, number, number][] = [];
      const el: number[] = [];
      for (let i = 0; i < (position?.getCount() ?? 0); i++) {
        position?.getElement(i, el);
        points.push([el[0] ?? 0, el[1] ?? 0, el[2] ?? 0]);
      }
      const cones = p.cones.map((cone) => {
        let dz = 0;
        if (cone.snap) {
          let top = -Infinity;
          for (const q of points) {
            if (
              Math.abs(q[0] - cone.base[0]) <= cone.snap_radius &&
              Math.abs(q[1] - cone.base[1]) <= cone.snap_radius
            ) {
              top = Math.max(top, q[2]);
            }
          }
          if (Number.isFinite(top)) dz = top - cone.snap_depth - cone.base[2];
        }
        const base: [number, number, number] = [cone.base[0], cone.base[1], cone.base[2] + dz];
        let joint = cone.joint;
        if (joint === 'auto') {
          let best = 0;
          let bestD = Infinity;
          points.forEach((q, i) => {
            const d = (q[0] - base[0]) ** 2 + (q[1] - base[1]) ** 2 + (q[2] - base[2]) ** 2;
            if (d < bestD) {
              bestD = d;
              best = i;
            }
          });
          joint = dominant[best] ?? '';
        }
        return {
          base,
          tip: [cone.tip[0], cone.tip[1], cone.tip[2] + dz] as [number, number, number],
          radius: cone.radius,
          sides: cone.sides,
          color: hexToLinear(cone.color),
          joint: jointIndex(joint),
        };
      });
      appendGeometry(doc, prim, coneGeometry(cones));
    }
  }
}

/** Walk/Death clips from keyframes on existing bones (M4.3.1 boar). */
function synthesizeClips(doc: Document, s: NonNullable<ProcessOf<'creature'>['synthesize']>): void {
  const byName = new Map(
    doc
      .getRoot()
      .listNodes()
      .map((node) => [node.getName(), node]),
  );
  const node = (name: string): Node => {
    const found = byName.get(name);
    if (!found) throw new Error(`synthesize: no node ${name}`);
    return found;
  };
  const rig = {
    body: node(s.body),
    head: s.head !== undefined ? node(s.head) : undefined,
    legs: s.legs.map((leg) => ({ joint: node(leg.joint), phase: leg.phase })),
    followers: Object.entries(s.followers)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([joint, parent]) => ({ joint: node(joint), parent: node(parent) })),
  };
  if (s.walk) {
    synthesizeWalk(doc, s.walk.name, rig, {
      durationS: s.walk.duration_s,
      keys: s.walk.keys,
      swingDeg: s.walk.swing_deg,
      bobM: s.walk.bob_m,
      nodDeg: s.walk.nod_deg,
    });
  }
  if (s.death) {
    synthesizeDeath(doc, s.death.name, rig, {
      durationS: s.death.duration_s,
      keys: s.death.keys,
      rollDeg: s.death.roll_deg,
      sinkM: s.death.sink_m,
      relaxDeg: s.death.relax_deg,
    });
  }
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
// glTF assemblies (M4.3.1 town well)

/** Placements of an `assembly_gltf` recipe: explicit pieces, then the ring pieces (pure). */
export function assemblyPlacements(
  p: Pick<ProcessOf<'assembly_gltf'>, 'pieces' | 'rings'>,
): { source: string; matrix: Mat4 }[] {
  const out: { source: string; matrix: Mat4 }[] = [];
  for (const piece of p.pieces) {
    const s =
      typeof piece.scale === 'number' ? [piece.scale, piece.scale, piece.scale] : piece.scale;
    out.push({
      source: piece.source,
      matrix: multiply(
        translation(...piece.position),
        multiply(rotationXYZ(...piece.rotation_deg), scalingXYZ(s[0] ?? 1, s[1] ?? 1, s[2] ?? 1)),
      ),
    });
  }
  for (const ring of p.rings) {
    let n = 0;
    for (let course = 0; course < ring.courses; course++) {
      const offset = ring.stagger && course % 2 === 1 ? 0.5 : 0;
      for (let i = 0; i < ring.count; i++) {
        const angle = ((i + offset) / ring.count) * 360;
        const rad = (angle * Math.PI) / 180;
        const source = ring.sources[n % ring.sources.length] ?? '';
        n++;
        out.push({
          source,
          matrix: multiply(
            translation(
              ring.center[0] + Math.cos(rad) * ring.radius,
              ring.center[1] + course * ring.course_height,
              ring.center[2] + Math.sin(rad) * ring.radius,
            ),
            // The piece's +X becomes the ring tangent.
            multiply(rotationXYZ(0, -angle - 90, 0), scaling(ring.scale)),
          ),
        });
      }
    }
  }
  return out;
}

export async function processAssemblyGltf(
  source: PackSource,
  p: ProcessOf<'assembly_gltf'>,
): Promise<ProcessResult> {
  const doc = new Document();
  doc.createBuffer();
  const scene = doc.createScene('Scene');
  const meshesBySource = new Map<string, Mesh[]>();
  for (const path of [
    ...new Set(assemblyPlacements(p).map((placement) => placement.source)),
  ].sort()) {
    const piece = await readGltf(source, path);
    for (const animation of piece.getRoot().listAnimations()) disposeAnimation(animation);
    for (const skin of piece.getRoot().listSkins()) skin.dispose();
    stripAttributes(piece, false);
    simplifyMaterials(piece);
    bakeTransforms(piece, identity());
    const meshes = piece
      .getRoot()
      .listNodes()
      .map((node) => node.getMesh())
      .filter((mesh): mesh is Mesh => mesh !== null);
    const copied = copyToDocument(doc, piece, meshes);
    meshesBySource.set(
      path,
      meshes.map((mesh) => copied.get(mesh) as Mesh),
    );
  }
  assemblyPlacements(p).forEach((placement, index) => {
    for (const mesh of meshesBySource.get(placement.source) ?? []) {
      const node = doc
        .createNode(`piece_${index}`)
        .setMesh(mesh)
        .setMatrix(placement.matrix as unknown as mat4);
      scene.addChild(node);
    }
  });
  bakeTransforms(doc, identity());
  await doc.transform(dedup());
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
  await atlasTextures(doc);
  await webpTextures(doc, () => imageOptions(p.texture));
  await optimize(doc, {
    join: true,
    simplifyError: p.simplify_error,
    ...(p.simplify !== undefined ? { simplifyRatio: p.simplify } : {}),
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
