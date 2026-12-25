// The skeleton of the shipped bodies, the author pose and the loader of vendor parts.
//
// Three spaces: BIND (T-pose of the shipped body, what the GLB stores), AUTHOR (arms hanging 16 degrees from the body, the
// pose people see; every plate is modelled here) and the clips of the game. `toAuthor` / `toBind` convert soups by weights.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { folders, io, reads, simplifier, THREE } from './env.js';
import { computeNormals, Soup, zoneId } from './geo.js';

const { Matrix4, Object3D, Quaternion, Vector3 } = THREE;
const docs = new Map();
/** glTF without its pictures (geometry and skin is all we take; the textures go through paint.js). */
async function readGltf(file) {
  const json = JSON.parse(readFileSync(file, 'utf8'));
  delete json.images;
  delete json.textures;
  delete json.samplers;
  json.materials = (json.materials ?? []).map(({ name }) => ({ name }));
  const resources = {};
  for (const { uri } of json.buffers)
    resources[uri] = new Uint8Array(readFileSync(join(dirname(file), decodeURIComponent(uri))));
  return io.readJSON({ json, resources });
}
const read = (file) => {
  if (!docs.has(file)) docs.set(file, file.endsWith('.gltf') ? readGltf(file) : io.read(file));
  return docs.get(file);
};

/** Degrees between a hanging arm and the body in the author pose. */
const ARM_OUT_DEG = 16;

export async function loadRig(body) {
  const doc = await read(join(folders.game, 'characters', `body_${body}.glb`));
  const joints = doc
    .getRoot()
    .listSkins()[0]
    .listJoints()
    .map((j) => j.getName());
  const nodes = new Map();
  const walk = (node, parent) => {
    const o = new Object3D();
    o.name = node.getName();
    o.position.fromArray(node.getTranslation());
    o.quaternion.fromArray(node.getRotation());
    o.scale.fromArray(node.getScale());
    parent.add(o);
    if (!nodes.has(o.name)) nodes.set(o.name, o);
    node.listChildren().forEach((child) => walk(child, o));
  };
  const root = new Object3D();
  doc
    .getRoot()
    .listScenes()[0]
    .listChildren()
    .forEach((node) => walk(node, root));
  root.updateMatrixWorld(true);
  const rest = joints.map((name) => nodes.get(name).matrixWorld.clone());

  // Author pose: both arms turned down about the world's forward axis.
  for (const [name, sign] of [
    ['upperarm_l', -1],
    ['upperarm_r', 1],
  ]) {
    const bone = nodes.get(name);
    const world = bone.getWorldQuaternion(new Quaternion());
    const turn = new Quaternion().setFromAxisAngle(
      new Vector3(0, 0, 1),
      (sign * (90 - ARM_OUT_DEG) * Math.PI) / 180,
    );
    const parent = bone.parent.getWorldQuaternion(new Quaternion());
    bone.quaternion.copy(parent.invert().multiply(turn).multiply(world));
  }
  root.updateMatrixWorld(true);
  const author = joints.map((name) => nodes.get(name).matrixWorld.clone());
  const pose = author.map((matrix, i) => matrix.clone().multiply(rest[i].clone().invert()));
  const index = new Map(joints.map((name, i) => [name, i]));
  return {
    body,
    joints,
    rest,
    pose,
    index,
    /** Position of a joint in the author pose. */
    at(name) {
      const i = index.get(name);
      if (i === undefined) throw new Error(`no joint ${name}`);
      return new Vector3().setFromMatrixPosition(author[i]);
    },
  };
}

function skinSoup(soup, matrices, inverse) {
  const m = new Matrix4();
  const v = new Vector3();
  const out = soup;
  const normal = new THREE.Matrix3();
  for (let c = 0; c < soup.zone.length; c += 1) {
    m.elements.fill(0);
    let sum = 0;
    for (let k = 0; k < 4; k += 1) {
      const w = soup.weight[c * 4 + k];
      if (!(w > 0)) continue;
      const e = matrices[soup.joint[c * 4 + k]].elements;
      sum += w;
      for (let i = 0; i < 16; i += 1) m.elements[i] += e[i] * w;
    }
    if (!(sum > 0)) throw new Error('corner without weights');
    for (let i = 0; i < 16; i += 1) m.elements[i] /= sum;
    if (inverse) m.invert();
    v.fromArray(soup.pos, c * 3).applyMatrix4(m);
    out.pos[c * 3] = v.x;
    out.pos[c * 3 + 1] = v.y;
    out.pos[c * 3 + 2] = v.z;
    normal.getNormalMatrix(m);
    v.fromArray(soup.nrm, c * 3)
      .applyMatrix3(normal)
      .normalize();
    out.nrm[c * 3] = v.x;
    out.nrm[c * 3 + 1] = v.y;
    out.nrm[c * 3 + 2] = v.z;
  }
  return out;
}
const toAuthor = (rig, soup) => skinSoup(soup, rig.pose, false);
export const toBind = (rig, soup) => skinSoup(soup, rig.pose, true);

/**
 * A skinned glTF part in the AUTHOR space of the rig. `file` = `outfits/Male_Ranger_Body.gltf` (`folders.parts`).
 * Options: `only` (mesh name RegExp), `ratio` (< 1 = simplify), `zone` (name),
 * `uv` (texture uv -> atlas uv), `zoneAt(u, v)` (zone name by the texture, see paint.js `vendorZones`).
 */
export async function loadPart(
  rig,
  file,
  { only, ratio = 1, error = 0.01, zone = 'cloth', uv, zoneAt } = {},
) {
  reads('parts', file);
  const path = join(folders.parts, file);
  const doc = await read(path);
  const out = new Soup();
  let group = 0;
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    const skin = node.getSkin();
    if (!mesh || !skin || (only && !only.test(node.getName()))) continue;
    const map = skin.listJoints().map((joint) => rig.index.get(joint.getName()));
    const ibm = skin.getInverseBindMatrices();
    // To the rest pose of the shipped body, whatever bind pose the part was made in.
    const matrices = map.map((j, i) =>
      j === undefined
        ? null
        : rig.rest[j].clone().multiply(new Matrix4().fromArray(ibm.getElement(i, []))),
    );
    for (const prim of mesh.listPrimitives()) {
      const P = prim.getAttribute('POSITION');
      const N = prim.getAttribute('NORMAL');
      const T = prim.getAttribute('TEXCOORD_0');
      const J = prim.getAttribute('JOINTS_0');
      const W = prim.getAttribute('WEIGHTS_0');
      let index = Uint32Array.from(
        prim.getIndices()?.getArray() ?? Array.from({ length: P.getCount() }, (_, i) => i),
      );
      if (ratio < 1) {
        const simplify = await simplifier();
        const xyz = new Float32Array(P.getCount() * 3);
        for (let i = 0; i < P.getCount(); i += 1) xyz.set(P.getElement(i, []), i * 3);
        [index] = simplify.simplify(
          index,
          xyz,
          3,
          Math.floor((index.length * ratio) / 3) * 3,
          error,
          [],
        );
      }
      const v = new Vector3();
      const q = new Vector3();
      const verts = [];
      for (let i = 0; i < P.getCount(); i += 1) {
        const j = J.getElement(i, []);
        const w = W.getElement(i, []);
        const pos = new Vector3();
        const nrm = new Vector3();
        v.fromArray(P.getElement(i, []));
        const n = new Vector3().fromArray(N.getElement(i, []));
        const joint = [0, 0, 0, 0];
        const weight = [0, 0, 0, 0];
        const total = w.reduce((a, b, k) => (matrices[j[k]] ? a + b : a), 0) || 1;
        for (let k = 0; k < 4; k += 1) {
          if (!(w[k] > 0) || !matrices[j[k]]) continue;
          const share = w[k] / total;
          joint[k] = map[j[k]];
          weight[k] = share;
          pos.addScaledVector(q.copy(v).applyMatrix4(matrices[j[k]]), share);
          nrm.addScaledVector(q.copy(n).transformDirection(matrices[j[k]]), share);
        }
        verts.push({
          pos,
          nrm: nrm.normalize(),
          joint,
          weight,
          uv: T ? T.getElement(i, []) : [0, 0],
        });
      }
      for (let i = 0; i < index.length; i += 3) {
        const tri = [verts[index[i]], verts[index[i + 1]], verts[index[i + 2]]];
        const mid = [0, 1].map((a) => (tri[0].uv[a] + tri[1].uv[a] + tri[2].uv[a]) / 3);
        const id = zoneId(
          zoneAt
            ? zoneAt(
                mid[0],
                mid[1],
                tri.map((x) => x.uv),
              )
            : zone,
        );
        for (const vert of tri) {
          out.pos.push(vert.pos.x, vert.pos.y, vert.pos.z);
          out.nrm.push(vert.nrm.x, vert.nrm.y, vert.nrm.z);
          out.uv.push(...(uv ? uv(vert.uv[0], vert.uv[1]) : vert.uv));
          out.joint.push(...vert.joint);
          out.weight.push(...vert.weight);
          out.zone.push(id);
          out.shade.push(1);
        }
        out.group.push(group);
        out.pair.push(0);
        out.tag.push(
          `${file.replace(/(Fem|M)ale_/, '').replace(/^.*\//, '')}:${node.getName().length}:${group}:${i / 3}`,
        );
        out.cut.push(0);
      }
      group += 1;
    }
  }
  if (out.triangles === 0) throw new Error(`${file}: no triangles`);
  toAuthor(rig, out);
  if (ratio < 1) computeNormals(out, 60);
  return out;
}

/** Mirror image (left <-> right): x is negated, `_l` and `_r` joints change places. Author space. */
export function mirror(rig, soup) {
  const swap = rig.joints.map((name) => {
    const other = name.endsWith('_l')
      ? `${name.slice(0, -2)}_r`
      : name.endsWith('_r')
        ? `${name.slice(0, -2)}_l`
        : name;
    return rig.index.get(other) ?? rig.index.get(name);
  });
  const out = new Soup();
  soup.named();
  for (let t = 0; t < soup.triangles; t += 1) {
    out.tag.push(`${soup.tag[t]}~`);
    out.cut.push(soup.cut[t]);
    for (const c of [0, 2, 1].map((k) => t * 3 + k)) {
      out.pos.push(-soup.pos[c * 3], soup.pos[c * 3 + 1], soup.pos[c * 3 + 2]);
      out.nrm.push(-soup.nrm[c * 3], soup.nrm[c * 3 + 1], soup.nrm[c * 3 + 2]);
      out.uv.push(soup.uv[c * 2], soup.uv[c * 2 + 1]);
      for (let k = 0; k < 4; k += 1) {
        out.joint.push(swap[soup.joint[c * 4 + k]]);
        out.weight.push(soup.weight[c * 4 + k]);
      }
      out.zone.push(soup.zone[c]);
      out.shade.push(soup.shade[c]);
    }
    out.group.push(soup.group[t]);
    out.pair.push(0);
  }
  return out;
}
