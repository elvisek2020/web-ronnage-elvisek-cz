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

/**
 * The walls end so much above the timber under the eaves (m). At one height both lids fought for every pixel once the roof gave way to the camera
 * (`roof-fade.ts`); under a whole roof nobody sees either of them.
 */
const WALL_LID_M = 0.01;

/** Breadth of a board of a bridge deck (m). */
const BOARD_M = 0.5;

interface Part {
  geometry: BufferGeometry;
  tint: number;
  /** The grain of the wood runs along local z instead of x (M6.4: boards across a deck). */
  across?: boolean;
  /**
   * M6.4: rows of the wood trim sheet the part is cut from (`v` from, to) and a shift along the grain. Without it the
   * part runs over the whole sheet, its end grain and iron band included.
   */
  strip?: readonly [from: number, to: number, shift: number];
}

/** Rows of `asset.tex_wood_trim`: pale weathered boards and dark timber (v grows upwards). */
const BOARD_ROWS = [0.705, 0.985] as const;
const TIMBER_ROWS = [0.4, 0.68] as const;

/** Moves the texture rows of every face (two triangles) into the strip. */
function cutFromStrip(geometry: BufferGeometry, [from, to, shift]: NonNullable<Part['strip']>) {
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i += 6) {
    let low = Number.POSITIVE_INFINITY;
    let high = Number.NEGATIVE_INFINITY;
    for (let k = i; k < i + 6; k++) {
      low = Math.min(low, uv.getY(k));
      high = Math.max(high, uv.getY(k));
    }
    const scale = Math.min(1, (to - from) / Math.max(high - low, 1e-6));
    const slack = to - from - (high - low) * scale;
    const start = from + slack * (shift - Math.floor(shift));
    for (let k = i; k < i + 6; k++)
      uv.setXY(k, uv.getX(k) + shift, start + (uv.getY(k) - low) * scale);
  }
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
    geometry: boxAt(
      width,
      walls - plinth + WALL_LID_M,
      depth,
      0,
      plinth + (walls - plinth + WALL_LID_M) / 2,
      0,
    ),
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
  const beam = (geometry: BufferGeometry, tint = 0xffffff) =>
    parts.planks.push({
      geometry,
      tint,
      strip: [...TIMBER_ROWS, hash01(parts.planks.length, Math.round(prop.x), 73)],
    });
  // M6.4: boards across the way, each a little different, on three beams along it.
  const boards = Math.max(4, Math.round(width / BOARD_M));
  const pitch = width / boards;
  for (let i = 0; i < boards; i++) {
    const r = hash01(Math.round(prop.x * 10) + i, Math.round(prop.z * 10), 71);
    const shade = 0.78 + 0.24 * r;
    parts.planks.push({
      geometry: boxAt(
        pitch - 0.045,
        0.1,
        depth - 0.03 - 0.12 * hash01(i, Math.round(prop.x), 72),
        -width / 2 + (i + 0.5) * pitch,
        deckTop - 0.05 - 0.012 * r,
        0,
      ),
      tint: new Color(shade, shade * (0.97 + 0.03 * r), shade * 0.95).getHex(),
      across: true,
      strip: [...BOARD_ROWS, r * 3.7],
    });
  }
  for (const side of [-1, 0, 1])
    beam(boxAt(width, 0.24, 0.24, 0, deckTop - 0.22, side * (depth / 2 - 0.45)), 0xb9ab98);
  for (const side of [-z, z]) {
    beam(boxAt(width, 0.12, 0.16, 0, deckTop + rail, side));
    beam(boxAt(width, 0.08, 0.08, 0, deckTop + rail * 0.52, side), 0xd8cdbd);
  }
  const posts = Math.max(2, Math.round(width / 2.5) + 1);
  for (let i = 0; i < posts; i++) {
    const x = -width / 2 + 0.1 + ((width - 0.2) * i) / (posts - 1);
    for (const side of [-z, z]) beam(boxAt(0.16, rail + 0.12, 0.16, x, deckTop + rail / 2, side));
    // Piles in the water under every other post.
    if (i % 2 === 1 && i < posts - 1)
      for (const side of [-1, 1])
        beam(boxAt(0.26, 2.4, 0.26, x, deckTop - 1.45, side * (depth / 2 - 0.45)), 0x9c9082);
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
  if (part.across) geometry.rotateY(Math.PI / 2);
  planarUvs(geometry, repeatM);
  if (part.across) geometry.rotateY(-Math.PI / 2);
  if (part.strip) cutFromStrip(geometry, part.strip);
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
