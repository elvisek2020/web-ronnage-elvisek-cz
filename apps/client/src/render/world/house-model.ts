/**
 * Textured procedural buildings of the GLB prop look (M4.3 §8.3): houses keep the box shape from
 * the map size (the collision footprint) but are built from four textured materials – plaster
 * walls (`wall`), timber framing (`timber`), a tiled roof (`roof`) and a stone plinth (`base`) –
 * and the bridge gets planks and stone abutments. Every part of all props is merged into one
 * mesh per material (a handful of draw calls for the whole town). Geometry only; the materials
 * and textures come from the caller.
 */
import type { MapProp } from '@ronnage/content-schema';
import {
  BoxGeometry,
  BufferGeometry,
  Color,
  Euler,
  Float32BufferAttribute,
  Matrix4,
  Quaternion,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { prismGeometry, propBaseY, propSize, type HeightAt } from '../props';
import { hash01 } from '../terrain';
import { HOUSE_PLINTH_M, houseShape, planarUvs } from './prop-placement';

/** Material slots of a textured house (`PropVisual.textures` keys). */
export const HOUSE_TEXTURE_KEYS = ['wall', 'timber', 'roof', 'base'] as const;
export type HouseTextureKey = (typeof HOUSE_TEXTURE_KEYS)[number];
/** Material slots of the textured bridge. */
export const BRIDGE_TEXTURE_KEYS = ['planks', 'base'] as const;
export type BridgeTextureKey = (typeof BRIDGE_TEXTURE_KEYS)[number];

/** Metres per texture repeat of each slot. */
export const TEXTURE_REPEAT_M: Readonly<Record<HouseTextureKey | BridgeTextureKey, number>> = {
  wall: 2.5,
  timber: 1.6,
  roof: 2.2,
  base: 1.6,
  planks: 1.8,
};

/** Fallback colours when a slot's texture did not load (the pre-M4.3 palette). */
export const SLOT_COLORS: Readonly<Record<HouseTextureKey | BridgeTextureKey, number>> = {
  wall: 0xd8cdb4,
  timber: 0x6d4c33,
  roof: 0x9c4a32,
  base: 0xa8a294,
  planks: 0x8b6a45,
};

/** Per-house tints multiplied into the textures (variety without more textures). */
// Round 3: clearly different roofs (fired clay, weathered brown, dark slate-red) and plasters
// (lime white, ochre, cool grey) so the start town is no row of identical barracks.
const ROOF_TINTS = [0xffffff, 0xb8977a, 0x8d8f96] as const;
const WALL_TINTS = [0xffffff, 0xf2d9ae, 0xdde2e4] as const;

interface Part {
  geometry: BufferGeometry;
  tint: number;
}

type Parts<K extends string> = Record<K, Part[]>;

function boxAt(w: number, h: number, d: number, x: number, y: number, z: number): BufferGeometry {
  const geometry = new BoxGeometry(w, h, d).toNonIndexed();
  geometry.translate(x, y, z);
  return geometry;
}

/** Splits the prism of `prismGeometry` into its two gable triangles and the slopes + underside. */
function splitPrism(prism: BufferGeometry): { gables: BufferGeometry; slopes: BufferGeometry } {
  const position = prism.getAttribute('position');
  const take = (from: number, to: number) => {
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      'position',
      new Float32BufferAttribute(Array.from(position.array).slice(from * 3, to * 3), 3),
    );
    geometry.computeVertexNormals();
    return geometry;
  };
  return { gables: take(0, 6), slopes: take(6, position.count) };
}

/** The four material groups of one house in its local frame (front = +z). */
export function housePartsLocal(prop: MapProp, index: number): Parts<HouseTextureKey> {
  const shape = houseShape(prop);
  const { width, depth, walls, roofHeight, alongZ, length, span } = shape;
  const wallTint = WALL_TINTS[Math.floor(hash01(index, 6, 7) * WALL_TINTS.length)] ?? 0xffffff;
  const roofTint = ROOF_TINTS[Math.floor(hash01(index, 1, 7) * ROOF_TINTS.length)] ?? 0xffffff;
  const plinth = Math.min(HOUSE_PLINTH_M, walls * 0.2);
  const post = 0.24;
  const beam = 0.22;

  const parts: Parts<HouseTextureKey> = { wall: [], timber: [], roof: [], base: [] };
  parts.base.push({
    geometry: boxAt(width + 0.16, plinth, depth + 0.16, 0, plinth / 2, 0),
    tint: 0xffffff,
  });
  parts.wall.push({
    geometry: boxAt(width, walls - plinth, depth, 0, plinth + (walls - plinth) / 2, 0),
    tint: wallTint,
  });

  // Timber framing: corner posts, a beam band under the eaves and one at the floor line, middle
  // posts on long walls.
  const timber = (geometry: BufferGeometry) => parts.timber.push({ geometry, tint: 0xffffff });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      timber(
        boxAt(
          post,
          walls - plinth,
          post,
          (sx * width) / 2,
          plinth + (walls - plinth) / 2,
          (sz * depth) / 2,
        ),
      );
    }
  }
  timber(boxAt(width + 0.08, beam, depth + 0.08, 0, walls - beam / 2, 0));
  timber(boxAt(width + 0.06, beam * 0.8, depth + 0.06, 0, plinth + beam * 0.4, 0));
  if (width >= 8) {
    for (const x of [-width / 4, width / 4]) {
      for (const z of [-depth / 2, depth / 2])
        timber(boxAt(post * 0.8, walls - plinth, post * 0.8, x, plinth + (walls - plinth) / 2, z));
    }
  }
  if (depth >= 8) {
    for (const z of [-depth / 4, depth / 4]) {
      for (const x of [-width / 2, width / 2])
        timber(boxAt(post * 0.8, walls - plinth, post * 0.8, x, plinth + (walls - plinth) / 2, z));
    }
  }

  // Roof: slopes get the roof texture; the gables become plaster pentagons in the wall planes.
  const prism = prismGeometry(length, span, roofHeight);
  const { gables, slopes } = splitPrism(prism);
  prism.dispose();
  gables.dispose();
  if (alongZ) slopes.rotateY(Math.PI / 2);
  slopes.translate(0, walls, 0);
  parts.roof.push({ geometry: slopes, tint: roofTint });
  const wallSpan = alongZ ? width : depth;
  const ridgeHalf = (alongZ ? depth : width) / 2;
  const eave = roofHeight * (1 - wallSpan / span);
  for (const end of [-1, 1]) {
    const gable = gablePentagon(wallSpan, eave, roofHeight, end);
    // +x → +z, so end 1 (at +z) still faces outwards.
    if (alongZ) gable.rotateY(-Math.PI / 2);
    gable.translate(alongZ ? 0 : end * ridgeHalf, walls, alongZ ? end * ridgeHalf : 0);
    parts.wall.push({ geometry: gable, tint: wallTint });
  }
  return parts;
}

/**
 * Gable end in the x = 0 plane (before placement): base `span` wide along z at y = 0, sides up to
 * `eave`, apex at `apex`; facing +x (end 1) or -x (end -1).
 */
function gablePentagon(span: number, eave: number, apex: number, end: number): BufferGeometry {
  const s = span / 2;
  // Fan around the apex: (-s,0) (s,0) (s,eave) (0,apex) (-s,eave), counter-clockwise seen from +x.
  const ring: Array<[number, number]> = [
    [s, 0],
    [-s, 0],
    [-s, eave],
    [0, apex],
    [s, eave],
  ];
  const ordered = end > 0 ? ring : [...ring].reverse();
  const positions: number[] = [];
  for (let i = 1; i + 1 < ordered.length; i++) {
    for (const [z, y] of [ordered[0], ordered[i], ordered[i + 1]] as Array<[number, number]>) {
      positions.push(0, y, z);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** The two material groups of the textured bridge (deck, rails and posts; stone abutments). */
export function bridgePartsLocal(prop: MapProp): Parts<BridgeTextureKey> {
  const { width, depth, height } = propSize(prop);
  const deckTop = 0.12;
  const rail = height;
  const z = depth / 2 - 0.15;
  const parts: Parts<BridgeTextureKey> = { planks: [], base: [] };
  const plank = (geometry: BufferGeometry) => parts.planks.push({ geometry, tint: 0xffffff });
  plank(boxAt(width, 0.3, depth, 0, deckTop - 0.15, 0));
  plank(boxAt(width, 0.12, 0.14, 0, deckTop + rail, -z));
  plank(boxAt(width, 0.12, 0.14, 0, deckTop + rail, z));
  const posts = Math.max(2, Math.round(width / 2.5) + 1);
  for (let i = 0; i < posts; i++) {
    const x = -width / 2 + 0.1 + ((width - 0.2) * i) / (posts - 1);
    plank(boxAt(0.16, rail, 0.16, x, deckTop + rail / 2, -z));
    plank(boxAt(0.16, rail, 0.16, x, deckTop + rail / 2, z));
  }
  // Stone abutments under both ends (down into the stream bank).
  for (const end of [-1, 1]) {
    parts.base.push({
      geometry: boxAt(1.2, 0.9, depth + 0.3, end * (width / 2 - 0.4), -0.32, 0),
      tint: 0xffffff,
    });
  }
  return parts;
}

/** Bakes UVs (local frame), a tint colour attribute and the world transform into one geometry. */
function finishPart(part: Part, repeatM: number, world: Matrix4): BufferGeometry {
  const source = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry;
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', source.getAttribute('position').clone());
  planarUvs(geometry, repeatM);
  geometry.applyMatrix4(world);
  geometry.computeVertexNormals();
  const count = geometry.getAttribute('position').count;
  const color = new Color(part.tint);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  if (source !== part.geometry) source.dispose();
  return geometry;
}

/**
 * Merged world-space geometry per material slot over every prop of `indices` (built by `partsOf`
 * in the prop's local frame). Slots without parts are absent.
 */
export function mergeTexturedProps<K extends string>(
  indices: readonly number[],
  props: readonly MapProp[],
  heightAt: HeightAt,
  partsOf: (prop: MapProp, index: number) => Parts<K>,
  repeatOf: (key: K) => number,
): Map<K, BufferGeometry> {
  const pieces = new Map<K, BufferGeometry[]>();
  const world = new Matrix4();
  const rotation = new Quaternion();
  const unit = new Vector3(1, 1, 1);
  for (const index of indices) {
    const prop = props[index] as MapProp;
    // M6.2: bridges rest on their banks (0 in the flat valley, as before).
    const y = propBaseY(prop, heightAt);
    rotation.setFromEuler(new Euler(0, prop.rot, 0));
    world.compose(new Vector3(prop.x, y, prop.z), rotation, unit);
    const parts = partsOf(prop, index);
    for (const key of Object.keys(parts) as K[]) {
      for (const part of parts[key]) {
        const list = pieces.get(key) ?? [];
        list.push(finishPart(part, repeatOf(key), world));
        pieces.set(key, list);
        part.geometry.dispose();
      }
    }
  }
  const merged = new Map<K, BufferGeometry>();
  for (const [key, list] of pieces) {
    const geometry = mergeGeometries(list, false);
    for (const piece of list) piece.dispose();
    if (!geometry) continue;
    geometry.computeBoundingSphere();
    merged.set(key, geometry);
  }
  return merged;
}
