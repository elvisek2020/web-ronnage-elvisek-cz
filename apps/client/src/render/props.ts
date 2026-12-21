/**
 * Procedural low-poly props of a zone scene (placeholder art from primitives, no assets).
 * Many small repeated props (trees, bushes, rocks) are drawn with one `InstancedMesh` per model
 * part; the few large ones (houses, walls, gate, fences, well, bridge, stalls) are merged into a
 * single vertex-coloured mesh; signposts have their own builder (`signposts.ts`). Props are
 * decoration only: collision comes from the map's `collision` layer on the server.
 * Colour/scale/rotation jitter is derived from the prop index, so the scene looks the same on
 * every load.
 */
import type { MapProp, PropModel, ZoneScene } from '@ronnage/content-schema';
import {
  BoxGeometry,
  BufferGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Euler,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Quaternion,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash01 } from './terrain';

/** Models drawn with instancing (small, numerous, roughly round). */
export const INSTANCED_MODELS = [
  'tree_pine',
  'tree_oak',
  'bush',
  'rock_small',
  'rock_large',
] as const satisfies readonly PropModel[];
export type InstancedModel = (typeof INSTANCED_MODELS)[number];

const INSTANCED: ReadonlySet<PropModel> = new Set(INSTANCED_MODELS);

export function isInstancedModel(model: PropModel): model is InstancedModel {
  return INSTANCED.has(model);
}

/**
 * Size a model is built at when the prop gives no `width`/`depth`/`height` (m). Width runs along
 * local x, depth along local z (before `rot`). A given size scales the model to it.
 */
export const DEFAULT_PROP_SIZE: Readonly<
  Record<PropModel, { width: number; depth: number; height: number }>
> = {
  tree_pine: { width: 2.6, depth: 2.6, height: 4.2 },
  tree_oak: { width: 3, depth: 3, height: 4.2 },
  bush: { width: 1.4, depth: 1.4, height: 1 },
  rock_small: { width: 1, depth: 1, height: 0.7 },
  rock_large: { width: 2.8, depth: 2.8, height: 1.9 },
  house: { width: 10, depth: 8, height: 5.5 },
  wall: { width: 4, depth: 1, height: 2.6 },
  gate: { width: 8, depth: 1.4, height: 4.2 },
  fence: { width: 4, depth: 0.2, height: 1.1 },
  well: { width: 2.2, depth: 2.2, height: 2.6 },
  bridge: { width: 13, depth: 6, height: 1 },
  stall: { width: 3, depth: 2, height: 2.4 },
  // Drawn by `signposts.ts` (pole + arrow boards with labels), never here; size for reference.
  signpost: { width: 1.4, depth: 0.15, height: 2.4 },
};

/**
 * Indices into `scene.props`, split into instanced groups per model and merged single props.
 * Signposts are left out: `signposts.ts` draws them (shared poles, text labels).
 */
export interface PropGroups {
  instanced: Map<InstancedModel, number[]>;
  single: number[];
}

export function groupProps(props: readonly MapProp[]): PropGroups {
  const instanced = new Map<InstancedModel, number[]>();
  const single: number[] = [];
  props.forEach((prop, index) => {
    if (prop.model === 'signpost') return;
    if (isInstancedModel(prop.model)) {
      const list = instanced.get(prop.model) ?? [];
      list.push(index);
      instanced.set(prop.model, list);
    } else {
      single.push(index);
    }
  });
  return { instanced, single };
}

/** Per-axis scale of a prop: `scale` times the ratio of its given size to the model's default. */
export function propScale(prop: MapProp, out = new Vector3()): Vector3 {
  const size = DEFAULT_PROP_SIZE[prop.model];
  return out.set(
    (prop.scale * (prop.width ?? size.width)) / size.width,
    (prop.scale * (prop.height ?? size.height)) / size.height,
    (prop.scale * (prop.depth ?? size.depth)) / size.depth,
  );
}

// --- palette ----------------------------------------------------------------------------------

const COLORS = {
  bark: 0x6b4a2f,
  pine: 0x2f5e34,
  pineLight: 0x3c7040,
  oak: 0x4f7f36,
  bush: 0x527f3a,
  rock: 0x8a8b88,
  rockDark: 0x74746f,
  plaster: 0xd8cdb4,
  timber: 0x6d4c33,
  roof: 0x9c4a32,
  roofAlt: 0x7f5a3a,
  stone: 0xa8a294,
  stoneDark: 0x8e897d,
  wood: 0x8b6a45,
  woodDark: 0x5e4630,
  waterDark: 0x2c4c5c,
  cloth: [0xb5473a, 0x3f6fa8, 0xc9a43a, 0x5c8a4a],
} as const;

// --- instanced models -------------------------------------------------------------------------

interface InstancedPart {
  /** Geometry in model space (base at y = 0). */
  geometry: BufferGeometry;
  color: number;
  /** Relative brightness jitter (±) per instance. */
  jitter: number;
}

function placed(geometry: BufferGeometry, y: number, scaleY = 1): BufferGeometry {
  geometry.scale(1, scaleY, 1);
  geometry.translate(0, y, 0);
  return geometry;
}

const INSTANCED_PARTS: Readonly<Record<InstancedModel, readonly InstancedPart[]>> = {
  tree_pine: [
    {
      geometry: placed(new CylinderGeometry(0.16, 0.24, 1.4, 6), 0.7),
      color: COLORS.bark,
      jitter: 0.08,
    },
    { geometry: placed(new ConeGeometry(1.3, 2.3, 7), 2.1), color: COLORS.pine, jitter: 0.12 },
    {
      geometry: placed(new ConeGeometry(0.9, 1.7, 7), 3.35),
      color: COLORS.pineLight,
      jitter: 0.12,
    },
  ],
  tree_oak: [
    {
      geometry: placed(new CylinderGeometry(0.2, 0.3, 1.9, 6), 0.95),
      color: COLORS.bark,
      jitter: 0.08,
    },
    {
      geometry: placed(new IcosahedronGeometry(1.5, 0), 2.95, 0.85),
      color: COLORS.oak,
      jitter: 0.14,
    },
  ],
  bush: [
    {
      geometry: placed(new IcosahedronGeometry(0.7, 0), 0.45, 0.7),
      color: COLORS.bush,
      jitter: 0.14,
    },
  ],
  rock_small: [
    {
      geometry: placed(new DodecahedronGeometry(0.5, 0), 0.22, 0.7),
      color: COLORS.rock,
      jitter: 0.1,
    },
  ],
  rock_large: [
    {
      geometry: placed(new DodecahedronGeometry(1.4, 0), 0.75, 0.68),
      color: COLORS.rockDark,
      jitter: 0.1,
    },
  ],
};

/** Models whose look does not depend on their facing get a random yaw (variety for free). */
const RANDOM_YAW = 1;
const SCALE_SALT = 2;
const COLOR_SALT = 3;
/** ± relative size variation of instanced props. */
const SCALE_JITTER = 0.15;

const unitMaterial = new MeshLambertMaterial({ color: 0xffffff, flatShading: true });
const mergedMaterial = new MeshLambertMaterial({ vertexColors: true, flatShading: true });

/** Height of the ground under a prop (terrain surface); 0 without terrain. */
export type HeightAt = (x: number, z: number) => number;

/** Instance transform of prop `index` (position on the ground, yaw jitter, scale jitter). */
export function instanceMatrix(
  prop: MapProp,
  index: number,
  heightAt: HeightAt,
  out = new Matrix4(),
): Matrix4 {
  const yaw = prop.rot + hash01(index, 0, RANDOM_YAW) * Math.PI * 2;
  const jitter = 1 + (hash01(index, 0, SCALE_SALT) * 2 - 1) * SCALE_JITTER;
  const scale = propScale(prop).multiplyScalar(jitter);
  // Sink slightly so the base never floats on uneven ground.
  const position = new Vector3(prop.x, heightAt(prop.x, prop.z) - 0.05, prop.z);
  return out.compose(position, new Quaternion().setFromEuler(new Euler(0, yaw, 0)), scale);
}

function buildInstanced(
  model: InstancedModel,
  indices: readonly number[],
  props: readonly MapProp[],
  heightAt: HeightAt,
): InstancedMesh[] {
  const matrices = indices.map((index) => instanceMatrix(props[index] as MapProp, index, heightAt));
  const color = new Color();
  return INSTANCED_PARTS[model].map((part, partIndex) => {
    const mesh = new InstancedMesh(part.geometry, unitMaterial, indices.length);
    mesh.name = `props:${model}:${partIndex}`;
    indices.forEach((propIndex, i) => {
      mesh.setMatrixAt(i, matrices[i] as Matrix4);
      const shade = 1 + (hash01(propIndex, partIndex, COLOR_SALT) * 2 - 1) * part.jitter;
      mesh.setColorAt(i, color.setHex(part.color).multiplyScalar(shade));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    return mesh;
  });
}

// --- single (merged) models -------------------------------------------------------------------

/** One primitive of a single prop in the prop's local space (scaled to its real size). */
export interface PropPart {
  geometry: BufferGeometry;
  color: number;
}

function box(
  width: number,
  height: number,
  depth: number,
  x: number,
  y: number,
  z: number,
  color: number,
): PropPart {
  const geometry = new BoxGeometry(width, height, depth);
  geometry.translate(x, y, z);
  return { geometry, color };
}

/**
 * Gable roof prism: ridge along x (`length`), base `width` wide along z at y = 0, apex at
 * `height`. Non-indexed so every face gets a flat normal.
 */
export function prismGeometry(length: number, width: number, height: number): BufferGeometry {
  const l = length / 2;
  const w = width / 2;
  const h = height;
  // prettier-ignore
  const positions = [
    // gables (front +x, back -x)
    l, 0, w, l, 0, -w, l, h, 0,
    -l, 0, -w, -l, 0, w, -l, h, 0,
    // south slope (+z)
    -l, 0, w, l, 0, w, l, h, 0,
    -l, 0, w, l, h, 0, -l, h, 0,
    // north slope (-z)
    l, 0, -w, -l, 0, -w, -l, h, 0,
    l, 0, -w, -l, h, 0, l, h, 0,
    // underside
    -l, 0, -w, l, 0, -w, l, 0, w,
    -l, 0, -w, l, 0, w, -l, 0, w,
  ];
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function roof(
  length: number,
  width: number,
  height: number,
  y: number,
  alongZ: boolean,
  color: number,
): PropPart {
  const geometry = prismGeometry(length, width, height);
  if (alongZ) geometry.rotateY(Math.PI / 2);
  geometry.translate(0, y, 0);
  return { geometry, color };
}

function sizeOf(prop: MapProp): { width: number; depth: number; height: number } {
  const size = DEFAULT_PROP_SIZE[prop.model];
  return {
    width: (prop.width ?? size.width) * prop.scale,
    depth: (prop.depth ?? size.depth) * prop.scale,
    height: (prop.height ?? size.height) * prop.scale,
  };
}

/** `height` of a house is its total height: walls take this share, the roof the rest. */
const HOUSE_WALL_SHARE = 0.55;

function housePrimitives(prop: MapProp, index: number): PropPart[] {
  const { width, depth, height } = sizeOf(prop);
  const overhang = 0.4;
  const alongZ = depth > width;
  const length = Math.max(width, depth) + overhang * 2;
  const span = Math.min(width, depth) + overhang * 2;
  const walls = height * HOUSE_WALL_SHARE;
  const roofHeight = Math.min(height - walls, span * 0.6);
  const roofColor = hash01(index, 1, 7) < 0.5 ? COLORS.roof : COLORS.roofAlt;
  return [
    box(width, walls, depth, 0, walls / 2, 0, COLORS.plaster),
    // Timber sill and a door on the south side (+z before rotation).
    box(width + 0.1, 0.3, depth + 0.1, 0, 0.15, 0, COLORS.timber),
    box(
      1.1,
      Math.min(2, walls - 0.3),
      0.12,
      0,
      Math.min(1, (walls - 0.3) / 2),
      depth / 2 + 0.04,
      COLORS.woodDark,
    ),
    roof(length, span, roofHeight, walls, alongZ, roofColor),
  ];
}

function wallPrimitives(prop: MapProp): PropPart[] {
  const { width, depth, height } = sizeOf(prop);
  return [
    box(width, height, depth, 0, height / 2, 0, COLORS.stone),
    box(width + 0.1, 0.25, depth + 0.15, 0, height + 0.12, 0, COLORS.stoneDark),
  ];
}

function gatePrimitives(prop: MapProp): PropPart[] {
  const { width, depth, height } = sizeOf(prop);
  const post = 1.3;
  const x = width / 2 + post / 2;
  return [
    box(post, height, depth, -x, height / 2, 0, COLORS.stoneDark),
    box(post, height, depth, x, height / 2, 0, COLORS.stoneDark),
    box(width + post * 2, 0.7, depth * 0.8, 0, height - 0.35, 0, COLORS.timber),
    roof(width + post * 2 + 0.4, depth + 0.6, 0.9, height, false, COLORS.roof),
  ];
}

function fencePrimitives(prop: MapProp): PropPart[] {
  const { width, height } = sizeOf(prop);
  const posts = Math.max(2, Math.round(width / 2) + 1);
  const parts: PropPart[] = [];
  for (let i = 0; i < posts; i++) {
    const x = -width / 2 + (width * i) / (posts - 1);
    parts.push(box(0.16, height, 0.16, x, height / 2, 0, COLORS.woodDark));
  }
  parts.push(box(width, 0.1, 0.08, 0, height * 0.42, 0, COLORS.wood));
  parts.push(box(width, 0.1, 0.08, 0, height * 0.8, 0, COLORS.wood));
  return parts;
}

function wellPrimitives(prop: MapProp): PropPart[] {
  const { width, height } = sizeOf(prop);
  const radius = width / 2;
  const ring = new CylinderGeometry(radius, radius * 1.05, 0.9, 10);
  ring.translate(0, 0.45, 0);
  const water = new CircleGeometry(radius * 0.8, 10);
  water.rotateX(-Math.PI / 2);
  water.translate(0, 0.8, 0);
  const postHeight = height - 0.6;
  return [
    { geometry: ring, color: COLORS.stone },
    { geometry: water, color: COLORS.waterDark },
    box(0.15, postHeight, 0.15, -radius * 0.85, postHeight / 2, 0, COLORS.woodDark),
    box(0.15, postHeight, 0.15, radius * 0.85, postHeight / 2, 0, COLORS.woodDark),
    box(radius * 1.7, 0.12, 0.12, 0, postHeight - 0.4, 0, COLORS.wood),
    roof(width + 0.4, width * 0.8, 0.7, postHeight, false, COLORS.roof),
  ];
}

function bridgePrimitives(prop: MapProp): PropPart[] {
  const { width, depth, height } = sizeOf(prop);
  const deckTop = 0.12;
  const rail = height;
  const z = depth / 2 - 0.15;
  const parts: PropPart[] = [
    box(width, 0.3, depth, 0, deckTop - 0.15, 0, COLORS.wood),
    box(width, 0.12, 0.14, 0, deckTop + rail, -z, COLORS.woodDark),
    box(width, 0.12, 0.14, 0, deckTop + rail, z, COLORS.woodDark),
  ];
  const posts = Math.max(2, Math.round(width / 2.5) + 1);
  for (let i = 0; i < posts; i++) {
    const x = -width / 2 + 0.1 + ((width - 0.2) * i) / (posts - 1);
    parts.push(box(0.16, rail, 0.16, x, deckTop + rail / 2, -z, COLORS.woodDark));
    parts.push(box(0.16, rail, 0.16, x, deckTop + rail / 2, z, COLORS.woodDark));
  }
  return parts;
}

function stallPrimitives(prop: MapProp, index: number): PropPart[] {
  const { width, depth, height } = sizeOf(prop);
  const x = width / 2 - 0.1;
  const z = depth / 2 - 0.1;
  const cloth = COLORS.cloth[Math.floor(hash01(index, 2, 7) * COLORS.cloth.length)] ?? COLORS.roof;
  return [
    box(0.12, height, 0.12, -x, height / 2, -z, COLORS.woodDark),
    box(0.12, height, 0.12, x, height / 2, -z, COLORS.woodDark),
    box(0.12, height, 0.12, -x, height / 2, z, COLORS.woodDark),
    box(0.12, height, 0.12, x, height / 2, z, COLORS.woodDark),
    box(width - 0.2, 0.9, 0.6, 0, 0.45, z - 0.3, COLORS.wood),
    roof(width + 0.3, depth + 0.3, 0.5, height, false, cloth),
  ];
}

/** Primitives of a single (non-instanced) prop in its local space; empty for instanced models. */
export function propPrimitives(prop: MapProp, index: number): PropPart[] {
  switch (prop.model) {
    case 'house':
      return housePrimitives(prop, index);
    case 'wall':
      return wallPrimitives(prop);
    case 'gate':
      return gatePrimitives(prop);
    case 'fence':
      return fencePrimitives(prop);
    case 'well':
      return wellPrimitives(prop);
    case 'bridge':
      return bridgePrimitives(prop);
    case 'stall':
      return stallPrimitives(prop, index);
    default:
      return [];
  }
}

/** Uniform attribute layout for merging: non-indexed, position + normal + colour. */
function toMergeable(part: PropPart, world: Matrix4): BufferGeometry {
  const source = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry;
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', source.getAttribute('position').clone());
  geometry.applyMatrix4(world);
  geometry.computeVertexNormals();
  const count = geometry.getAttribute('position').count;
  const color = new Color(part.color);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return geometry;
}

function buildMerged(
  indices: readonly number[],
  props: readonly MapProp[],
  heightAt: HeightAt,
): Mesh<BufferGeometry, MeshLambertMaterial> | null {
  const pieces: BufferGeometry[] = [];
  const world = new Matrix4();
  const rotation = new Quaternion();
  const unit = new Vector3(1, 1, 1);
  for (const index of indices) {
    const prop = props[index] as MapProp;
    // Sized models are built at their real size; only the placement is applied here. The bridge
    // stays level at y = 0 (its deck height is part of the model).
    const y = prop.model === 'bridge' ? 0 : heightAt(prop.x, prop.z) - 0.05;
    rotation.setFromEuler(new Euler(0, prop.rot, 0));
    world.compose(new Vector3(prop.x, y, prop.z), rotation, unit);
    for (const part of propPrimitives(prop, index)) {
      pieces.push(toMergeable(part, world));
      part.geometry.dispose();
    }
  }
  if (pieces.length === 0) return null;
  const merged = mergeGeometries(pieces, false);
  for (const piece of pieces) piece.dispose();
  if (!merged) return null;
  merged.computeBoundingSphere();
  const mesh = new Mesh(merged, mergedMaterial);
  mesh.name = 'props:merged';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export interface Props {
  readonly group: Group;
  dispose(): void;
}

/** Builds every prop of `scene`, standing on `heightAt`. */
export function buildProps(scene: ZoneScene, heightAt: HeightAt = () => 0): Props {
  const group = new Group();
  group.name = `props:${scene.id}`;
  const { instanced, single } = groupProps(scene.props);
  for (const model of INSTANCED_MODELS) {
    const indices = instanced.get(model);
    if (indices) group.add(...buildInstanced(model, indices, scene.props, heightAt));
  }
  const merged = buildMerged(single, scene.props, heightAt);
  if (merged) group.add(merged);

  return {
    group,
    dispose() {
      // Instanced part geometries and the materials are shared module-wide; only per-scene data
      // is freed here.
      for (const child of group.children) {
        if (child instanceof InstancedMesh) child.dispose();
      }
      merged?.geometry.dispose();
      group.removeFromParent();
    },
  };
}
