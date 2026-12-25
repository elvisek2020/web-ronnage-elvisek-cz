// Triangle soups, ray casts, normals, ambient occlusion. Everything is plain arrays, three corners per triangle.
import { simplifier, THREE } from './env.js';
import { lock, next } from './lock.js';

/** Names of the material zones; the palette of a family gives each a colour (`lib/glb.js`). */
export const ZONES = [];
export function zoneId(name) {
  let id = ZONES.indexOf(name);
  if (id < 0) id = ZONES.push(name) - 1;
  return id;
}

/**
 * Corner-expanded triangles. Per corner: pos 3, nrm 3, uv 2 (atlas), joint 4 (rig joint index), weight 4, zone 1,
 * shade 1 (brightness, 1 = as painted). `group` = smoothing group per triangle (normals never mix across groups).
 */
export class Soup {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.uv = [];
    this.joint = [];
    this.weight = [];
    this.zone = [];
    this.shade = [];
    this.group = [];
    /** 1 = left half of a mirrored pair (the client adds the right one, `extras.mirror`). */
    this.pair = [];
    /** Name of a triangle, the same in both bodies (lock.js); 1 in `cut` = hidden in this body. */
    this.tag = [];
    this.cut = [];
    /** 1 = stays although something covers it in the rest pose: a movement or the piece of another set uncovers it. */
    this.keep = [];
  }
  /** Gives names to triangles that were pushed by hand. */
  named() {
    const n = this.triangles;
    if (this.tag.length < n) {
      lock.batch += 1;
      for (let t = this.tag.length; t < n; t += 1) this.tag.push(`${lock.batch}.${t}`);
    }
    while (this.cut.length < n) this.cut.push(0);
    while (this.keep.length < n) this.keep.push(0);
    return this;
  }
  /** Triangles by index, no decision. */
  only(keep) {
    this.named();
    const out = new Soup();
    for (let t = 0; t < this.triangles; t += 1) {
      if (!keep(t)) continue;
      for (const [key, n] of [
        ['pos', 3],
        ['nrm', 3],
        ['uv', 2],
        ['joint', 4],
        ['weight', 4],
        ['zone', 1],
        ['shade', 1],
      ]) {
        for (let k = t * 3 * n; k < (t + 1) * 3 * n; k += 1) out[key].push(this[key][k]);
      }
      out.group.push(this.group[t]);
      out.pair.push(this.pair[t] ?? 0);
      out.tag.push(this.tag[t]);
      out.cut.push(this.cut[t]);
      out.keep.push(this.keep[t]);
    }
    return out;
  }
  get triangles() {
    return this.pos.length / 9;
  }
  add(other) {
    this.named();
    other.named();
    const have = new Set(this.tag);
    if (other.tag.some((tag) => have.has(tag))) lock.batch += 1;
    for (const tag of other.tag) this.tag.push(have.has(tag) ? `${tag}+${lock.batch}` : tag);
    for (const cut of other.cut) this.cut.push(cut);
    for (const flag of other.keep) this.keep.push(flag);
    for (const key of ['pos', 'nrm', 'uv', 'joint', 'weight', 'zone', 'shade']) {
      const from = other[key];
      const to = this[key];
      for (let i = 0; i < from.length; i += 1) to.push(from[i]);
    }
    const base = this.group.reduce((max, g) => Math.max(max, g), -1) + 1;
    for (const g of other.group) this.group.push(g + base);
    for (const flag of other.pair) this.pair.push(flag);
    return this;
  }
  /** New soup of the triangles `keep(centroid [x,y,z], triangle index)` accepts. */
  filter(keep) {
    this.named();
    const wish = [];
    for (let t = 0; t < this.triangles; t += 1) {
      const c = [0, 0, 0];
      for (let k = 0; k < 9; k += 1) c[k % 3] += this.pos[t * 9 + k] / 3;
      wish.push(Boolean(keep(c, t)));
    }
    if (lock.mode === 'record')
      lock.log.push({ kind: 'filter', kept: new Map(this.tag.map((tag, t) => [tag, wish[t]])) });
    if (lock.mode === 'replay') {
      const { kept } = next('filter');
      return this.only((t) => kept.get(this.tag[t]) ?? wish[t]);
    }
    return this.only((t) => wish[t]);
  }
  clone() {
    return new Soup().add(this);
  }
  /** Marks triangles that nothing may hide (`keep(centroid [x,y,z])`, all without it). */
  stay(keep = () => true) {
    this.named();
    for (let t = 0; t < this.triangles; t += 1) {
      const c = [0, 1, 2].map(
        (k) => (this.pos[t * 9 + k] + this.pos[t * 9 + 3 + k] + this.pos[t * 9 + 6 + k]) / 3,
      );
      if (keep(c)) this.keep[t] = 1;
    }
    return this;
  }
  /** Sets a zone (name) or multiplies the brightness of every corner. */
  paint({ zone, shade }) {
    if (zone !== undefined) this.zone.fill(zoneId(zone));
    if (shade !== undefined) this.shade = this.shade.map((s) => s * shade);
    return this;
  }
  bounds() {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    this.pos.forEach((v, i) => {
      min[i % 3] = Math.min(min[i % 3], v);
      max[i % 3] = Math.max(max[i % 3], v);
    });
    return { min, max };
  }
}

/** Smooth normals with a crease angle, inside each smoothing group; overwrites `nrm`. */
export function computeNormals(soup, creaseDeg = 38) {
  const cos = Math.cos((creaseDeg * Math.PI) / 180);
  const n = soup.triangles;
  const face = new Float64Array(n * 3);
  const area = new Float64Array(n);
  const p = soup.pos;
  for (let t = 0; t < n; t += 1) {
    const i = t * 9;
    const ax = p[i + 3] - p[i],
      ay = p[i + 4] - p[i + 1],
      az = p[i + 5] - p[i + 2];
    const bx = p[i + 6] - p[i],
      by = p[i + 7] - p[i + 1],
      bz = p[i + 8] - p[i + 2];
    const x = ay * bz - az * by,
      y = az * bx - ax * bz,
      z = ax * by - ay * bx;
    const l = Math.hypot(x, y, z);
    area[t] = l;
    if (l > 0) face.set([x / l, y / l, z / l], t * 3);
  }
  const at = new Map();
  const key = (t, c) => {
    const i = t * 9 + c * 3;
    return `${soup.group[t]}|${Math.round(p[i] * 2e4)},${Math.round(p[i + 1] * 2e4)},${Math.round(p[i + 2] * 2e4)}`;
  };
  for (let t = 0; t < n; t += 1) {
    for (let c = 0; c < 3; c += 1) {
      const k = key(t, c);
      const list = at.get(k);
      if (list) list.push(t);
      else at.set(k, [t]);
    }
  }
  soup.nrm = new Array(n * 9);
  // Lockstep: which faces a corner is smoothed over is one decision for both bodies.
  if (lock.mode !== 'off') soup.named();
  const made = lock.mode === 'record' ? new Map() : null;
  const given = lock.mode === 'replay' ? next('normals').over : null;
  const where = given ? new Map(soup.tag.map((tag, t) => [tag, t])) : null;
  if (made) lock.log.push({ kind: 'normals', over: made });
  for (let t = 0; t < n; t += 1) {
    for (let c = 0; c < 3; c += 1) {
      let x = 0,
        y = 0,
        z = 0;
      const told = given
        ?.get(`${soup.tag[t]}/${c}`)
        ?.map((tag) => where.get(tag))
        .filter((o) => o !== undefined);
      const over = [];
      for (const o of told ?? at.get(key(t, c))) {
        const d =
          face[t * 3] * face[o * 3] +
          face[t * 3 + 1] * face[o * 3 + 1] +
          face[t * 3 + 2] * face[o * 3 + 2];
        if (!told && d < cos) continue;
        over.push(o);
        const w = area[o];
        x += face[o * 3] * w;
        y += face[o * 3 + 1] * w;
        z += face[o * 3 + 2] * w;
      }
      const l = Math.hypot(x, y, z) || 1;
      const i = t * 9 + c * 3;
      made?.set(
        `${soup.tag[t]}/${c}`,
        over.map((o) => soup.tag[o]),
      );
      soup.nrm[i] = x / l;
      soup.nrm[i + 1] = y / l;
      soup.nrm[i + 2] = z / l;
    }
  }
  return soup;
}

/** Bounding volume tree over a soup: `ray` (nearest hit) and `closest` (nearest point with barycentrics). */
export class Tree {
  constructor(soup) {
    this.p = Float64Array.from(soup.pos);
    this.soup = soup;
    const n = soup.triangles;
    this.order = Uint32Array.from({ length: n }, (_, i) => i);
    this.centre = new Float64Array(n * 3);
    for (let t = 0; t < n; t += 1) {
      for (let a = 0; a < 3; a += 1) {
        this.centre[t * 3 + a] =
          (this.p[t * 9 + a] + this.p[t * 9 + 3 + a] + this.p[t * 9 + 6 + a]) / 3;
      }
    }
    this.root = n > 0 ? this.split(0, n) : null;
  }
  split(from, to) {
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = from; i < to; i += 1) {
      const t = this.order[i] * 9;
      for (let k = 0; k < 9; k += 1) {
        const v = this.p[t + k];
        const a = k % 3;
        if (v < box[a]) box[a] = v;
        if (v > box[a + 3]) box[a + 3] = v;
      }
    }
    if (to - from <= 4) return { box, from, to };
    let axis = 0;
    for (let a = 1; a < 3; a += 1) if (box[a + 3] - box[a] > box[axis + 3] - box[axis]) axis = a;
    const part = Array.from(this.order.subarray(from, to)).sort(
      (x, y) => this.centre[x * 3 + axis] - this.centre[y * 3 + axis],
    );
    this.order.set(part, from);
    const mid = (from + to) >> 1;
    return { box, left: this.split(from, mid), right: this.split(mid, to) };
  }
  /** Nearest hit along the ray (both faces) or null: `{ t, tri, u, v }`. */
  ray(ox, oy, oz, dx, dy, dz, max = Infinity) {
    let best = null;
    let limit = max;
    const ix = 1 / dx,
      iy = 1 / dy,
      iz = 1 / dz;
    const stack = this.root ? [this.root] : [];
    const p = this.p;
    while (stack.length > 0) {
      const node = stack.pop();
      const b = node.box;
      const x0 = (b[0] - ox) * ix,
        x1 = (b[3] - ox) * ix;
      const y0 = (b[1] - oy) * iy,
        y1 = (b[4] - oy) * iy;
      const z0 = (b[2] - oz) * iz,
        z1 = (b[5] - oz) * iz;
      const near = Math.max(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1), 0);
      const far = Math.min(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1), limit);
      if (!(near <= far)) continue;
      if (node.left) {
        stack.push(node.left, node.right);
        continue;
      }
      for (let i = node.from; i < node.to; i += 1) {
        const t = this.order[i];
        const o = t * 9;
        const e1x = p[o + 3] - p[o],
          e1y = p[o + 4] - p[o + 1],
          e1z = p[o + 5] - p[o + 2];
        const e2x = p[o + 6] - p[o],
          e2y = p[o + 7] - p[o + 1],
          e2z = p[o + 8] - p[o + 2];
        const px = dy * e2z - dz * e2y,
          py = dz * e2x - dx * e2z,
          pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-14) continue;
        const inv = 1 / det;
        const sx = ox - p[o],
          sy = oy - p[o + 1],
          sz = oz - p[o + 2];
        const u = (sx * px + sy * py + sz * pz) * inv;
        if (u < -1e-9 || u > 1 + 1e-9) continue;
        const qx = sy * e1z - sz * e1y,
          qy = sz * e1x - sx * e1z,
          qz = sx * e1y - sy * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * inv;
        if (v < -1e-9 || u + v > 1 + 1e-9) continue;
        const d = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (d > 1e-7 && d < limit) {
          limit = d;
          best = { t: d, tri: t, u, v };
        }
      }
    }
    return best;
  }
  /** Nearest point of the surface: `{ tri, b: [b0,b1,b2], d, p: [x,y,z] }`. */
  closest(x, y, z) {
    const point = new THREE.Vector3(x, y, z);
    let best = { d: Infinity };
    const dist = (b) => {
      const dx = Math.max(b[0] - x, 0, x - b[3]);
      const dy = Math.max(b[1] - y, 0, y - b[4]);
      const dz = Math.max(b[2] - z, 0, z - b[5]);
      return dx * dx + dy * dy + dz * dz;
    };
    const tri = new THREE.Triangle();
    const q = new THREE.Vector3();
    const bary = new THREE.Vector3();
    const visit = (node) => {
      if (dist(node.box) >= best.d) return;
      if (node.left) {
        const l = dist(node.left.box);
        const r = dist(node.right.box);
        if (l < r) {
          visit(node.left);
          visit(node.right);
        } else {
          visit(node.right);
          visit(node.left);
        }
        return;
      }
      for (let i = node.from; i < node.to; i += 1) {
        const t = this.order[i];
        tri.a.fromArray(this.p, t * 9);
        tri.b.fromArray(this.p, t * 9 + 3);
        tri.c.fromArray(this.p, t * 9 + 6);
        tri.closestPointToPoint(point, q);
        const d = q.distanceToSquared(point);
        if (d >= best.d) continue;
        if (!tri.getBarycoord(q, bary)) continue;
        best = { d, tri: t, b: bary.toArray(), p: q.toArray() };
      }
    };
    if (this.root) visit(this.root);
    best.d = Math.sqrt(best.d);
    return best;
  }
}

/**
 * Ambient occlusion baked into `shade` (what gives plates their depth in the flat Lambert light): share of `rays`
 * cosine-spread rays that meet nothing within `reach` m, `strength` 0..1. Returns the soup without triangles buried under others. Occluder = `scene` (a Tree in the same space).
 */
export function bakeAo(
  soup,
  scene,
  { rays = 40, reach = 0.16, strength = 0.85, hidden = 0.022 } = {},
) {
  const dirs = [];
  for (let i = 0; i < rays; i += 1) {
    const r = Math.sqrt((i + 0.5) / rays);
    const a = i * 2.399963;
    dirs.push([r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)]);
  }
  const memo = new Map();
  /** Corners that see nothing farther than `hidden` m in any direction (tucked under another plate). */
  const buried = new Uint8Array(soup.zone.length);
  for (let c = 0; c < soup.zone.length; c += 1) {
    const [x, y, z] = [soup.pos[c * 3], soup.pos[c * 3 + 1], soup.pos[c * 3 + 2]];
    const [nx, ny, nz] = [soup.nrm[c * 3], soup.nrm[c * 3 + 1], soup.nrm[c * 3 + 2]];
    const key = `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)},${nx.toFixed(1)},${ny.toFixed(1)},${nz.toFixed(1)}`;
    let open = memo.get(key);
    if (open === undefined) {
      const s = nz >= 0 ? 1 : -1;
      const a = -1 / (s + nz);
      const b = nx * ny * a;
      const t = [1 + s * nx * nx * a, s * b, -s * nx];
      const u = [b, s + ny * ny * a, -ny];
      let sum = 0;
      let far = 0;
      for (const [dx, dy, dz] of dirs) {
        const d = [0, 1, 2].map((k) => t[k] * dx + u[k] * dy + [nx, ny, nz][k] * dz);
        const hit = scene.ray(
          x + nx * 0.0025,
          y + ny * 0.0025,
          z + nz * 0.0025,
          d[0],
          d[1],
          d[2],
          reach,
        );
        sum += hit ? hit.t / reach : 1;
        far = Math.max(far, hit ? hit.t : reach);
      }
      open = { light: sum / dirs.length, far };
      memo.set(key, open);
    }
    soup.shade[c] *= 1 - strength * (1 - open.light);
    buried[c] = open.far < hidden ? 1 : 0;
  }
  soup.named();
  for (let t = 0; t < soup.triangles; t += 1)
    if (buried[t * 3] && buried[t * 3 + 1] && buried[t * 3 + 2] && !soup.keep[t]) soup.cut[t] = 1;
  return soup;
}

/**
 * Drops triangles of `under` that a plate covers: a ray from the triangle's centre and corners along its normal meets
 * `cover` within `reach`. Saves triangles and cloth can never poke through there.
 */
export function cullCovered(under, coverTree, { reach = 0.06, back = 0.03 } = {}) {
  const out = under.clone();
  const visible = (t) => {
    const covered = (px, py, pz, nx, ny, nz) =>
      coverTree.ray(px - nx * back, py - ny * back, pz - nz * back, nx, ny, nz, reach + back) !==
      null;
    // Corners, middle and halves of the sides: a strap across a big triangle does not cover it.
    const P = (a, b, c) =>
      [0, 1, 2].map(
        (k) =>
          under.pos[t * 9 + k] * a + under.pos[t * 9 + 3 + k] * b + under.pos[t * 9 + 6 + k] * c,
      );
    const N = (a, b, c) => {
      const n = [0, 1, 2].map(
        (k) =>
          under.nrm[t * 9 + k] * a + under.nrm[t * 9 + 3 + k] * b + under.nrm[t * 9 + 6 + k] * c,
      );
      const l = Math.hypot(...n) || 1;
      return n.map((x) => x / l);
    };
    const all = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
      [0.34, 0.33, 0.33],
      [0.5, 0.5, 0],
      [0, 0.5, 0.5],
      [0.5, 0, 0.5],
    ].every((w) => covered(...P(...w), ...N(...w)));
    return !all;
  };
  for (let t = 0; t < out.triangles; t += 1) if (!out.keep[t] && !visible(t)) out.cut[t] = 1;
  return out;
}

/** Splits a soup into its connected pieces (welded by position), largest first. */
export function pieces(soup) {
  soup.named();
  if (lock.mode === 'replay')
    return next('pieces').sets.map((set) => soup.only((t) => set.has(soup.tag[t])));
  const out = split(soup);
  if (lock.mode === 'record')
    lock.log.push({ kind: 'pieces', sets: out.map((piece) => new Set(piece.tag)) });
  return out;
}
function split(soup) {
  const id = new Map();
  const parent = [];
  const find = (a) => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]];
    return a;
  };
  const vert = [];
  for (let c = 0; c < soup.zone.length; c += 1) {
    const k = [0, 1, 2].map((a) => Math.round(soup.pos[c * 3 + a] * 1e4)).join();
    if (!id.has(k)) {
      id.set(k, parent.length);
      parent.push(parent.length);
    }
    vert.push(id.get(k));
  }
  for (let c = 0; c < vert.length; c += 3) {
    parent[find(vert[c])] = find(vert[c + 1]);
    parent[find(vert[c + 1])] = find(vert[c + 2]);
  }
  const lists = new Map();
  for (let t = 0; t < soup.triangles; t += 1) {
    const root = find(vert[t * 3]);
    if (!lists.has(root)) lists.set(root, new Set());
    lists.get(root).add(t);
  }
  return [...lists.values()]
    .sort((a, b) => b.size - a.size)
    .map((set) => soup.only((t) => set.has(t)));
}

/** Fewer triangles for a vendor part: `target` = how many are wanted (a part keeps its outline, uvs and weights). */
export async function simplify(soup, target, error = 0.02) {
  if (soup.triangles <= target) return soup;
  soup.named();
  const tool = await simplifier();
  const id = new Map();
  const first = [];
  const index = new Uint32Array(soup.zone.length);
  for (let c = 0; c < soup.zone.length; c += 1) {
    const key = `${[0, 1, 2].map((k) => Math.round(soup.pos[c * 3 + k] * 1e5))}|${[0, 1].map((k) => Math.round(soup.uv[c * 2 + k] * 1e4))}|${soup.zone[c]}`;
    if (!id.has(key)) {
      id.set(key, first.length);
      first.push(c);
    }
    index[c] = id.get(key);
  }
  const xyz = new Float32Array(first.length * 3);
  first.forEach((c, i) => xyz.set(soup.pos.slice(c * 3, c * 3 + 3), i * 3));
  let corners;
  let apart = false;
  if (lock.mode === 'replay') {
    const at = new Map(soup.tag.map((tag, t) => [tag, t]));
    corners = next('simplify').corners.map(([tag, k]) => at.get(tag) * 3 + k);
    // A part that is another one on the slender body (kit.js APART) is thinned out by itself.
    apart = corners.some(Number.isNaN);
    if (apart && !soup.tag[0].startsWith('L'))
      throw new Error('lockstep: simplify misses a triangle');
  }
  if (!corners || apart) {
    const [small] = tool.simplify(index, xyz, 3, target * 3, error, []);
    corners = [...small].map((v) => first[v]);
    if (lock.mode === 'record')
      lock.log.push({
        kind: 'simplify',
        corners: corners.map((c) => [soup.tag[Math.floor(c / 3)], c % 3]),
      });
  }
  const out = new Soup();
  for (let i = 0; i < corners.length; i += 1) {
    const c = corners[i];
    for (const [key, n] of [
      ['pos', 3],
      ['nrm', 3],
      ['uv', 2],
      ['joint', 4],
      ['weight', 4],
      ['zone', 1],
      ['shade', 1],
    ]) {
      for (let k = c * n; k < (c + 1) * n; k += 1) out[key].push(soup[key][k]);
    }
    if (i % 3 === 0) {
      out.group.push(0);
      out.pair.push(soup.pair[Math.floor(c / 3)] ?? 0);
    }
  }
  out.named();
  if (apart) out.tag = out.tag.map((tag) => `L${tag}`);
  return computeNormals(out, 60);
}

/**
 * A thin layer over a body part: every corner moved out along its normal (undershirt, tight leather). `whole`: corners at one place go the same
 * way, so a sharp edge does not tear open; wanted where the layer is thick.
 */
export function shell(soup, gap, whole = false) {
  const out = soup.clone();
  if (!whole) {
    for (let i = 0; i < out.pos.length; i += 1) out.pos[i] += out.nrm[i] * gap;
    return out;
  }
  const place = (c) => [0, 1, 2].map((k) => Math.round(soup.pos[c * 3 + k] * 1e4)).join();
  const sums = new Map();
  for (let c = 0; c < out.zone.length; c += 1) {
    const sum = sums.get(place(c)) ?? [0, 0, 0];
    for (let k = 0; k < 3; k += 1) sum[k] += out.nrm[c * 3 + k];
    sums.set(place(c), sum);
  }
  for (let c = 0; c < out.zone.length; c += 1) {
    const sum = sums.get(place(c));
    const long = Math.hypot(...sum) || 1;
    for (let k = 0; k < 3; k += 1) out.pos[c * 3 + k] += (sum[k] / long) * gap;
  }
  return out;
}
