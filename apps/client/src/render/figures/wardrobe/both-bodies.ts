/**
 * M6.5: a set holds one shape for both bodies. The slender body is a morph target of the sturdy one; it is worked
 * into the vertices once, when the family is loaded, so the graphics card never sees a morph target and every
 * later step (mirror, robe over legs, one mesh a person) works on a plain mesh. The source is never changed.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Quaternion,
  Vector3,
  type InterleavedBufferAttribute,
} from 'three';

type Attribute = BufferAttribute | InterleavedBufferAttribute;
export type NumberArray =
  Int8Array | Int16Array | Uint8Array | Uint16Array | Uint32Array | Float32Array;

/** Steps of the light byte (alpha of the vertex colour) per stop; 128 = the light of the sturdy body. */
const LIGHT_STEPS_PER_STOP = 32;
const LIGHT_NEUTRAL = 128;
/** Vertices at one place whose normals differ less than this step share their faces. */
const NORMAL_STEPS = 32;

/** A copy with arrays of its own: glTF files interleave attributes and share them between meshes. */
export function ownGeometry(source: BufferGeometry): BufferGeometry {
  const geometry = new BufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes) as [string, Attribute][]) {
    geometry.setAttribute(name, ownAttribute(attribute));
  }
  if (source.index) geometry.setIndex(source.index.clone());
  return geometry;
}

function ownAttribute(source: Attribute): BufferAttribute {
  const { itemSize, count, normalized } = source;
  const from = source.array as NumberArray;
  const Type = from.constructor as new (length: number) => NumberArray;
  const array = new Type(count * itemSize);
  const { data, offset } = source as Partial<InterleavedBufferAttribute>;
  const stride = data?.stride ?? itemSize;
  for (let i = 0; i < count; i += 1) {
    for (let c = 0; c < itemSize; c += 1) {
      array[i * itemSize + c] = from[i * stride + (offset ?? 0) + c]!;
    }
  }
  return new BufferAttribute(array, itemSize, normalized);
}

/** The shape of a body: `share` = 0 the stored (sturdy) one, 1 the morph target (slender). A new geometry. */
export function bodyShape(source: BufferGeometry, share: number): BufferGeometry {
  const geometry = ownGeometry(source);
  const move = source.morphAttributes.position?.[0];
  if (!move || share === 0) return geometry;
  const position = geometry.getAttribute('position');
  const groups = sharedVertices(geometry);
  const before = faceSums(geometry, groups);
  for (let i = 0; i < position.count; i += 1) {
    position.setXYZ(
      i,
      position.getX(i) + share * move.getX(i),
      position.getY(i) + share * move.getY(i),
      position.getZ(i) + share * move.getZ(i),
    );
  }
  turnNormals(geometry, before, faceSums(geometry, groups));
  relight(geometry);
  return geometry;
}

/** The alpha of the vertex colour carries the light painted on the slender body against the sturdy one. */
function relight(geometry: BufferGeometry): void {
  const color = geometry.attributes.color;
  if (color?.itemSize !== 4) return;
  for (let i = 0; i < color.count; i += 1) {
    const factor = 2 ** ((color.getW(i) * 255 - LIGHT_NEUTRAL) / LIGHT_STEPS_PER_STOP);
    if (factor === 1) continue;
    color.setXYZ(
      i,
      dim(color.getX(i), factor),
      dim(color.getY(i), factor),
      dim(color.getZ(i), factor),
    );
  }
}

/** An sRGB channel under `factor` times the light. */
function dim(channel: number, factor: number): number {
  const linear = Math.min(srgbToLinear(channel) * factor, 1);
  return linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
}

export function srgbToLinear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

/** For every vertex the first one at the same place with (about) the same normal: seams of the texture. */
function sharedVertices(geometry: BufferGeometry): Uint32Array {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const step = (value: number) => Math.floor(value * NORMAL_STEPS);
  const first = new Map<string, number>();
  const groups = new Uint32Array(position.count);
  for (let i = 0; i < position.count; i += 1) {
    const place = `${position.getX(i)},${position.getY(i)},${position.getZ(i)}`;
    const key = `${place},${step(normal.getX(i))},${step(normal.getY(i))},${step(normal.getZ(i))}`;
    groups[i] = first.get(key) ?? i;
    if (groups[i] === i) first.set(key, i);
  }
  return groups;
}

/** Sum of the (area long) face normals at every vertex; shared vertices count as one. */
function faceSums(geometry: BufferGeometry, groups: Uint32Array): Float32Array {
  const position = geometry.getAttribute('position');
  const index = geometry.index!;
  const sums = new Float32Array(position.count * 3);
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  for (let i = 0; i < index.count; i += 3) {
    const corners = [index.getX(i), index.getX(i + 1), index.getX(i + 2)] as const;
    a.fromBufferAttribute(position, corners[0]);
    b.fromBufferAttribute(position, corners[1]).sub(a);
    c.fromBufferAttribute(position, corners[2]).sub(a);
    b.cross(c);
    for (const vertex of corners) {
      sums[vertex * 3]! += b.x;
      sums[vertex * 3 + 1]! += b.y;
      sums[vertex * 3 + 2]! += b.z;
    }
  }
  for (let i = 0; i < position.count; i += 1) {
    const first = groups[i]!;
    if (first !== i) for (let k = 0; k < 3; k += 1) sums[first * 3 + k]! += sums[i * 3 + k]!;
  }
  for (let i = 0; i < position.count; i += 1) {
    const first = groups[i]!;
    if (first !== i) for (let k = 0; k < 3; k += 1) sums[i * 3 + k] = sums[first * 3 + k]!;
  }
  return sums;
}

/** The stored normals turn as the faces around them turned (creases stay creases). */
function turnNormals(geometry: BufferGeometry, before: Float32Array, after: Float32Array): void {
  const normal = geometry.getAttribute('normal');
  const [from, to, n, turn] = [new Vector3(), new Vector3(), new Vector3(), new Quaternion()];
  for (let i = 0; i < normal.count; i += 1) {
    from.fromArray(before, i * 3).normalize();
    to.fromArray(after, i * 3).normalize();
    if (from.lengthSq() < 0.5 || to.lengthSq() < 0.5) continue;
    n.fromBufferAttribute(normal, i);
    n.applyQuaternion(turn.setFromUnitVectors(from, to)).normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
  }
}

/** A run of the index: first corner and number of corners. */
export type IndexRange = readonly [start: number, count: number];

/** `[first, count, first, count, …]` of a file as pairs. */
export function rangesOf(list: unknown): IndexRange[] {
  if (!Array.isArray(list)) return [];
  const numbers = list as number[];
  return Array.from({ length: Math.floor(numbers.length / 2) }, (_, i) => [
    numbers[i * 2]!,
    numbers[i * 2 + 1]!,
  ]);
}

/**
 * Leaves out triangles that only the other body shows. The run to be mirrored moves with it: its new place is
 * returned (null = nothing to mirror).
 */
export function omitRanges(
  geometry: BufferGeometry,
  omitted: readonly IndexRange[],
  mirrored: IndexRange | null,
): IndexRange | null {
  if (omitted.length === 0) return mirrored;
  const index = geometry.index!;
  const kept: number[] = [];
  let [start, count] = mirrored ?? [0, 0];
  const [from, to] = [start, start + count];
  for (let i = 0; i < index.count; i += 1) {
    if (!omitted.some(([first, length]) => i >= first && i < first + length)) {
      kept.push(index.getX(i));
    } else if (i < from) start -= 1;
    else if (i < to) count -= 1;
  }
  geometry.setIndex(kept);
  return mirrored ? [start, count] : null;
}
