/**
 * Procedural low-poly props of a zone scene (placeholder art from primitives, no assets): the look
 * before M4.3, kept for the `low` preset and as the fallback while (or when failing) to load the
 * GLB props of `world/prop-layer.ts`.
 * Many small repeated props (trees, bushes, rocks) are drawn with one `InstancedMesh` per model
 * part; the few large ones (houses, walls, gate, fences, well, bridge, stalls, ruined tower) are
 * merged into one vertex-coloured mesh per model (so a model can be hidden once its GLB look is
 * ready); signposts have their own builder (`signposts.ts`). Props are decoration only:
 * collision comes from the map's `collision` layer on the server.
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
  type Object3D,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash01 } from './world/ground-palette';
import type { GlowMode, PropPart } from './world/prop-parts';
import { regionPropPrimitives } from './world/region-props';

/** Models drawn with instancing (small, numerous, roughly round). */
export const INSTANCED_MODELS = [
  'tree_pine',
  'tree_oak',
  'bush',
  'rock_small',
  'rock_large',
  // M6.2: hand-placed trees and reeds of the new regions (the scatter draws the rest).
  'tree_birch',
  'tree_dead',
  'tree_twisted',
  'reeds',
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
  // M4.3: ruined watchtower (GLB `asset.ruin_tower`; procedural broken ring as fallback).
  ruin_tower: { width: 6, depth: 6, height: 7 },
  // M6.2 (docs/milestones/M6.2.md §3.6): reference sizes; collision radii are in docs/maps.md.
  // Placeholder values from the designer, W3 owns the final look (procedural fallback + GLB).
  waystone: { width: 1.4, depth: 1.4, height: 3.2 },
  // Round 2: 42 m (was 55: it towered over the mountains like a scale error).
  // M6.2 round 4: 30 m (was 42): it hovered in the forest fog like a cardboard cut-out.
  tree_giant: { width: 7.5, depth: 7.5, height: 30 },
  tree_dead: { width: 2.4, depth: 2.4, height: 5 },
  tree_twisted: { width: 3.4, depth: 3.4, height: 5.5 },
  tree_birch: { width: 2.4, depth: 2.4, height: 6 },
  reeds: { width: 1.6, depth: 1.6, height: 1.6 },
  ruin_arch: { width: 6, depth: 1.6, height: 6 },
  ruin_wall: { width: 4, depth: 1, height: 3 },
  ruin_column: { width: 1.2, depth: 1.2, height: 4.5 },
  statue_stag: { width: 3, depth: 1.6, height: 4 },
  standing_stone: { width: 1.2, depth: 0.8, height: 3.4 },
  dock: { width: 3, depth: 12, height: 0.6 },
  fortress_tower: { width: 6, depth: 6, height: 12 },
  fortress_wall: { width: 6, depth: 1.6, height: 5 },
  palisade: { width: 4, depth: 0.5, height: 3 },
  campfire: { width: 1.4, depth: 1.4, height: 0.8 },
  tent: { width: 3.4, depth: 3, height: 2.4 },
  waterfall: { width: 12, depth: 2, height: 30 },
  // M6.3 (docs/milestones/M6.3.md §5): reference sizes of the town kit; map-gen writes real sizes
  // on every building and wall. Drawn by render/town (`TOWN_PROP_MODELS`), never here.
  town_house: { width: 9, depth: 8, height: 8 },
  town_hall: { width: 14.5, depth: 12, height: 13 },
  temple: { width: 18, depth: 14, height: 15 },
  inn: { width: 14, depth: 13.5, height: 11.5 },
  smithy: { width: 10.5, depth: 10, height: 8 },
  warehouse: { width: 14, depth: 11.5, height: 9 },
  shed: { width: 4, depth: 3.5, height: 3 },
  windmill: { width: 9, depth: 9, height: 14 },
  lighthouse: { width: 10, depth: 10, height: 26 },
  town_wall: { width: 12, depth: 1.8, height: 6 },
  town_gate: { width: 10, depth: 4, height: 9 },
  round_tower: { width: 8, depth: 8, height: 10 },
  quay_wall: { width: 12, depth: 1.5, height: 3.5 },
  fountain: { width: 5.2, depth: 5.2, height: 4.5 },
  market_stall: { width: 3, depth: 2, height: 2.6 },
  lamp_post: { width: 0.4, depth: 0.4, height: 3.2 },
  garden_bed: { width: 4, depth: 1.6, height: 0.5 },
  hedge: { width: 4, depth: 0.8, height: 1.1 },
  planter: { width: 1, depth: 1, height: 0.9 },
  clothes_line: { width: 5, depth: 0.3, height: 4 },
  crane: { width: 3, depth: 6, height: 8 },
  boat: { width: 2, depth: 5.5, height: 1.4 },
  bollard: { width: 0.5, depth: 0.5, height: 0.8 },
  net_rack: { width: 4, depth: 0.8, height: 2 },
  salt_pan: { width: 11.5, depth: 12.5, height: 0.3 },
  hay_stack: { width: 2.6, depth: 2.6, height: 2.4 },
  wagon: { width: 2, depth: 4, height: 1.8 },
  bench: { width: 1.8, depth: 0.6, height: 0.9 },
  clutter: { width: 1.6, depth: 1.2, height: 1.1 },
  shop_sign: { width: 0.9, depth: 0.2, height: 0.9 },
  shipwreck: { width: 8, depth: 22, height: 7 },
  rubble: { width: 14, depth: 10, height: 3 },
  // Drawn by `fame-totems.ts`, never here.
  fame_totem: { width: 1.1, depth: 1.1, height: 3.7 },
};

/**
 * Indices into `scene.props`, split into instanced groups per model and merged single props.
 * Signposts are left out: `signposts.ts` draws them (shared poles, text labels).
 */
export interface PropGroups {
  instanced: Map<InstancedModel, number[]>;
  single: number[];
}

export function groupProps(
  props: readonly MapProp[],
  skip: ReadonlySet<PropModel> | null = null,
): PropGroups {
  const instanced = new Map<InstancedModel, number[]>();
  const single: number[] = [];
  props.forEach((prop, index) => {
    if (prop.model === 'signpost' || skip?.has(prop.model)) return;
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
  // M6.2
  birchBark: 0xe8e2d4,
  birchLeaf: 0x8fb04a,
  barkGrey: 0x7d776d,
  barkDark: 0x4a3626,
  twisted: 0x3d5a35,
  reed: 0x9a9a52,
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
  // M6.2 (docs/milestones/M6.2.md §3.6): stand-ins until the `region` GLB variants load.
  tree_birch: [
    {
      geometry: placed(new CylinderGeometry(0.11, 0.16, 3.6, 6), 1.8),
      color: COLORS.birchBark,
      jitter: 0.05,
    },
    {
      geometry: placed(new IcosahedronGeometry(0.95, 1), 4.3, 1.45),
      color: COLORS.birchLeaf,
      jitter: 0.12,
    },
  ],
  tree_dead: [
    {
      geometry: placed(new CylinderGeometry(0.13, 0.28, 4.2, 6), 2.1),
      color: COLORS.barkGrey,
      jitter: 0.08,
    },
    {
      geometry: placed(new ConeGeometry(0.9, 1.6, 4), 3.6, 1),
      color: COLORS.barkGrey,
      jitter: 0.08,
    },
  ],
  tree_twisted: [
    {
      geometry: placed(new CylinderGeometry(0.15, 0.3, 3, 6), 1.5),
      color: COLORS.barkDark,
      jitter: 0.08,
    },
    {
      geometry: placed(new IcosahedronGeometry(1.3, 1), 3.8, 0.7),
      color: COLORS.twisted,
      jitter: 0.14,
    },
  ],
  reeds: [
    {
      geometry: placed(new ConeGeometry(0.45, 1.5, 5), 0.75),
      color: COLORS.reed,
      jitter: 0.12,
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

// --- M6.2 glowing parts (waystone runes, fortress windows, campfires) ---------------------------

/** Attribute of the merged props: emissive rgb + glow mode. */
export const GLOW_ATTRIBUTE = 'propGlow';
const GLOW_CODE: Readonly<Record<GlowMode, number>> = { always: 1, night: 2, flicker: 3 };
/**
 * Uniforms of the merged prop material (module-wide like the material itself); the world scene
 * copies the atmosphere's night lights and time into them every frame (`syncPropAtmosphere`).
 */
export const PROP_GLOW_UNIFORMS = {
  propNightLights: { value: 0 },
  propTime: { value: 0 },
  /** R2.3: how high open fires burn, 1 = as always. */
  propFires: { value: 1 },
};

/** Copies the atmosphere's night-light level and time into the prop glow uniforms. */
export function syncPropAtmosphere(nightLights: number, timeS: number, fires = 1): void {
  PROP_GLOW_UNIFORMS.propFires.value = fires;
  PROP_GLOW_UNIFORMS.propNightLights.value = nightLights;
  PROP_GLOW_UNIFORMS.propTime.value = timeS;
}

mergedMaterial.customProgramCacheKey = () => 'props-merged-glow';
mergedMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.propNightLights = PROP_GLOW_UNIFORMS.propNightLights;
  shader.uniforms.propTime = PROP_GLOW_UNIFORMS.propTime;
  shader.uniforms.propFires = PROP_GLOW_UNIFORMS.propFires;
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>\nattribute vec4 ${GLOW_ATTRIBUTE};\nvarying vec4 vPropGlow;\nvarying float vPropPhase;`,
    )
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>\nvPropGlow = ${GLOW_ATTRIBUTE};\nvPropPhase = dot(position.xz, vec2(1.7, 2.3));`,
    );
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      '#include <common>\nuniform float propNightLights;\nuniform float propTime;\nuniform float propFires;\nvarying vec4 vPropGlow;\nvarying float vPropPhase;',
    )
    .replace(
      '#include <emissivemap_fragment>',
      [
        '#include <emissivemap_fragment>',
        'if (vPropGlow.a > 0.5) {',
        '  float propK = 1.0;',
        '  if (vPropGlow.a > 2.5) propK = ( 1.6 + 0.5 * sin(propTime * 11.0 + vPropPhase) + 0.3 * sin(propTime * 23.0 + vPropPhase * 1.7) ) * propFires;',
        '  else if (vPropGlow.a > 1.5) propK = propNightLights * 2.2;',
        '  else propK = 0.55 + propNightLights * 1.4;',
        '  totalEmissiveRadiance += vPropGlow.rgb * propK;',
        '}',
      ].join('\n'),
    );
};

/** Height of the ground under a prop (terrain surface); 0 without terrain. */
export type HeightAt = (x: number, z: number) => number;

/** Placement of an instanced (round, facing-independent) prop: ground position, yaw and size jitter. */
export interface InstancedPlacement {
  readonly position: Vector3;
  readonly yaw: number;
  /** Relative size factor (1 ± SCALE_JITTER). */
  readonly jitter: number;
}

/** Sink so the base never floats on uneven ground (m). */
export const PROP_SINK_M = 0.05;

/** Deterministic placement of instanced prop `index` (shared by the procedural and GLB looks). */
export function instancedPlacement(
  prop: MapProp,
  index: number,
  heightAt: HeightAt,
): InstancedPlacement {
  return {
    position: new Vector3(prop.x, heightAt(prop.x, prop.z) - PROP_SINK_M, prop.z),
    yaw: prop.rot + hash01(index, 0, RANDOM_YAW) * Math.PI * 2,
    jitter: 1 + (hash01(index, 0, SCALE_SALT) * 2 - 1) * SCALE_JITTER,
  };
}

/** Instance transform of prop `index` (position on the ground, yaw jitter, scale jitter). */
export function instanceMatrix(
  prop: MapProp,
  index: number,
  heightAt: HeightAt,
  out = new Matrix4(),
): Matrix4 {
  const { position, yaw, jitter } = instancedPlacement(prop, index, heightAt);
  const scale = propScale(prop).multiplyScalar(jitter);
  return out.compose(position, new Quaternion().setFromEuler(new Euler(0, yaw, 0)), scale);
}

/** Salt of the vegetation-density thinning threshold (`densityThreshold`). */
const DENSITY_SALT = 9;

/**
 * Thinning threshold of prop `index` in [0, 1): with `vegetationDensity` d the prop is drawn when
 * its threshold is below d (deterministic, the same bushes disappear first on every load).
 */
export function densityThreshold(index: number): number {
  return hash01(index, 0, DENSITY_SALT);
}

/** Models thinned by `vegetationDensity` (rocks and trees block movement, so they always stay). */
export const THINNED_MODELS: ReadonlySet<PropModel> = new Set(['bush', 'reeds']);

/**
 * Prop indices reordered so the ones kept at any density come first (ascending threshold);
 * `keptCount(sorted, d)` is then the instance count to draw.
 */
export function thinningOrder(indices: readonly number[]): number[] {
  return [...indices].sort((a, b) => densityThreshold(a) - densityThreshold(b) || a - b);
}

/** How many props of a `thinningOrder` list are drawn at `density` (0–1). */
export function keptCount(sorted: readonly number[], density: number): number {
  const d = Number.isFinite(density) ? Math.min(Math.max(density, 0), 1) : 1;
  if (d >= 1) return sorted.length;
  let count = 0;
  while (count < sorted.length && densityThreshold(sorted[count] as number) < d) count++;
  return count;
}

function buildInstanced(
  model: InstancedModel,
  unordered: readonly number[],
  props: readonly MapProp[],
  heightAt: HeightAt,
): InstancedMesh[] {
  const indices = THINNED_MODELS.has(model) ? thinningOrder(unordered) : unordered;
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

export type { GlowMode, PropPart } from './world/prop-parts';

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

/** Real size of a prop (map size or the model default, times `scale`), metres. */
export function propSize(prop: MapProp): { width: number; depth: number; height: number } {
  return sizeOf(prop);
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
    box(width, 0.28, depth - 0.1, 0, deckTop - 0.17, 0, COLORS.woodDark),
    box(width, 0.12, 0.14, 0, deckTop + rail, -z, COLORS.woodDark),
    box(width, 0.12, 0.14, 0, deckTop + rail, z, COLORS.woodDark),
  ];
  // M6.4: boards across the way.
  const boards = Math.max(4, Math.round(width / 0.9));
  for (let i = 0; i < boards; i++)
    parts.push(
      box(
        width / boards - 0.1,
        0.1,
        depth,
        -width / 2 + ((i + 0.5) * width) / boards,
        deckTop - 0.03,
        0,
        COLORS.wood,
      ),
    );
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

/** Wall pieces of the procedural ruined tower (a broken ring of stone). */
const RUIN_PIECES = 10;

function ruinTowerPrimitives(prop: MapProp, index: number): PropPart[] {
  const { width, depth, height } = sizeOf(prop);
  const radius = Math.min(width, depth) / 2 - 0.5;
  const thickness = 0.9;
  const parts: PropPart[] = [];
  const pieceLength = ((2 * Math.PI * radius) / RUIN_PIECES) * 1.05;
  for (let i = 0; i < RUIN_PIECES; i++) {
    const broken = hash01(index, i, 11);
    // Two pieces are missing entirely (the gap), the rest crumble to random heights.
    if (i === 3 || i === 4) continue;
    const pieceHeight = height * (0.25 + 0.75 * broken * broken);
    const angle = (i / RUIN_PIECES) * Math.PI * 2;
    const geometry = new BoxGeometry(pieceLength, pieceHeight, thickness);
    geometry.translate(0, pieceHeight / 2, 0);
    geometry.rotateY(-angle + Math.PI / 2);
    geometry.translate(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
    parts.push({ geometry, color: broken < 0.5 ? COLORS.stone : COLORS.stoneDark });
  }
  // Fallen blocks inside the ring.
  parts.push(box(1.1, 0.6, 0.8, -0.6, 0.3, 0.4, COLORS.stoneDark));
  parts.push(box(0.8, 0.5, 0.7, 0.9, 0.25, -0.5, COLORS.stone));
  return parts;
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
    case 'ruin_tower':
      return ruinTowerPrimitives(prop, index);
    default:
      // M6.2 models (region-props.ts); anything else (signposts, instanced models) has none.
      return regionPropPrimitives(prop, index, sizeOf(prop)) ?? [];
  }
}

/** A `dock` from this height on is a pier to walk on (m). */
const PIER_M = 0.5;

/**
 * M6.2: base height of a sized prop. Bridges rest on the higher of their two ends (the road on
 * both banks; 0 in the flat valley, as before), everything else stands on the ground under its
 * centre, sunk by `PROP_SINK_M`.
 */
export function propBaseY(prop: MapProp, heightAt: HeightAt): number {
  // M4.17: one walks on the boards of a pier, not in them; low planks at a bank only lie there.
  if (prop.model === 'dock' && sizeOf(prop).height >= PIER_M)
    return heightAt(prop.x, prop.z) - sizeOf(prop).height;
  if (prop.model !== 'bridge') return heightAt(prop.x, prop.z) - PROP_SINK_M;
  const half = (sizeOf(prop).width / 2) * 0.9;
  const dx = Math.cos(prop.rot) * half;
  const dz = -Math.sin(prop.rot) * half;
  const a = heightAt(prop.x + dx, prop.z + dz);
  const b = heightAt(prop.x - dx, prop.z - dz);
  const ends = Math.max(a, b);
  return Number.isFinite(ends) && Math.abs(ends) > 1e-6 ? ends : 0;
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
  // M6.2: rgb = emissive colour, a = glow mode (0 none, 1 always, 2 night, 3 flicker).
  const glow = new Float32Array(count * 4);
  if (part.glow) {
    const emissive = new Color(part.glow.color);
    const mode = GLOW_CODE[part.glow.mode];
    for (let i = 0; i < count; i++) {
      emissive.toArray(glow, i * 4);
      glow[i * 4 + 3] = mode;
    }
  }
  geometry.setAttribute(GLOW_ATTRIBUTE, new Float32BufferAttribute(glow, 4));
  return geometry;
}

function buildMerged(
  model: PropModel,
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
    // rests level on its banks (its deck height is part of the model; y = 0 in the valley).
    const y = propBaseY(prop, heightAt);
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
  mesh.name = `props:${model}`;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export interface Props {
  readonly group: Group;
  /** Objects drawing each model (procedural look); empty models are absent. */
  readonly byModel: ReadonlyMap<PropModel, readonly Object3D[]>;
  /** Shows or hides every object of a model (the GLB look of `prop-layer.ts` replaces it). */
  setModelVisible(model: PropModel, visible: boolean): void;
  /** `RenderQuality.vegetationDensity`: draws only the kept share of the thinned models. */
  setDensity(density: number): void;
  dispose(): void;
}

/**
 * Builds every prop of `scene`, standing on `heightAt`. M6.2: `skip` = models another layer draws
 * (the world scene hands trees, bushes, rocks and reeds to the vegetation layer, `scatter-layer.ts`).
 */
export function buildProps(
  scene: ZoneScene,
  heightAt: HeightAt = () => 0,
  skip: ReadonlySet<PropModel> | null = null,
): Props {
  const group = new Group();
  group.name = `props:${scene.id}`;
  const byModel = new Map<PropModel, Object3D[]>();
  const thinned: { mesh: InstancedMesh; sorted: number[] }[] = [];
  const { instanced, single } = groupProps(scene.props, skip);
  for (const model of INSTANCED_MODELS) {
    const indices = instanced.get(model);
    if (!indices) continue;
    const meshes = buildInstanced(model, indices, scene.props, heightAt);
    if (meshes.length > 0) group.add(...meshes);
    byModel.set(model, meshes);
    if (THINNED_MODELS.has(model)) {
      const sorted = thinningOrder(indices);
      for (const mesh of meshes) thinned.push({ mesh, sorted });
    }
  }
  const singleByModel = new Map<PropModel, number[]>();
  for (const index of single) {
    const model = (scene.props[index] as MapProp).model;
    const list = singleByModel.get(model) ?? [];
    list.push(index);
    singleByModel.set(model, list);
  }
  const merged: Mesh[] = [];
  for (const [model, indices] of singleByModel) {
    const mesh = buildMerged(model, indices, scene.props, heightAt);
    if (!mesh) continue;
    group.add(mesh);
    merged.push(mesh);
    byModel.set(model, [mesh]);
  }

  return {
    group,
    byModel,
    setModelVisible(model, visible) {
      for (const object of byModel.get(model) ?? []) object.visible = visible;
    },
    setDensity(density) {
      for (const { mesh, sorted } of thinned) mesh.count = keptCount(sorted, density);
    },
    dispose() {
      // Instanced part geometries and the materials are shared module-wide; only per-scene data
      // is freed here.
      for (const child of group.children) {
        if (child instanceof InstancedMesh) child.dispose();
      }
      for (const mesh of merged) mesh.geometry.dispose();
      group.removeFromParent();
    },
  };
}
