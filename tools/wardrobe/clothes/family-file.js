// One GLB per family for BOTH bodies. Every slot is one mesh: positions of the sturdy body, a morph target (bytes) to the slender
// one, everything else shared. Two nodes show it: `chest` (skin of the sturdy rig, weights [0]) and `chest_slender` (skin of the
// slender rig, weights [w]). Plain glTF 2.0 + KHR_mesh_quantization.
//
// `extras` of a node, what the client does with the piece:
//   role 'armour' (texture = atlas of the class) or 'skin' (bare skin, player's tint), slot, body
//   omit   [first index, count, ...] triangles that only the other body shows
//   mirror [first index, count]      left halves, the client makes the right ones
//   dye    [first index, count, ...] cloth that takes the colour the player chose (family `plain`)
//   bare   [first index, count, ...] skin that looks out of the cloth (zone `bare`): takes the colour of the player's skin
//   laid   [first index, count, ...] a hood laid back on the shoulders (slot option `laid`: its zones): gone when a hood is on the head
//   hair   'none' | 'hood' | 'cap'   which cut of the hair goes under a head piece (absent = the whole hair), beard: false
//   cover  metres                    nothing of legs and feet is drawn above this height (long robes)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Document, folders, io, KHRMeshQuantization, THREE } from '../lib/env.js';
import { ZONES, zoneId } from '../lib/geo.js';
import { linearOf, MEAN } from '../lib/paint.js';
import { toBind } from '../lib/rig.js';

const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const { Vector3, Matrix4 } = THREE;
async function skinColour() {
  const doc = await io.read(join(folders.game, 'characters', 'outfit_ranger_sturdy.glb'));
  return doc
    .getRoot()
    .listMaterials()
    .find((m) => m.getName() === 'skin_plain')
    .getBaseColorFactor();
}
const KEYS = [
  ['pos', 3],
  ['nrm', 3],
  ['uv', 2],
  ['joint', 4],
  ['weight', 4],
  ['zone', 1],
  ['shade', 1],
];

/** Largest difference of one joint's share. */
const APART = 0.35;
/** Corners closer than this are one vertex: uv (of 65535), normal, colour and weight (bytes). */
const NEAR = { uv: 16, normal: 10, colour: 4, weight: 10 };
function apartAt(a, i, b, j) {
  const m = new Map();
  for (let k = 0; k < 4; k += 1) {
    m.set(a.joint[i * 4 + k], (m.get(a.joint[i * 4 + k]) ?? 0) + a.weight[i * 4 + k]);
    m.set(b.joint[j * 4 + k], (m.get(b.joint[j * 4 + k]) ?? 0) - b.weight[j * 4 + k]);
  }
  return Math.max(...[...m.values()].map(Math.abs)) > APART;
}
/** Joins the two soups of a slot (author space) by the names of their triangles. */
function pairUp(a, b) {
  const at = new Map(b.named().tag.map((tag, t) => [tag, t]));
  const list = [];
  a.named().tag.forEach((tag, t) => {
    const o = at.get(tag);
    at.delete(tag);
    const [sa, sb] = [!a.cut[t], o !== undefined && !b.cut[o]];
    const pair = a.pair[t] === 1;
    // Cloth that hangs on other bones on the two bodies: each keeps its own triangle, or layers would cut through each other.
    if (sa && sb && [0, 1, 2].some((k) => apartAt(a, t * 3 + k, b, o * 3 + k))) {
      list.push({ t, o, only: 'sturdy', pair }, { t, o, only: 'slender', pair });
    } else if (sa || sb) list.push({ t, o, only: sa && sb ? '' : sa ? 'sturdy' : 'slender', pair });
  });
  for (const [, o] of at)
    if (!b.cut[o]) list.push({ t: undefined, o, only: 'slender', pair: b.pair[o] === 1 });
  // Shared ones first, then what only one body shows; single triangles before left halves.
  const rank = { '': 0, sturdy: 1, slender: 2 };
  list.sort((x, y) => x.pair - y.pair || rank[x.only] - rank[y.only]);
  const make = () => Object.fromEntries(KEYS.map(([k]) => [k, []]));
  const [A, B] = [make(), make()];
  for (const { t, o } of list) {
    for (const [key, n] of KEYS) {
      for (let k = 0; k < 3 * n; k += 1) {
        const va = t === undefined ? b[key][o * 3 * n + k] : a[key][t * 3 * n + k];
        A[key].push(va);
        B[key].push(o === undefined ? va : b[key][o * 3 * n + k]);
      }
    }
  }
  // One set of weights: the slender rest pose is reached exactly, bending follows the sturdy weights.
  for (let c = 0; c < A.zone.length; c += 1) {
    const { t, o, only } = list[Math.floor(c / 3)];
    if (
      only === 'slender' &&
      t !== undefined &&
      o !== undefined &&
      apartAt(a, t * 3 + (c % 3), b, o * 3 + (c % 3))
    ) {
      for (let k = c * 4; k < c * 4 + 4; k += 1)
        [A.joint[k], A.weight[k]] = [B.joint[k], B.weight[k]];
    }
  }
  B.own = { joint: B.joint, weight: B.weight };
  B.joint = A.joint;
  B.weight = A.weight;
  return { A, B, list };
}
/**
 * Slender rest shape such that the figure standing still looks as with its own weights: there with its own ones, back with the shared ones.
 * So the shared weights show only as far as a pose is away from standing.
 */
function settle(rig, B, idle) {
  const shared = { joint: B.joint, weight: B.weight };
  Object.assign(B, B.own);
  toBind(rig, B);
  const blend = (c, { joint, weight }, m) => {
    m.elements.fill(0);
    for (let k = c * 4; k < c * 4 + 4; k += 1)
      if (weight[k] > 0) {
        const e = idle[joint[k]].elements;
        for (let i = 0; i < 16; i += 1) m.elements[i] += e[i] * weight[k];
      }
    return m.multiplyScalar(1 / m.elements[15]);
  };
  const [there, back, v] = [new Matrix4(), new Matrix4(), new Vector3()];
  const normal = new THREE.Matrix3();
  for (let c = 0; c < B.zone.length; c += 1) {
    blend(c, B.own, there);
    blend(c, shared, back).invert().multiply(there);
    v.fromArray(B.pos, c * 3)
      .applyMatrix4(back)
      .toArray(B.pos, c * 3);
    v.fromArray(B.nrm, c * 3)
      .applyMatrix3(normal.getNormalMatrix(back))
      .normalize()
      .toArray(B.nrm, c * 3);
  }
  Object.assign(B, shared);
}
/** Nodes, bones and triangle ranges of a family as a GLB; `slots` = `{ sturdy, slender }` of `family.build(kit)`, `dye` = zones that take the player's colour. */
export async function writeFamily({ name: title, cls, rigs, slots: both, palette, dye = [] }) {
  const still = JSON.parse(readFileSync(new URL(`./idle-${cls}.json`, import.meta.url)));
  const idle = rigs.slender.joints.map((name) => new Matrix4().fromArray(still[name]));
  const dyed = new Set(dye.map(zoneId));
  const doc = new Document();
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  const buffer = doc.createBuffer();
  const scene = doc.createScene('set');
  const material = doc.createMaterial('wardrobe').setRoughnessFactor(1).setMetallicFactor(0);
  const colours = ZONES.map((zone) => (palette[zone] ? linearOf(palette[zone]) : null));
  const meshes = [];
  for (const slot of Object.keys(both.sturdy)) {
    const [s, l] = [both.sturdy[slot], both.slender[slot]];
    for (const [kind, x, y] of [
      ['', s.soup, l.soup],
      ['_skin', s.skin, l.skin],
    ]) {
      if (!x || x.triangles === 0) continue;
      const { A, B, list } = pairUp(x, y);
      toBind(rigs.sturdy, A);
      settle(rigs.slender, B, idle);
      meshes.push({ name: slot + kind, slot, bare: kind !== '', A, B, list, piece: s });
    }
  }
  const swap = (rig, j) =>
    rig.index.get(rig.joints[j].replace(/_(l|r)$/, (_, x) => (x === 'l' ? '_r' : '_l')));
  const rig = rigs.sturdy;
  const strong = [...new Set(meshes.flatMap(({ A }) => A.joint.filter((_, i) => A.weight[i] > 0)))];
  const used = [...new Set(strong.flatMap((j) => [j, swap(rig, j) ?? j]))].sort((p, q) => p - q);
  const slotOfJoint = new Map(used.map((j, i) => [j, i]));
  const nodes = used.map((j) => doc.createNode(rig.joints[j]));
  for (const node of nodes) scene.addChild(node);
  const box = new THREE.Box3();
  const p = new Vector3();
  for (const { A, B } of meshes)
    for (let i = 0; i < A.pos.length; i += 3)
      box.expandByPoint(p.fromArray(A.pos, i)).expandByPoint(p.fromArray(B.pos, i));
  const wide = Math.max(Math.abs(box.min.x), Math.abs(box.max.x));
  box.min.x = -wide;
  box.max.x = wide;
  const centre = box.getCenter(new Vector3());
  const half = (Math.max(...box.getSize(new Vector3()).toArray()) / 2) * 1.002; // room for the rounding of the morph target
  const unpack = new Matrix4()
    .makeTranslation(centre.x, centre.y, centre.z)
    .multiply(new Matrix4().makeScale(half, half, half));
  const skins = {};
  for (const body of ['sturdy', 'slender']) {
    const own = rigs[body];
    const ibm = new Float32Array(used.length * 16);
    used.forEach((j, i) =>
      ibm.set(
        own.rest[own.index.get(rig.joints[j])].clone().invert().multiply(unpack).elements,
        i * 16,
      ),
    );
    skins[body] = doc
      .createSkin(body)
      .setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(ibm).setBuffer(buffer));
    for (const node of nodes) skins[body].addJoint(node);
  }
  const bareSkin = meshes.some(({ bare }) => bare)
    ? doc
        .createMaterial('skin_plain')
        .setRoughnessFactor(1)
        .setMetallicFactor(0)
        .setBaseColorFactor(await skinColour())
    : null;
  for (const { name, slot, bare, A, B, list, piece } of meshes) {
    const n = A.zone.length;
    const pack = (x, k) => (x - centre.getComponent(k)) / half;
    // How far the slender body is away at most: the weight of the morph target, so that bytes reach it.
    let far = 0;
    for (let i = 0; i < n * 3; i += 1) far = Math.max(far, Math.abs(B.pos[i] - A.pos[i]) / half);
    const weight = Math.fround(Math.max(far, 1e-6));
    const verts = new Map();
    const index = [];
    const data = { pos: [], nrm: [], uv: [], joint: [], weight: [], color: [], move: [], nrmB: [] };
    let count = 0;
    // Dyed cloth, undyed cloth and bare skin never share a vertex (the client marks them): the second one gets an exact copy.
    const isDyed = [];
    const twins = new Map();
    for (let c = 0; c < n; c += 1) {
      const pos = [0, 1, 2].map((k) => Math.round(pack(A.pos[c * 3 + k], k) * 32767));
      const move = [0, 1, 2]
        .map((k) => Math.round(((pack(B.pos[c * 3 + k], k) - pos[k] / 32767) / weight) * 127))
        .map((m) => Math.min(Math.max(m, -127), 127));
      const nrm = [0, 1, 2].map((k) => Math.round(A.nrm[c * 3 + k] * 127));
      const nrmB = [0, 1, 2].map((k) => Math.round(B.nrm[c * 3 + k] * 127));
      const uv = [0, 1].map((k) => Math.round(Math.min(Math.max(A.uv[c * 2 + k], 0), 1) * 65535));
      const w = [0, 1, 2, 3].map((k) => Math.round(A.weight[c * 4 + k] * 255));
      w[0] += 255 - w.reduce((x, y) => x + y, 0);
      const joint = [0, 1, 2, 3].map((k) => (w[k] > 0 ? slotOfJoint.get(A.joint[c * 4 + k]) : 0));
      const base = bare ? [MEAN, MEAN, MEAN] : colours[A.zone[c]];
      if (!base) throw new Error(`${cls}/${title}: no colour for zone ${ZONES[A.zone[c]]}`);
      const { only } = list[Math.floor(c / 3)];
      const shades =
        only === 'slender'
          ? [B.shade[c], B.shade[c]]
          : only === 'sturdy'
            ? [A.shade[c], A.shade[c]]
            : [A.shade[c], B.shade[c]];
      const color = base.map((x) => Math.round(toSrgb(Math.min((x * shades[0]) / MEAN, 1)) * 255));
      // Alpha of the colour (no material reads it): how much lighter or darker the slender body is, 128 = the same, 32 steps a stop.
      const top = Math.max(...base) / MEAN;
      const stops = Math.log2(
        Math.max(Math.min(top * shades[1], 1), 1e-3) / Math.max(Math.min(top * shades[0], 1), 1e-3),
      );
      color.push(Math.min(Math.max(Math.round(128 + 32 * stops), 0), 255));
      const key = [pos, move, joint].join();
      const near = verts.get(key) ?? verts.set(key, []).get(key);
      const same = (o, arr, val, m, tol) => {
        for (let k = 0; k < m; k += 1) if (Math.abs(arr[o * m + k] - val[k]) > tol) return false;
        return true;
      };
      let id = near.find(
        (o) =>
          same(o, data.nrm, nrm, 3, NEAR.normal) &&
          same(o, data.nrmB, nrmB, 3, NEAR.normal) &&
          same(o, data.uv, uv, 2, NEAR.uv) &&
          same(o, data.weight, w, 4, NEAR.weight) &&
          same(o, data.color, color, 4, NEAR.colour),
      );
      if (id === undefined) {
        id = count;
        count += 1;
        near.push(id);
        data.pos.push(...pos);
        data.move.push(...move);
        data.nrm.push(...nrm);
        data.nrmB.push(...nrmB);
        data.uv.push(...uv);
        data.joint.push(...joint);
        data.weight.push(...w);
        data.color.push(...color);
      }
      const takesDye = !bare && (A.zone[c] === zoneId('bare') ? 'bare' : dyed.has(A.zone[c]));
      isDyed[id] ??= takesDye;
      if (isDyed[id] !== takesDye) {
        if (!twins.has(id)) {
          twins.set(id, count);
          count += 1;
          for (const list of Object.values(data)) {
            const size = list.length / (count - 1);
            list.push(...list.slice(id * size, (id + 1) * size));
          }
        }
        id = twins.get(id);
      }
      index.push(id);
    }
    if (count > 65535) throw new Error('too many vertices');
    const accessor = (type, array, normalized) =>
      doc
        .createAccessor()
        .setType(type)
        .setArray(array)
        .setNormalized(normalized)
        .setBuffer(buffer);
    const prim = doc
      .createPrimitive()
      .setMaterial(bare ? bareSkin : material)
      .setIndices(accessor('SCALAR', Uint16Array.from(index), false))
      .setAttribute('POSITION', accessor('VEC3', Int16Array.from(data.pos), true))
      .setAttribute('NORMAL', accessor('VEC3', Int8Array.from(data.nrm), true))
      .setAttribute('TEXCOORD_0', accessor('VEC2', Uint16Array.from(data.uv), true))
      .setAttribute('JOINTS_0', accessor('VEC4', Uint8Array.from(data.joint), false))
      .setAttribute('WEIGHTS_0', accessor('VEC4', Uint8Array.from(data.weight), true))
      .setAttribute('COLOR_0', accessor('VEC4', Uint8Array.from(data.color), true));
    prim.addTarget(
      doc
        .createPrimitiveTarget('slender')
        .setAttribute('POSITION', accessor('VEC3', Int8Array.from(data.move), true)),
    );
    const mesh = doc.createMesh(name).addPrimitive(prim).setWeights([0]);
    const single = list.filter(({ pair }) => !pair).length;
    const ranges = (match) => {
      const out = [];
      list.forEach((x, t) => {
        if (!match(x, t)) return;
        if (out.length && out.at(-1)[0] + out.at(-1)[1] === t * 3) out.at(-1)[1] += 3;
        else out.push([t * 3, 3]);
      });
      return out.flat();
    };
    const dyes = bare ? [] : ranges((_, t) => dyed.has(A.zone[t * 3]));
    const skinned = bare ? [] : ranges((_, t) => A.zone[t * 3] === zoneId('bare'));
    const back = new Set((piece.laid ?? []).map(zoneId));
    const laid = bare ? [] : ranges((_, t) => back.has(A.zone[t * 3]));
    for (const body of ['sturdy', 'slender']) {
      const omit = ranges(({ only }) => only === (body === 'sturdy' ? 'slender' : 'sturdy'));
      const { hair, beard, cover } = piece;
      const extras = {
        role: bare ? 'skin' : 'armour',
        slot,
        body,
        ...(single < list.length ? { mirror: [single * 3, (list.length - single) * 3] } : {}),
        ...(omit.length ? { omit } : {}),
        ...(dyes.length ? { dye: dyes } : {}),
        ...(skinned.length ? { bare: skinned } : {}),
        ...(laid.length ? { laid } : {}),
        ...(!bare && hair ? { hair } : {}),
        ...(!bare && beard === false ? { beard } : {}),
        ...(!bare && cover ? { cover } : {}),
      };
      scene.addChild(
        doc
          .createNode(body === 'sturdy' ? name : `${name}_slender`)
          .setMesh(mesh)
          .setSkin(skins[body])
          .setWeights([body === 'sturdy' ? 0 : weight])
          .setExtras(extras),
      );
    }
  }
  return { bytes: await io.writeBinary(doc) };
}
