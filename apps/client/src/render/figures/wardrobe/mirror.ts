/**
 * M6.5: pieces that come in pairs are stored once, for the left side; the right half is made once while the family
 * is loaded: x negated, joints of the other side, triangles turned round.
 */
import { BufferAttribute, BufferGeometry } from 'three';
import type { IndexRange, NumberArray } from './both-bodies';

/** `hand_l` ⇄ `hand_r`; a joint in the middle stays. */
export function otherSide(joint: string): string {
  return joint.replace(/_([lr])$/, (_, side: string) => (side === 'l' ? '_r' : '_l'));
}

/** The largest value a normalised integer array holds (−128 has no counterpart). */
function largest(array: NumberArray): number {
  if (array instanceof Int8Array) return 127;
  return array instanceof Int16Array ? 32767 : Number.POSITIVE_INFINITY;
}

/** The geometry with the triangles of `range` repeated on the other side. Throws without the joint for it. */
export function mirrored(
  source: BufferGeometry,
  range: IndexRange,
  joints: readonly string[],
): BufferGeometry {
  const [start, count] = range;
  const index = source.index!;
  const base = source.getAttribute('position').count;
  // Vertices of the repeated triangles, each once.
  const copies = new Map<number, number>();
  const turned: number[] = [];
  for (let i = start; i < start + count; i += 3) {
    for (const corner of [0, 2, 1]) {
      const vertex = index.getX(i + corner);
      let copy = copies.get(vertex);
      if (copy === undefined) {
        copy = base + copies.size;
        copies.set(vertex, copy);
      }
      turned.push(copy);
    }
  }

  const target = new BufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes)) {
    const { itemSize } = attribute;
    const from = attribute.array as NumberArray;
    const Type = from.constructor as new (length: number) => NumberArray;
    const array = new Type((base + copies.size) * itemSize);
    array.set(from);
    for (const [vertex, copy] of copies) {
      array.copyWithin(copy * itemSize, vertex * itemSize, (vertex + 1) * itemSize);
    }
    if (name === 'position' || name === 'normal') {
      const limit = largest(array);
      for (const copy of copies.values()) {
        array[copy * itemSize] = Math.min(-array[copy * itemSize]!, limit);
      }
    }
    target.setAttribute(name, new BufferAttribute(array, itemSize, attribute.normalized));
  }
  swapJoints(target, copies.values(), joints);
  target.setIndex([...Array.from({ length: index.count }, (_, i) => index.getX(i)), ...turned]);
  return target;
}

function swapJoints(
  geometry: BufferGeometry,
  vertices: Iterable<number>,
  joints: readonly string[],
): void {
  const { skinIndex, skinWeight } = geometry.attributes;
  if (!skinIndex || !skinWeight) return;
  const other = joints.map((joint) => joints.indexOf(otherSide(joint)));
  for (const vertex of vertices) {
    for (let k = 0; k < 4; k += 1) {
      if (!(skinWeight.getComponent(vertex, k) > 0)) continue;
      const joint = skinIndex.getComponent(vertex, k);
      const swapped = other[joint] ?? -1;
      if (swapped < 0) throw new Error(`mirror: no joint for the other side of ${joints[joint]}`);
      skinIndex.setComponent(vertex, k, swapped);
    }
  }
}
