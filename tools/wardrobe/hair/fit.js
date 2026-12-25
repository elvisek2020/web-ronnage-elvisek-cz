// Where hair stands out of the cloth of a head piece, measured on the shipped files in the rest pose of a body.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { folders, io, THREE } from '../lib/env.js';

const { Matrix4, Triangle, Vector3 } = THREE;

/** Rest pose of the joints of a shipped body. */
export async function restOf(body) {
  const doc = await io.readBinary(
    new Uint8Array(readFileSync(join(folders.game, 'characters', `body_${body}.glb`))),
  );
  return new Map(
    doc
      .getRoot()
      .listNodes()
      .map((node) => [node.getName(), new Matrix4().fromArray(node.getWorldMatrix())]),
  );
}
/** Stored positions -> metres in the rest pose, for a mesh that hangs on `joint`. */
const unpackOf = (skin, rest, joint) => {
  const at = skin.listJoints().findIndex((node) => node.getName() === joint);
  return rest
    .get(joint)
    .clone()
    .multiply(new Matrix4().fromArray(skin.getInverseBindMatrices().getElement(at, [])));
};
/** Triangles (three points each) of the head piece of a set as `body` wears it, with the mirrored half; null without a head piece. */
export async function headCloth(bytes, body, rest) {
  const doc = await io.readBinary(bytes);
  const node = doc
    .getRoot()
    .listNodes()
    .find((n) => {
      const e = n.getExtras();
      return e.slot === 'head' && e.body === body && e.role === 'armour';
    });
  if (!node) return null;
  const prim = node.getMesh().listPrimitives()[0];
  const [position, move] = [
    prim.getAttribute('POSITION'),
    prim.listTargets()[0].getAttribute('POSITION'),
  ];
  const share = node.getWeights()[0];
  const unpack = unpackOf(node.getSkin(), rest, 'Head');
  const points = Array.from({ length: position.getCount() }, (_, i) => {
    const m = move.getElement(i, []);
    return new Vector3(...position.getElement(i, []).map((x, k) => x + m[k] * share)).applyMatrix4(
      unpack,
    );
  });
  const { omit = [], mirror = [Infinity, 0] } = node.getExtras();
  const index = prim.getIndices().getArray();
  const out = [];
  for (let i = 0; i < index.length; i += 3) {
    if (omit.some((from, r) => r % 2 === 0 && i >= from && i < from + omit[r + 1])) continue;
    const tri = [points[index[i]], points[index[i + 1]], points[index[i + 2]]];
    out.push(tri);
    if (i >= mirror[0]) {
      const [a, b, c] = tri.map((p) => new Vector3(-p.x, p.y, p.z));
      out.push([a, c, b]);
    }
  }
  return out;
}
/** Vertices of a haircut on a body (the test of the shipped files, tools/asset-pipeline/src/wardrobe.test.ts). */
export async function hairPoints(bytes, rest) {
  const doc = await io.readBinary(bytes);
  const node = doc
    .getRoot()
    .listNodes()
    .find((n) => n.getMesh());
  const unpack = unpackOf(node.getSkin(), rest, 'Head');
  const position = node.getMesh().listPrimitives()[0].getAttribute('POSITION');
  return Array.from({ length: position.getCount() }, (_, i) =>
    new Vector3(...position.getElement(i, [])).applyMatrix4(unpack),
  );
}
export const middleOf = (rest) =>
  new Vector3().setFromMatrixPosition(rest.get('Head')).add(new Vector3(0, 0.085, 0));

/**
 * A measure for one head piece: metres a point stands out of the cloth, 0 = under it or in the opening. Outside means: cloth lies
 * between the point and the middle of the head, and none lies further out.
 */
export function outsideOf(cloth, middle) {
  const flat = cloth.map(([a, b, c]) => ({ a, e: b.clone().sub(a), f: c.clone().sub(a) }));
  const [dir, pv, tv, qv, near] = [
    new Vector3(),
    new Vector3(),
    new Vector3(),
    new Vector3(),
    new Vector3(),
  ];
  const face = new Triangle();
  return (p) => {
    dir.copy(p).sub(middle);
    const far = dir.length();
    dir.divideScalar(far);
    let inside = false;
    for (const { a, e, f } of flat) {
      const det = e.dot(pv.crossVectors(dir, f));
      if (Math.abs(det) < 1e-12) continue;
      const u = tv.copy(p).sub(a).dot(pv) / det;
      if (u < 0 || u > 1) continue;
      const v = dir.dot(qv.crossVectors(tv, e)) / det;
      if (v < 0 || u + v > 1) continue;
      const s = f.dot(qv) / det;
      if (s > 0) return 0;
      if (-s < far) inside = true;
    }
    if (!inside) return 0;
    let least = Infinity;
    for (const tri of cloth)
      least = Math.min(
        least,
        face
          .set(...tri)
          .closestPointToPoint(p, near)
          .distanceTo(p),
      );
    return least;
  };
}
