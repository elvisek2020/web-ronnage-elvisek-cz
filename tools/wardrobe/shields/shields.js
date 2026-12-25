/**
 * Seven shields after their painted icons (and the two of the first levels). The face is the project's own painting laid over a domed mesh with the
 * same outline; space of the game's gear: x right, y up, face +Z, origin at the grip, so `content/visuals/characters.yaml` mounts stay as they are.
 */
import { Document, io, KHRMeshQuantization } from '../lib/env.js';
import { computeNormals, Soup, zoneId } from '../lib/geo.js';
import { linearOf, MEAN } from '../lib/paint.js';

const clamp = (x, a = 0, b = 1) => Math.min(Math.max(x, a), b);
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** `tall` m, `bulge` m of the dome, `keel` m of the ridge in the middle, `rim` width and height, `boss` radius and height, `ribs` of the shell. */
const FORMS = {
  buckler: {
    tall: 0.46,
    bulge: 0.035,
    rim: [0.032, 0.008],
    boss: [0.092, 0.05],
    round: true,
    back: '#5a3d28',
    metal: '#6d757e',
  },
  hide: {
    tall: 0.5,
    bulge: 0.04,
    rim: [0.034, 0.008],
    boss: [0.062, 0.035],
    round: true,
    back: '#5a3d28',
    metal: '#6d757e',
  },
  guild: {
    tall: 0.53,
    bulge: 0.042,
    rim: [0.04, 0.009],
    boss: [0.09, 0.026],
    round: true,
    back: '#4e3524',
    metal: '#a07632',
  },
  glade: {
    tall: 0.62,
    bulge: 0.05,
    keel: 0.012,
    rim: [0.03, 0.008],
    back: '#4e3524',
    metal: '#a57a35',
  },
  lakeside: {
    tall: 0.58,
    bulge: 0.05,
    rim: [0.032, 0.008],
    ribs: 0.012,
    back: '#3c3026',
    metal: '#97a3a7',
  },
  ridge: {
    tall: 0.6,
    bulge: 0.05,
    keel: 0.016,
    rim: [0.036, 0.009],
    back: '#41332a',
    metal: '#7f8993',
  },
  highland: {
    tall: 0.62,
    bulge: 0.05,
    keel: 0.02,
    rim: [0.034, 0.009],
    back: '#4d3524',
    metal: '#9aa2aa',
  },
  ashen: {
    tall: 0.68,
    bulge: 0.055,
    keel: 0.018,
    rim: [0.03, 0.006],
    boss: [0.066, 0.04],
    back: '#241d1b',
    metal: '#39363a',
  },
  beacon: {
    tall: 0.72,
    bulge: 0.055,
    keel: 0.012,
    rim: [0.034, 0.01],
    back: '#3a2a22',
    metal: '#c8952f',
  },
};

function build(atlas, name) {
  const cell = `shield_${name}`;
  const { art } = atlas.cells[cell];
  const form = FORMS[name];
  const by = Boolean(art.columns);
  const top = by ? Math.min(...art.columns.map((c) => c[0])) : art.rows[0][0];
  const bottom = by ? Math.max(...art.columns.map((c) => c[1])) : art.rows[art.rows.length - 1][0];
  const k = form.tall / (bottom - top);
  const all = by
    ? [art.left, art.right]
    : [Math.min(...art.rows.map((r) => r[1])), Math.max(...art.rows.map((r) => r[3]))];
  const [cx, cy] = [(all[0] + all[1]) / 2, (top + bottom) / 2];
  const half = ((all[1] - all[0]) / 2) * k;
  const lookup = (list, t) => {
    const i = clamp(t) * (list.length - 1);
    const [a, b] = [list[Math.floor(i)], list[Math.min(Math.floor(i) + 1, list.length - 1)]];
    return a.map((v, n) => v + (b[n] - v) * (i % 1));
  };
  /** Cell coordinates -> metres on the face. */
  const at = (s, t) => {
    if (by) {
      const [a, b] = lookup(art.columns, s);
      return [(art.left + (art.right - art.left) * s - cx) * k, (cy - (a + (1 - t) * (b - a))) * k];
    }
    const [y, l, , r] = lookup(art.rows, 1 - t);
    return [(l + (r - l) * s - cx) * k, (cy - y) * k];
  };
  // Lines: the rim, the middle and a few between; the corners of the outline get their own rows.
  const rim = form.rim[0];
  const ls = [0, rim / (2 * half), (rim * 1.35) / (2 * half), 0.27, 0.39, 0.5];
  const S = [
    ...ls,
    ...ls
      .slice(0, -1)
      .reverse()
      .map((x) => 1 - x),
  ];
  const lt = [0, rim / form.tall, (rim * 1.35) / form.tall];
  const inner = Array.from(
    { length: name === 'ashen' || name === 'lakeside' ? 11 : 8 },
    (_, i) => 0.16 + (0.68 * i) / (name === 'ashen' || name === 'lakeside' ? 10 : 7),
  );
  const T = [
    ...lt,
    0.105,
    ...inner,
    0.895,
    ...lt
      .slice()
      .reverse()
      .map((x) => 1 - x),
  ];
  const depth = ([x, y], s, t) => {
    const r2 = form.round
      ? (x * x + y * y) / half ** 2
      : (x / half) ** 2 * 0.8 + (y / (form.tall / 2)) ** 2 * 0.2;
    let z = 0.075 + form.bulge * (1 - Math.min(r2, 1));
    if (form.keel) z += form.keel * (1 - Math.min(Math.abs(x) / half, 1)) ** 1.5;
    if (form.ribs)
      z +=
        form.ribs *
        Math.abs(Math.sin(((Math.atan2(x, y + form.tall * 0.42) / Math.PI) * 180) / 14)) *
        smooth(-0.2, 0.05, y);
    const edge = Math.min(s, 1 - s) * 2 * half;
    const edgeT = Math.min(t, 1 - t) * form.tall;
    const near = Math.min(edge, edgeT);
    if (near < rim * 1.05) z += form.rim[1];
    if (form.boss) {
      const d = Math.hypot(x, y) / form.boss[0];
      if (d < 1) z += form.boss[1] * Math.sqrt(1 - d * d * 0.92);
    }
    return z;
  };
  const front = T.map((t) =>
    S.map((s) => {
      const p = at(s, t);
      return { p: [p[0], p[1], depth(p, s, t)], uv: atlas.at(cell, s, t) };
    }),
  );
  const soup = new Soup();
  const colour = { paint: null, back: form.back, metal: form.metal };
  const push = (list, zone, group, shade) => {
    for (const c of list) {
      soup.pos.push(...c.p);
      soup.nrm.push(0, 0, 1);
      soup.uv.push(...c.uv);
      soup.joint.push(0, 0, 0, 0);
      soup.weight.push(1, 0, 0, 0);
      soup.zone.push(zoneId(zone));
      soup.shade.push(shade);
    }
    soup.group.push(group);
    soup.pair.push(0);
  };
  const quad = (a, b, c, d, zone, group, shade = 1) => {
    for (const tri of [
      [a, b, c],
      [a, c, d],
    ]) {
      const [p, q, r] = tri.map((x) => x.p);
      const n = [0, 1, 2].map((i) => q[i] - p[i]);
      const m = [0, 1, 2].map((i) => r[i] - p[i]);
      const area = Math.hypot(
        n[1] * m[2] - n[2] * m[1],
        n[2] * m[0] - n[0] * m[2],
        n[0] * m[1] - n[1] * m[0],
      );
      if (area > 1e-7) push(tri, zone, group, shade);
    }
  };
  const [NS, NT] = [S.length, T.length];
  for (let j = 0; j + 1 < NT; j += 1)
    for (let i = 0; i + 1 < NS; i += 1)
      quad(front[j][i], front[j][i + 1], front[j + 1][i + 1], front[j + 1][i], 'paint', 0);
  // Rim wall and the back (planks), a little dished.
  const loop = [
    ...S.map((_, i) => [0, i]),
    ...T.slice(1).map((_, j) => [j + 1, NS - 1]),
    ...S.slice(0, -1).map((_, i) => [NT - 1, NS - 2 - i]),
    ...T.slice(1, -1).map((_, j) => [NT - 2 - j, 0]),
  ];
  const flat = (v) => atlas.at('trim', 0.5 + v[0] * 0.8, 0.5 + v[1] * 0.6);
  const back = (v) => ({ p: [v.p[0] * 0.985, v.p[1] * 0.985, v.p[2] - 0.022], uv: flat(v.p) });
  for (let n = 0; n < loop.length; n += 1) {
    const [a, b] = [loop[n], loop[(n + 1) % loop.length]].map(([j, i]) => front[j][i]);
    quad(back(a), back(b), { ...b, uv: flat(b.p) }, { ...a, uv: flat(a.p) }, 'metal', 1, 0.8);
  }
  const wood = (v) => ({
    p: [v.p[0] * 0.985, v.p[1] * 0.985, Math.min(v.p[2] - 0.022, 0.1)],
    uv: atlas.at('leather', 0.5 + v.p[0], 0.5 + v.p[1]),
  });
  const js = [0, 3, Math.floor(NT / 2), NT - 4, NT - 1];
  const is = [0, 3, Math.floor(NS / 2), NS - 4, NS - 1];
  for (let j = 0; j + 1 < js.length; j += 1)
    for (let i = 0; i + 1 < is.length; i += 1) {
      const g = (q, w) => wood(front[js[q]][is[w]]);
      quad(g(j + 1, i), g(j + 1, i + 1), g(j, i + 1), g(j, i), 'back', 2, 0.6);
    }
  computeNormals(soup, 34);
  return { soup, colour };
}

async function write(name, { soup, colour }) {
  const doc = new Document();
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  const buffer = doc.createBuffer();
  const HALF = 0.4;
  const verts = new Map();
  const index = [];
  const data = { pos: [], nrm: [], uv: [], color: [] };
  const srgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
  const names = {
    [zoneId('paint')]: [MEAN, MEAN, MEAN],
    [zoneId('back')]: linearOf(colour.back),
    [zoneId('metal')]: linearOf(colour.metal),
  };
  for (let c = 0; c < soup.zone.length; c += 1) {
    const row = {
      pos: [0, 1, 2].map((q) => Math.round((soup.pos[c * 3 + q] / HALF) * 32767)),
      nrm: [0, 1, 2].map((q) => Math.round(soup.nrm[c * 3 + q] * 127)),
      uv: [0, 1].map((q) => Math.round(clamp(soup.uv[c * 2 + q]) * 65535)),
      color: [
        ...names[soup.zone[c]].map((x) =>
          Math.round(srgb(Math.min((x * soup.shade[c]) / MEAN, 1)) * 255),
        ),
        255,
      ],
    };
    const key = JSON.stringify(row);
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
        .createNode(`shield_${name}`)
        .setMesh(doc.createMesh(name).addPrimitive(prim))
        .setScale([HALF, HALF, HALF])
        .setExtras({ role: 'gear' }),
    );
  return { bytes: await io.writeBinary(doc), triangles: index.length / 3 };
}
/** `[{ name, bytes, triangles, reads }]`: the nine shields that live in the atlas of the warden. */
export async function buildShields(atlas) {
  const out = [];
  for (const name of Object.keys(FORMS)) {
    const { sheet } = atlas.cells[`shield_${name}`].shield;
    out.push({ name, reads: [`paintings:${sheet}`], ...(await write(name, build(atlas, name))) });
  }
  return out;
}
