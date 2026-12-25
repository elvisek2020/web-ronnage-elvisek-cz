// Shapes of weapons. Space while building: x to the right as in the painting, y along the handle, +z to the eye, metres, origin in the fist.
// `finish` turns the piece a quarter: the painted side becomes -x. So it looks forward in the idle pose, and edges, points and hammer faces lead the
// blow (measured: in the attack clip the hand moves along -z of the mount, the blades of today strike with their flat side).
import { bakeAo, computeNormals, Soup, Tree, zoneId } from '../lib/geo.js';
import { Document, io, KHRMeshQuantization } from '../lib/env.js';
import { linearOf, MEAN } from '../lib/paint.js';

export const clamp = (x, a = 0, b = 1) => Math.min(Math.max(x, a), b);
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const lerp = (a, b, t) => a + (b - a) * t;
export const mix = (p, q, t) => p.map((v, k) => v + (q[k] - v) * t);
export const add = (p, q, k = 1) => p.map((v, i) => v + q[i] * k);
export const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
export const cross = (p, q) => [
  p[1] * q[2] - p[2] * q[1],
  p[2] * q[0] - p[0] * q[2],
  p[0] * q[1] - p[1] * q[0],
];
export const unit = (p) => {
  const l = Math.hypot(...p) || 1;
  return p.map((v) => v / l);
};
/** Piecewise linear table [[x, y], ...]. */
export const table = (rows) => (x) => {
  if (x <= rows[0][0]) return rows[0][1];
  for (let i = 1; i < rows.length; i += 1)
    if (x <= rows[i][0])
      return lerp(rows[i - 1][1], rows[i][1], (x - rows[i - 1][0]) / (rows[i][0] - rows[i - 1][0]));
  return rows[rows.length - 1][1];
};
/** Repeatable noise -1..1. */
export const rnd = (...k) => {
  const x =
    Math.sin(k.reduce((s, v, i) => s + v * [12.9898, 78.233, 37.719, 9.151][i], 1.7)) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
};

export class Piece {
  constructor(atlas) {
    this.atlas = atlas;
    this.soup = new Soup();
    this.palette = { paint: null };
    this.next = 0;
  }
  group() {
    return (this.next += 1);
  }
  /** Colour `#rrggbb` -> zone. */
  zone(colour) {
    if (!colour) return 'paint';
    this.palette[colour] = colour;
    return colour;
  }
  /** One triangle of `{ p, uv, shade? }`. */
  tri(a, b, c, zone, group) {
    const n = cross(add(b.p, a.p, -1), add(c.p, a.p, -1));
    if (Math.hypot(...n) < 1e-8) return;
    for (const v of [a, b, c]) {
      this.soup.pos.push(...v.p);
      this.soup.nrm.push(0, 0, 1);
      this.soup.uv.push(...v.uv);
      this.soup.joint.push(0, 0, 0, 0);
      this.soup.weight.push(1, 0, 0, 0);
      this.soup.zone.push(zoneId(v.zone ?? zone));
      this.soup.shade.push(v.shade ?? 1);
    }
    this.soup.group.push(group);
    this.soup.pair.push(0);
  }
  /** Counter-clockwise seen from outside. */
  quad(a, b, c, d, zone, group) {
    this.tri(a, b, c, zone, group);
    this.tri(a, c, d, zone, group);
  }
  /** Grid of vertices; `loop` closes the rows. */
  grid(rows, zone, group, { loop = false, flip = false } = {}) {
    for (let j = 0; j + 1 < rows.length; j += 1) {
      const n = rows[j].length;
      for (let i = 0; i < (loop ? n : n - 1); i += 1) {
        const k = (i + 1) % n;
        const q = [rows[j][i], rows[j][k], rows[j + 1][k], rows[j + 1][i]];
        if (flip) q.reverse();
        this.quad(...q, zone, group);
      }
    }
  }
  /**
   * A round part out of a strip of the painting: the front half carries the strip, the back half its mirror picture.
   * `at` = shares of the axis (rings), `y(a)`, `r(a, half)` = radius from the painted half width (m), `mid(a)` = painted bend kept, `deep` = z / x,
   * `wob(a, angle, i)` = factor of the radius; `top` / `bottom` = `{ y, colour, cell }` closing point.
   */
  lathe({
    cell,
    at,
    y,
    px,
    sides = 8,
    r = (_, half) => half,
    bend = 0,
    deep = 1,
    wob,
    colour,
    top,
    bottom,
    group = this.group(),
    shade = 1,
    x = 0,
    z = 0,
  }) {
    const zone = this.zone(colour);
    const rings = at.map((a, j) => {
      const [l, right] = this.atlas.edges(cell, a);
      const half = ((right - l) / 2) * px;
      const mid = ((right + l) / 2) * px * bend;
      const R = r(a, half, j);
      const ring = Array.from({ length: sides }, (_, i) => {
        const w = (i / sides) * 360;
        const rad = (w * Math.PI) / 180;
        const k = R * (wob ? wob(a, w, i, j) : 1);
        // 0 front, 90 right: the back is the mirrored front.
        const f = w > 180 ? w - 360 : w;
        const g = Math.abs(f) > 90 ? Math.sign(f) * 180 - f : f;
        const s = 0.5 + 0.5 * lerp(Math.sin((g * Math.PI) / 180), g / 90, 0.62);
        return {
          p: [
            x + mid + Math.sin(rad) * k,
            y(a),
            z + Math.cos(rad) * k * (typeof deep === 'function' ? deep(a) : deep),
          ],
          uv: this.atlas.along(cell, a, s),
          shade: typeof shade === 'function' ? shade(a, w) : shade,
        };
      });
      ring.mid = [x + mid, y(a), z];
      return ring;
    });
    this.grid(rings, zone, group, { loop: true });
    const close = (ring, spec, up) => {
      const g = spec.smooth ? group : this.group();
      const c = this.zone(spec.colour);
      const uvOf = (v) =>
        spec.cell
          ? this.atlas.at(
              spec.cell,
              0.5 + (v.p[0] - ring.mid[0]) * (spec.scale ?? 8),
              0.5 + (v.p[2] - ring.mid[2]) * (spec.scale ?? 8),
            )
          : v.uv;
      const tip = {
        p: add(ring.mid, [spec.x ?? 0, spec.y, 0]),
        uv: spec.cell
          ? this.atlas.at(spec.cell, 0.5, 0.5)
          : this.atlas.along(cell, up ? at[at.length - 1] : at[0], 0.5),
        shade: spec.shade ?? 1,
      };
      for (let i = 0; i < ring.length; i += 1) {
        const [a, b] = [ring[i], ring[(i + 1) % ring.length]].map((v) => ({
          ...v,
          uv: uvOf(v),
          shade: spec.shade ?? 1,
        }));
        if (up) this.tri(a, b, tip, c, g);
        else this.tri(b, a, tip, c, g);
      }
    };
    // Always shut: what lies inside of another part is dropped later (`bakeAo`).
    if (top !== null) close(rings[rings.length - 1], top ?? { y: 0, shade: 0.7 }, true);
    if (bottom !== null) close(rings[0], bottom ?? { y: 0, shade: 0.7 }, false);
    return rings;
  }
  /** Round part of a neutral material: `profile` = [[y, r], ...] from below, about the axis `x`, `z`. */
  turn({
    profile,
    cell,
    colour,
    sides = 8,
    x = 0,
    z = 0,
    repeat = 1,
    from = 0,
    crease = false,
    shade = 1,
    axis,
    rough = 0,
  }) {
    const zone = this.zone(colour);
    const group = this.group();
    const len = profile[profile.length - 1][0] - profile[0][0] || 1;
    const rings = profile.map(([h, r0, tone = 1], j) =>
      Array.from({ length: sides + 1 }, (_, i) => {
        const r = r0 * (1 + rough * rnd(i % sides, j, from));
        const w = ((i / sides) * 360 + from) * (Math.PI / 180);
        const q = [Math.sin(w) * r, h, Math.cos(w) * r];
        return {
          p: axis
            ? add(add(add(axis.o, axis.u, q[0]), axis.v, q[1]), axis.w, q[2])
            : [x + q[0], q[1], z + q[2]],
          uv: this.atlas.at(
            cell,
            Math.abs((((i / sides) * repeat * 2) % 2) - 1),
            clamp((h - profile[0][0]) / len),
          ),
          shade: shade * tone,
        };
      }),
    );
    for (let j = 0; j + 1 < rings.length; j += 1)
      this.grid([rings[j], rings[j + 1]], zone, crease ? this.group() : group);
    return this;
  }
  /** Spike: base centre, direction, radius, height; `collar` = a ring at its foot. */
  spike({
    o,
    dir,
    r,
    h,
    sides = 4,
    colour,
    cell = 'steel',
    turn = 0,
    collar,
    tint = 1,
    flat = 1,
    up = [0, 1, 0],
  }) {
    const w = unit(dir);
    const u = unit(cross(Math.abs(dot(w, up)) > 0.92 ? [0, 0, 1] : up, w));
    const v = cross(w, u);
    const zone = this.zone(colour);
    const ring = (R, H) =>
      Array.from({ length: sides }, (_, i) => {
        const a = ((i + turn) / sides) * Math.PI * 2;
        return add(add(add(o, u, Math.cos(a) * R), v, Math.sin(a) * R * flat), w, H);
      });
    const group = this.group();
    const base = ring(r, 0);
    const tip = add(o, w, h);
    const tone = (i) => tint * (0.86 + 0.28 * ((i * 0.618 + turn) % 1));
    base.forEach((p, i) => {
      const q = base[(i + 1) % sides];
      const [s, t] = [0.12 + 0.76 * ((i * 0.37 + o[0] * 3 + 9) % 1), 0.15];
      this.tri(
        { p, uv: this.atlas.at(cell, s, t), shade: tone(i) * 0.9 },
        { p: q, uv: this.atlas.at(cell, s + 0.18, t), shade: tone(i) * 0.9 },
        { p: tip, uv: this.atlas.at(cell, s + 0.09, t + 0.5), shade: tone(i) * 1.12 },
        zone,
        sides > 4 ? group : this.group(),
      );
    });
    if (collar) {
      const [R, H] = collar;
      const g = this.group();
      const [low, high] = [ring(R, -0.004), ring(R * 0.92, H)];
      const vert = (p, i, t) => ({
        p,
        uv: this.atlas.at(cell, (i / sides) * 0.6, t),
        shade: tint * 0.85,
      });
      this.grid(
        [
          low.map((p, i) => vert(p, i, 0.2)),
          high.map((p, i) => vert(p, i, 0.3)),
          ring(r * 0.95, H).map((p, i) => vert(p, i, 0.36)),
        ],
        zone,
        g,
        { loop: true },
      );
    }
  }
  /**
   * A bent horn, petal or strap: `path` = [{ p, r, side? }], cross-section an ellipse (`flat` = thickness / width) whose wide side looks along `out(i)`.
   * Its front half carries the strip `cell` (or a neutral cell and a colour).
   */
  tube({
    path,
    out,
    cell,
    strip = false,
    colour,
    sides = 6,
    flat = 1,
    tip = true,
    sections,
    shade = 1,
    group = this.group(),
    uvOf,
  }) {
    const zone = this.zone(colour);
    const n = path.length;
    const span = this.atlas.cells[cell];
    const rings = path.map(({ p, r, f = flat, tone = 1 }, j) => {
      const dir = unit(add(path[Math.min(j + 1, n - 1)].p, path[Math.max(j - 1, 0)].p, -1));
      const o0 = out(j, p);
      const w = unit(add(o0, dir, -dot(o0, dir)));
      const u = cross(dir, w);
      const t = sections ? sections[j] : j / (n - 1);
      return Array.from({ length: sides }, (_, i) => {
        const a = (i / sides) * 360;
        const rad = (a * Math.PI) / 180;
        const g0 = a > 180 ? a - 360 : a;
        const g = Math.abs(g0) > 90 ? Math.sign(g0) * 180 - g0 : g0;
        const s = 0.5 + 0.5 * lerp(Math.sin((g * Math.PI) / 180), g / 90, 0.5);
        const at = add(add(p, u, Math.sin(rad) * r), w, Math.cos(rad) * r * f);
        return {
          p: at,
          uv: uvOf
            ? uvOf(at)
            : strip
              ? this.atlas.along(cell, lerp(span.a[0], span.a[1], t), s)
              : this.atlas.at(cell, s, t),
          shade: shade * tone,
        };
      });
    });
    this.grid(rings, zone, group, { loop: true });
    for (let i = 0; i < sides; i += 1)
      this.tri(
        rings[0][(i + 1) % sides],
        rings[0][i],
        { ...rings[0][0], p: path[0].p },
        zone,
        group,
      );
    if (tip)
      for (let i = 0; i < sides; i += 1) {
        const last = rings[n - 1];
        const mid = { ...last[0], p: path[n - 1].p };
        this.tri(last[i], last[(i + 1) % sides], mid, zone, group);
      }
    return rings;
  }
  /** Thin leaf, two sides, folded along its rib. */
  leaf({
    o,
    dir,
    up,
    len,
    wide,
    colour,
    cell = 'leaf',
    curl = 0.25,
    tint = 1,
    thick = 0.0022,
    shape = [
      [0, 0.12],
      [0.35, 1],
      [0.7, 0.72],
      [1, 0],
    ],
  }) {
    const w = unit(dir);
    const n0 = unit(add(up, w, -dot(up, w)));
    const u = cross(w, n0);
    const zone = this.zone(colour);
    const rows = shape.map(([t, k]) => {
      const mid = add(add(o, w, t * len), n0, curl * len * t * t);
      return [-1, 0, 1].map((q) => ({
        p: add(add(mid, u, (q * k * wide) / 2), n0, Math.abs(q) * k * wide * 0.16),
        uv: this.atlas.at(cell, 0.5 + q * 0.46 * Math.max(k, 0.05), t),
        shade: tint,
      }));
    });
    const back = rows.map((row) =>
      row.map((v) => ({ ...v, p: add(v.p, n0, -thick), shade: tint * 0.8 })),
    );
    this.grid(rows, zone, this.group());
    this.grid(back, zone, this.group(), { flip: true });
  }
  /**
   * A flat head out of a picture by columns: `xs` = columns (px), `span(b)` = [low, high] shares, `rows` = shares between them, `z(b, v)` half thickness (m).
   */
  blade({
    cell,
    xs,
    span,
    rows,
    z,
    X,
    y,
    back = 0.7,
    centre = () => 0,
    rim,
    rimCell = 'steel',
    shadeOf = () => 1,
    crease = false,
  }) {
    const at = (b, v) => {
      const [lo, hi] = span(b);
      return lerp(lo, hi, v);
    };
    const side = (sign) =>
      rows.map((v) =>
        xs.map((b) => {
          const a = at(b, v);
          return {
            p: [X(b, a), y(a), centre(b) + sign * z(b, v, a)],
            uv: this.atlas.plane(cell, a, b),
            shade: shadeOf(b, v) * (sign < 0 ? back + 0.3 : 1),
          };
        }),
      );
    const [front, rear] = [side(1), side(-1)];
    const zone = this.zone();
    if (crease) {
      for (let j = 0; j + 1 < rows.length; j += 1)
        this.grid([front[j], front[j + 1]], zone, this.group());
    } else this.grid(front, zone, this.group());
    this.grid(rear, zone, this.group(), { flip: true });
    const loop = [
      ...front[0].map((_, i) => [0, i]),
      ...rows.slice(1).map((_, j) => [j + 1, xs.length - 1]),
      ...xs.slice(0, -1).map((_, i) => [rows.length - 1, xs.length - 2 - i]),
      ...rows.slice(1, -1).map((_, j) => [rows.length - 2 - j, 0]),
    ];
    const g = this.group();
    const c = rim ? this.zone(rim) : zone;
    const v = (q, n) =>
      rim ? { ...q, uv: this.atlas.at(rimCell, 0.2 + 0.6 * ((n * 0.21) % 1), 0.5) } : q;
    loop.forEach(([j, i], n) => {
      const [k, m] = loop[(n + 1) % loop.length];
      this.quad(
        v(rear[j][i], n),
        v(rear[k][m], n + 1),
        v(front[k][m], n + 1),
        v(front[j][i], n),
        c,
        g,
      );
    });
  }
  /** A strap laid on the piece as it is: `path` = points `{ p, n }`. */
  strap({
    path,
    wide,
    thick = 0.004,
    cell = 'leather',
    colour,
    tint = 1,
    closed = false,
    sink = 0.006,
  }) {
    const zone = this.zone(colour);
    const n = path.length;
    const rows = path.map(({ p, n: nn }, j) => {
      const dir = unit(
        add(
          path[closed ? (j + 1) % n : Math.min(j + 1, n - 1)].p,
          path[closed ? (j - 1 + n) % n : Math.max(j - 1, 0)].p,
          -1,
        ),
      );
      const u = unit(cross(dir, nn));
      const t = j / (n - 1);
      const v = (q, h, s, shade) => ({
        p: add(add(p, u, q), nn, h),
        uv: this.atlas.at(cell, s, 0.05 + 0.9 * Math.abs(((t * 2) % 2) - 1)),
        shade: tint * shade,
      });
      return [
        v(-wide / 2, -sink, 0.1, 0.65),
        v(-wide / 2, thick, 0.16, 1),
        v(wide / 2, thick, 0.44, 1),
        v(wide / 2, -sink, 0.5, 0.65),
      ];
    });
    if (closed) rows.push(rows[0]);
    for (const k of [0, 1, 2])
      this.grid(
        rows.map((r) => [r[k], r[k + 1]]),
        zone,
        this.group(),
      );
  }
  /** Points of the present surface under a painted path: `list` = [[x, y], ...], looked at along `-z * sign`. */
  drape(list, { sign = 1, lift = 0 } = {}) {
    const tree = new Tree(this.soup);
    return list
      .map(([x, y]) => {
        const hit = tree.ray(x, y, sign, 0, 0, -sign);
        if (!hit) return null;
        const q = hit.tri * 9;
        const c = [0, 3, 6].map((k) => this.soup.pos.slice(q + k, q + k + 3));
        const n = unit(cross(add(c[1], c[0], -1), add(c[2], c[0], -1)));
        return { p: add([x, y, sign - sign * hit.t], n, lift), n: unit(add(n, [0, 0, sign], 0.8)) };
      })
      .filter(Boolean);
  }
  /** The same from above: `list` = [[x, z], ...]. */
  over(list, lift = 0) {
    const tree = new Tree(this.soup);
    return list.map(([x, z]) => {
      const hit = tree.ray(x, 2, z, 0, -1, 0);
      const q = hit.tri * 9;
      const c = [0, 3, 6].map((k) => this.soup.pos.slice(q + k, q + k + 3));
      const n = unit(cross(add(c[1], c[0], -1), add(c[2], c[0], -1)));
      return { p: add([x, 2 - hit.t, z], n, lift), n: unit(add(n, [0, 1, 0], 0.6)) };
    });
  }
  finish({ crease = 38, ao = {} } = {}) {
    let soup = computeNormals(this.soup, crease);
    soup = bakeAo(soup, new Tree(soup), {
      rays: 48,
      reach: 0.09,
      strength: 0.75,
      hidden: 0.004,
      ...ao,
    });
    for (const key of ['pos', 'nrm'])
      for (let i = 0; i < soup[key].length; i += 3) {
        const [x, z] = [soup[key][i], soup[key][i + 2]];
        soup[key][i] = -z;
        soup[key][i + 2] = x;
      }
    this.soup = soup;
    return this;
  }
}

/** GLB like the shields: one mesh, int16 positions, uint16 uvs, byte normals and colours, no texture inside. */
export async function toGlb(name, { soup, palette }) {
  const doc = new Document();
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  const buffer = doc.createBuffer();
  const HALF = Math.max(...soup.pos.map(Math.abs));
  const verts = new Map();
  const index = [];
  const data = { pos: [], nrm: [], uv: [], color: [] };
  const srgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
  const names = Object.fromEntries(
    Object.entries(palette).map(([zone, colour]) => [
      zoneId(zone),
      colour ? linearOf(colour) : [MEAN, MEAN, MEAN],
    ]),
  );
  const max = 1;
  for (let c = 0; c < soup.zone.length; c += 1) {
    const row = {
      pos: [0, 1, 2].map((q) => Math.round((soup.pos[c * 3 + q] / HALF) * 32767)),
      nrm: [0, 1, 2].map((q) => Math.round(soup.nrm[c * 3 + q] * 127)),
      uv: [0, 1].map((q) => Math.round(clamp(soup.uv[c * 2 + q]) * 65535)),
      color: [
        ...names[soup.zone[c]].map((x) =>
          Math.round(srgb(Math.min((x * soup.shade[c]) / MEAN, max)) * 255),
        ),
        255,
      ],
    };
    const key = [row.pos, row.nrm.map((x) => x >> 3), row.uv, row.color.map((x) => x >> 2)].join();
    if (!verts.has(key)) {
      verts.set(key, verts.size);
      for (const [n, v] of Object.entries(row)) data[n].push(...v);
    }
    index.push(verts.get(key));
  }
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
        .createNode(name)
        .setMesh(doc.createMesh(name).addPrimitive(prim))
        .setScale([HALF, HALF, HALF])
        .setExtras({ role: 'gear' }),
    );
  return { bytes: await io.writeBinary(doc), triangles: index.length / 3 };
}
