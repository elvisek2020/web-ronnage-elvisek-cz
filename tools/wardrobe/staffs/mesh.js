// A small mesh kit for things held in a hand: bars, turned parts, stones, leaves. Everything is one Soup of lib/geo.js, colours come from the
// paintings (vertex colour = shade), no skin. Metres; origin = middle of the fist, +Y along the piece, +Z its front.
import { Document, io, KHRMeshQuantization, THREE } from '../lib/env.js';
import { computeNormals, Soup } from '../lib/geo.js';
import { uvOf } from './atlas.js';

export const V = (x, y, z) => new THREE.Vector3(x, y, z);
export const rad = (d) => (d * Math.PI) / 180;
export const clamp = (x, a = 0, b = 1) => Math.min(Math.max(x, a), b);
export const mix = (a, b, f) => a + (b - a) * f;
/** The same number for the same key: chips and bark never change between builds. */
export const rnd = (...k) => {
  let h = 2166136261;
  for (const x of k) h = Math.imul(h ^ Math.round(x * 1000 + 7), 16777619) ^ (h >>> 13);
  h = Math.imul(h ^ (h >>> 15), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const vec = (p) => (Array.isArray(p) ? V(...p) : p.clone());

export class Piece {
  constructor(name) {
    this.name = name;
    this.tris = [];
    this.group = 0;
    this.matrix = new THREE.Matrix4();
  }
  /** Everything added inside `fn` is moved by the matrix. */
  within(matrix, fn) {
    const before = this.matrix;
    this.matrix = before.clone().multiply(matrix);
    fn();
    this.matrix = before;
    return this;
  }
  at(x, y, z, fn, { yaw = 0, pitch = 0, roll = 0, scale = 1 } = {}) {
    const q = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(rad(pitch), rad(yaw), rad(roll), 'YXZ'),
    );
    return this.within(
      new THREE.Matrix4().compose(
        V(x, y, z),
        q,
        Array.isArray(scale) ? V(...scale) : V(scale, scale, scale),
      ),
      fn,
    );
  }
  /** Vertices `{ p, uv, c }` (c = shade 0..1 or [r, g, b]). */
  tri(a, b, c, smooth) {
    const out = [a, b, c].map((v) => ({
      p: vec(v.p).applyMatrix4(this.matrix),
      uv: v.uv,
      c: v.c ?? 1,
    }));
    if (this.matrix.determinant() < 0) out.reverse();
    const n = V(0, 0, 0).crossVectors(
      out[1].p.clone().sub(out[0].p),
      out[2].p.clone().sub(out[0].p),
    );
    if (n.length() < 1e-9) return;
    this.tris.push({ v: out, smooth: smooth ?? this.group });
  }
  quad(a, b, c, d, smooth) {
    this.tri(a, b, c, smooth);
    this.tri(a, c, d, smooth);
  }
  /**
   * A bar along `path` = [{ p, r, t, c?, flat? }] (t = place in the cell, r = radius or [across, deep]); `n` sides (even), the front of the cell looks to
   * `front`; `shape(angle, i)` = factor of the radius; `caps` closes the ends ('point' = a tip).
   */
  bar(
    path,
    cell,
    {
      n = 8,
      front = V(0, 0, 1),
      shape = () => 1,
      start = true,
      end = true,
      hard = false,
      spin = 0,
      span = [0.06, 0.94],
      drift = 0,
      c: shade = 1,
    } = {},
  ) {
    this.group += 1;
    const g = this.group;
    const P = path.map((q) => ({ ...q, p: vec(q.p) }));
    let ref = vec(front);
    const rings = P.map((q, i) => {
      const dir = P[Math.min(i + 1, P.length - 1)].p
        .clone()
        .sub(P[Math.max(i - 1, 0)].p)
        .normalize();
      ref = ref.clone().addScaledVector(dir, -ref.dot(dir)).normalize();
      const side = V(0, 0, 0).crossVectors(dir, ref);
      const [ra, rb] = Array.isArray(q.r) ? q.r : [q.r, q.r];
      return Array.from({ length: n }, (_, k) => {
        const a = -Math.PI / 2 + (k * 2 * Math.PI) / n;
        const f = shape(a, i, q);
        const b = a + rad(spin);
        const p = q.p
          .clone()
          .addScaledVector(side, Math.sin(b) * ra * f)
          .addScaledVector(ref, Math.cos(b) * rb * f);
        // Front half s 0..1, back half the same picture turned round: no seam.
        const s = k <= n / 2 ? k / (n / 2) : 2 - k / (n / 2);
        // `drift`: the back shows another height of the picture, growing from the seam: no pattern that repeats all round.
        const t = q.t + (k > n / 2 ? drift * Math.sin(((k - n / 2) / (n / 2)) * Math.PI) : 0);
        return {
          p,
          uv: uvOf(cell, mix(span[0], span[1], s), t > 1 ? 2 - t : t),
          c: (q.c ?? 1) * shade,
        };
      });
    });
    for (let i = 0; i + 1 < rings.length; i += 1)
      for (let k = 0; k < n; k += 1) {
        const m = (k + 1) % n;
        this.quad(
          rings[i][k],
          rings[i][m],
          rings[i + 1][m],
          rings[i + 1][k],
          hard ? (this.group += 1) : g,
        );
      }
    const cap = (i, up) => {
      const q = P[i];
      const mid = { p: q.p, uv: uvOf(cell, 0.5, q.t), c: (q.c ?? 1) * shade * 0.8 };
      this.group += 1;
      for (let k = 0; k < n; k += 1) {
        const [a, b] = [rings[i][k], rings[i][(k + 1) % n]];
        if (up) this.tri(a, b, mid);
        else this.tri(b, a, mid);
      }
    };
    if (start) cap(0, false);
    if (end) cap(P.length - 1, true);
    return this;
  }
  /** A turned part about Y: `profile` = [[y, r], ...] from below; t runs with y (or a third number). */
  turned(profile, cell, options = {}) {
    const [a, b] = [profile[0][0], profile[profile.length - 1][0]];
    return this.bar(
      profile.map(([y, r, t, c]) => ({
        p: [0, y, 0],
        r: Math.max(r, 1e-4),
        t: t ?? (y - a) / (b - a),
        c,
      })),
      cell,
      { start: false, end: false, ...options },
    );
  }
  /** Ball of the painted half sphere (front and back), `cell` = a `ball`. */
  ball(centre, r, cell, { n = 12, m = 7, squash = [1, 1, 1], c = 1, hard = false } = {}) {
    this.group += 1;
    const g = this.group;
    const o = vec(centre);
    const at = (i, k) => {
      const e = -Math.PI / 2 + (i * Math.PI) / m;
      const a = -Math.PI / 2 + (k * 2 * Math.PI) / n;
      const d = V(Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a));
      const flat = Math.hypot(d.x, d.y);
      const angle = (Math.atan2(flat, Math.abs(d.z)) / (Math.PI / 2)) * 0.88; // the rim of the picture is the weakest part of it
      const [s, t] =
        flat < 1e-6
          ? [0.5, 0.5]
          : [0.5 + (d.x / flat) * angle * 0.5, 0.5 + (d.y / flat) * angle * 0.5];
      return {
        p: V(o.x + d.x * r * squash[0], o.y + d.y * r * squash[1], o.z + d.z * r * squash[2]),
        uv: uvOf(cell, s, t),
        c,
      };
    };
    for (let i = 0; i < m; i += 1)
      for (let k = 0; k < n; k += 1) {
        const s = hard ? (this.group += 1) : g;
        this.quad(at(i, k), at(i, k + 1), at(i + 1, k + 1), at(i + 1, k), s);
      }
    return this;
  }
  /** A cut stone from `from` to `to`: belt at `belt` (0..1) of radius r; flat facets, picture laid on from the front. */
  gem(
    from,
    to,
    r,
    cell,
    {
      n = 6,
      belt = 0.55,
      second = null,
      s = [0, 1],
      t = [0, 1],
      c = 1,
      chip = 0,
      wide = 0.35,
      front = V(0, 0, 1),
      tones = null,
    } = {},
  ) {
    const [a, b] = [vec(from), vec(to)];
    const dir = b.clone().sub(a);
    const l = dir.length();
    dir.normalize();
    const f = vec(front);
    f.addScaledVector(dir, -f.dot(dir)).normalize();
    const side = V(0, 0, 0).crossVectors(dir, f);
    const [rx, rz] = Array.isArray(r) ? r : [r, r];
    const ring = (h, k0, twist = 0) =>
      Array.from({ length: n }, (_, k) => {
        const w = -Math.PI / 2 + ((k + twist) * 2 * Math.PI) / n;
        const q = k0 * (1 - chip * rnd(k, h * 9, l * 50, a.x * 31, a.z * 17));
        const hh = h + chip * 0.3 * (rnd(k, 5, l * 70, a.z * 13) - 0.5);
        const x = Math.sin(w) * q;
        const p = a
          .clone()
          .addScaledVector(dir, hh * l)
          .addScaledVector(side, x * rx)
          .addScaledVector(f, Math.cos(w) * q * rz);
        return { p, uv: uvOf(cell, mix(s[0], s[1], 0.5 + x * wide), mix(t[0], t[1], hh)), c };
      });
    const tip = (p, h) => ({ p, uv: uvOf(cell, mix(s[0], s[1], 0.5), mix(t[0], t[1], h)), c });
    const rings = second ? [ring(belt, 1), ring(second[0], second[1])] : [ring(belt, 1)];
    let count = 0;
    const face = (...v) => {
      this.group += 1;
      // Every facet its own tone.
      if (tones) {
        const tone = tones[(count * 5 + Math.floor(count / n) * 3) % tones.length];
        v = v.map((q) => ({ ...q, c: tone }));
        count += 1;
      }
      if (v.length === 3) this.tri(...v);
      else this.quad(...v);
    };
    for (let k = 0; k < n; k += 1) {
      const m = (k + 1) % n;
      face(rings[0][m], rings[0][k], tip(a, 0));
      if (second) face(rings[0][k], rings[0][m], rings[1][m], rings[1][k]);
      const top = rings[rings.length - 1];
      face(top[k], top[m], tip(b, 1));
    }
    return this;
  }
  /** A leaf with a fold in the middle, both sides. */
  leaf(from, to, width, { cell = 'leaf', up = V(0, 0, 1), fold = 0.25, bend = 0.15, c = 1 } = {}) {
    const [a, b] = [vec(from), vec(to)];
    const dir = b.clone().sub(a);
    const l = dir.length();
    dir.normalize();
    const n = vec(up);
    n.addScaledVector(dir, -n.dot(dir)).normalize();
    const side = V(0, 0, 0).crossVectors(dir, n);
    const at = (s, t, lift = 0) => ({
      p: a
        .clone()
        .addScaledVector(dir, t * l)
        .addScaledVector(side, (s - 0.5) * width)
        .addScaledVector(n, Math.abs(s - 0.5) * fold * width * 2 - bend * l * t * t + lift),
      uv: uvOf(cell, s, t),
      c,
    });
    for (const [flip, lift] of [
      [false, 0.0012],
      [true, -0.0012],
    ]) {
      this.group += 1;
      const q = [
        at(0.5, 0, lift),
        at(1, 0.42, lift),
        at(0.5, 1, lift),
        at(0, 0.42, lift),
        at(0.5, 0.45, lift),
      ];
      const add = (x, y, z) => (flip ? this.tri(z, y, x) : this.tri(x, y, z));
      add(q[0], q[1], q[4]);
      add(q[1], q[2], q[4]);
      add(q[2], q[3], q[4]);
      add(q[3], q[0], q[4]);
    }
    return this;
  }
  /** A closed ring: `at(f)` = centre of the bar for f 0..1. */
  loop(at, r, cell, { n = 5, segments = 16, tiles = 2, t = null, c = 1, shape } = {}) {
    this.group += 1;
    const g = this.group;
    const rings = Array.from({ length: segments }, (_, i) => {
      const p = vec(at(i / segments));
      const dir = vec(at((i + 0.5) / segments))
        .sub(vec(at((i - 0.5 + segments) / segments)))
        .normalize();
      const out = p.clone().setY(0).normalize();
      out.addScaledVector(dir, -out.dot(dir)).normalize();
      const side = V(0, 0, 0).crossVectors(dir, out);
      return (last) =>
        Array.from({ length: n }, (_, k) => {
          const a = (k * 2 * Math.PI) / n;
          const q = r * (shape ? shape(i / segments) : 1);
          const f = ((last ? segments : i) / segments) * tiles * 2;
          const tt = t ?? 1 - Math.abs(1 - (f % 2));
          return {
            p: p
              .clone()
              .addScaledVector(out, Math.cos(a) * q)
              .addScaledVector(side, Math.sin(a) * q),
            uv: uvOf(cell, 0.5 + 0.45 * Math.cos(a), tt),
            c,
          };
        });
    });
    for (let i = 0; i < segments; i += 1) {
      const [A, B] = [rings[i](false), rings[(i + 1) % segments](i + 1 === segments)];
      for (let k = 0; k < n; k += 1) {
        const m = (k + 1) % n;
        this.quad(A[k], A[m], B[m], B[k], g);
      }
    }
    return this;
  }
  /** Moves every vertex: `fn(p)` changes p. */
  uv(...at) {
    return uvOf(...at);
  }
  warp(fn) {
    for (const { v } of this.tris) for (const q of v) fn(q.p);
    return this;
  }
  soup(crease = 40) {
    const soup = new Soup();
    for (const { v, smooth } of this.tris) {
      for (const q of v) {
        soup.pos.push(q.p.x, q.p.y, q.p.z);
        soup.nrm.push(0, 0, 1);
        soup.uv.push(...q.uv);
        soup.joint.push(0, 0, 0, 0);
        soup.weight.push(1, 0, 0, 0);
        soup.zone.push(0);
        soup.shade.push(q.c);
      }
      soup.group.push(smooth);
      soup.pair.push(0);
    }
    return computeNormals(soup, crease);
  }
}

const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
/** GLB like the shields of the warden: quantised, one mesh, colours as sRGB bytes, no texture inside. */
export async function write(piece, id, crease) {
  const soup = piece.soup(crease);
  const box = Math.max(...soup.pos.map(Math.abs)) * 1.0001;
  const verts = new Map();
  const index = [];
  const data = { pos: [], nrm: [], uv: [], color: [] };
  for (let i = 0; i < soup.zone.length; i += 1) {
    const shade = soup.shade[i];
    const rgb = Array.isArray(shade) ? shade : [shade, shade, shade];
    const row = {
      pos: [0, 1, 2].map((k) => Math.round((soup.pos[i * 3 + k] / box) * 32767)),
      nrm: [0, 1, 2].map((k) => Math.round(soup.nrm[i * 3 + k] * 127)),
      uv: [0, 1].map((k) => Math.round(clamp(soup.uv[i * 2 + k]) * 65535)),
      color: [...rgb.map((x) => Math.round(toSrgb(clamp(x)) * 255)), 255],
    };
    const key = [
      row.pos,
      row.nrm.map((x) => x >> 3),
      row.uv.map((x) => x >> 4),
      row.color.map((x) => x >> 2),
    ].join();
    if (!verts.has(key)) {
      verts.set(key, verts.size);
      for (const [n, v] of Object.entries(row)) data[n].push(...v);
    }
    index.push(verts.get(key));
  }
  const doc = new Document();
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  const buffer = doc.createBuffer();
  const acc = (type, array, normalized) =>
    doc.createAccessor().setType(type).setArray(array).setNormalized(normalized).setBuffer(buffer);
  const prim = doc
    .createPrimitive()
    .setMaterial(doc.createMaterial('wardrobe').setRoughnessFactor(1).setMetallicFactor(0))
    .setIndices(acc('SCALAR', Uint16Array.from(index), false))
    .setAttribute('POSITION', acc('VEC3', Int16Array.from(data.pos), true))
    .setAttribute('NORMAL', acc('VEC3', Int8Array.from(data.nrm), true))
    .setAttribute('TEXCOORD_0', acc('VEC2', Uint16Array.from(data.uv), true))
    .setAttribute('COLOR_0', acc('VEC4', Uint8Array.from(data.color), true));
  doc
    .createScene('gear')
    .addChild(
      doc
        .createNode(id)
        .setMesh(doc.createMesh(id).addPrimitive(prim))
        .setScale([box, box, box])
        .setExtras({ role: 'gear' }),
    );
  return { bytes: await io.writeBinary(doc), triangles: index.length / 3 };
}
