/**
 * Triangle selection by skinning weights (docs/milestones/M4.3.md §4.2.1, docs/assets.md): cuts
 * the base body mesh into the pieces a character needs (head and neck for the body asset, hands or
 * upper chest for outfits that leave them bare). A triangle is kept when at least one of its
 * vertices is dominated (largest weight) by one of the kept joints, so the cut edge reaches a
 * little under the neighbouring clothing instead of leaving a gap.
 */
import type { Primitive, Skin } from '@gltf-transform/core';
import { compactPrimitive } from '@gltf-transform/functions';

/** Name of the joint with the largest weight per vertex (`undefined` without skinning data). */
export function dominantJoints(prim: Primitive, skin: Skin): (string | undefined)[] {
  const joints = prim.getAttribute('JOINTS_0');
  const weights = prim.getAttribute('WEIGHTS_0');
  const position = prim.getAttribute('POSITION');
  const count = position?.getCount() ?? 0;
  if (!joints || !weights) return new Array<string | undefined>(count).fill(undefined);
  const names = skin.listJoints().map((joint) => joint.getName());
  const j: number[] = [];
  const w: number[] = [];
  const out: (string | undefined)[] = [];
  for (let i = 0; i < count; i++) {
    joints.getElement(i, j);
    weights.getElement(i, w);
    let best = -1;
    let bestWeight = -1;
    for (let k = 0; k < j.length; k++) {
      const weight = w[k] ?? 0;
      if (weight > bestWeight) {
        bestWeight = weight;
        best = j[k] ?? -1;
      }
    }
    out.push(best >= 0 ? names[best] : undefined);
  }
  return out;
}

/**
 * Keep only triangles with at least one vertex dominated by a joint in `keep`; unused vertices
 * are compacted away. Returns the number of triangles kept.
 */
export function keepTrianglesByJoints(
  prim: Primitive,
  skin: Skin,
  keep: ReadonlySet<string>,
  minY?: number,
): number {
  const dominant = dominantJoints(prim, skin);
  const position = prim.getAttribute('POSITION');
  const el: number[] = [];
  const above = (vertex: number): boolean =>
    minY === undefined || !position || (position.getElement(vertex, el)[1] ?? 0) >= minY;
  const indices = prim.getIndices();
  if (!indices) throw new Error('keepTrianglesByJoints needs an indexed primitive');
  const count = indices.getCount();
  const kept: number[] = [];
  for (let t = 0; t + 2 < count; t += 3) {
    const tri = [indices.getScalar(t), indices.getScalar(t + 1), indices.getScalar(t + 2)];
    const any = tri.some((vertex) => {
      const name = dominant[vertex];
      return name !== undefined && keep.has(name);
    });
    if (any && tri.every(above)) kept.push(...tri);
  }
  const IndexArray = dominant.length > 65535 ? Uint32Array : Uint16Array;
  indices.setArray(new IndexArray(kept));
  compactPrimitive(prim);
  return kept.length / 3;
}

/** Move every vertex `distance` metres against its normal (shrinks a piece under clothing). */
export function insetAlongNormals(prim: Primitive, distance: number): void {
  if (distance === 0) return;
  const position = prim.getAttribute('POSITION');
  const normal = prim.getAttribute('NORMAL');
  if (!position || !normal) return;
  const p: number[] = [];
  const n: number[] = [];
  for (let i = 0; i < position.getCount(); i++) {
    position.getElement(i, p);
    normal.getElement(i, n);
    position.setElement(
      i,
      [0, 1, 2].map((k) => (p[k] ?? 0) - (n[k] ?? 0) * distance),
    );
  }
}
