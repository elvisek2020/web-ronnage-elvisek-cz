// The atlas of the staffs: cuts of the paintings, unrolled, 1024 px.
import { toWebp } from '../lib/env.js';
import { upright } from './art.js';
import { CELLS } from './cells.js';

const SIZE = [1024, 1024];
const PAD = 2;
const c01 = (x) => Math.min(Math.max(x, 0), 1);
const MATTE = 0.6;
const gloss = (x) => MATTE + 0.4 * c01(x);
const glow = (x) => MATTE - 0.4 * c01(x);
const smooth = (a, b, x) => {
  const t = c01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// Shelves, highest first: the same list always gives the same places.
const PLACES = (() => {
  const out = {};
  let [x, y, row] = [0, 0, 0];
  for (const [id, c] of Object.entries(CELLS).sort(
    (a, b) => b[1].h - a[1].h || b[1].w - a[1].w || (a[0] < b[0] ? -1 : 1),
  )) {
    const [w, h] = [c.w + 2 * PAD, c.h + 2 * PAD];
    if (x + w > SIZE[0]) {
      x = 0;
      y += row;
      row = 0;
    }
    if (y + h > SIZE[1]) throw new Error(`the atlas is full at ${id}`);
    out[id] = { x: x + PAD, y: y + PAD, w: c.w, h: c.h };
    x += w;
    row = Math.max(row, h);
  }
  out.used = y + row;
  return out;
})();
/** Atlas uv of a cell; t = 1 is its top. */
export function uvOf(id, s, t) {
  const p = PLACES[id];
  if (!p) throw new Error(`no cell ${id}`);
  return [
    (p.x + 0.5 + c01(s) * (p.w - 1)) / SIZE[0],
    (p.y + 0.5 + (1 - c01(t)) * (p.h - 1)) / SIZE[1],
  ];
}

const isKey = ([r, g, b]) => Math.min(r, b) - g > 0.3;
const isLine = ([r, g, b]) => 0.35 * r + 0.55 * g + 0.1 * b < 0.15;
/** Points of the centre line at even steps: { p, n (to the right), hw }. */
async function lineOf(id, count = 96) {
  const c = CELLS[id];
  const at = await upright(c.of);
  const P = c.path;
  const dist = [0];
  for (let i = 1; i < P.length; i += 1)
    dist.push(dist[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  const total = dist[dist.length - 1];
  const point = (f) => {
    const d = c01(f) * total;
    let i = 1;
    while (i < P.length - 1 && dist[i] < d) i += 1;
    const k = (d - dist[i - 1]) / (dist[i] - dist[i - 1]);
    // Catmull-Rom through the points.
    const q = [P[Math.max(i - 2, 0)], P[i - 1], P[i], P[Math.min(i + 1, P.length - 1)]];
    return [0, 1].map(
      (a) =>
        0.5 *
        (2 * q[1][a] +
          (q[2][a] - q[0][a]) * k +
          (2 * q[0][a] - 5 * q[1][a] + 4 * q[2][a] - q[3][a]) * k * k +
          (3 * q[1][a] - q[0][a] - 3 * q[2][a] + q[3][a]) * k ** 3),
    );
  };
  const rows = Array.from({ length: count }, (_, i) => {
    const f = i / (count - 1);
    const [a, b] = [point(f - 0.01), point(f + 0.01)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const n = [(b[1] - a[1]) / l, -(b[0] - a[0]) / l];
    const p = point(f);
    if (c.hw) {
      const list = [c.hw].flat();
      const x = f * (list.length - 1);
      const hw =
        list.length > 1
          ? list[Math.floor(x)] +
            (list[Math.min(Math.floor(x) + 1, list.length - 1)] - list[Math.floor(x)]) * (x % 1)
          : list[0];
      return { p, n, l: -hw, r: hw };
    }
    const edge = (sign) => {
      let last = 0;
      for (let d = 1; d <= (c.max ?? 20) + 3; d += 0.5) {
        const q = at(p[0] + sign * n[0] * d, p[1] + sign * n[1] * d);
        // The black outline (with the ground shining through at its edge): its beginning, if the ground follows.
        if (isKey(q)) return Math.max((last || d) - 1, 2) * sign;
        if (isLine(q)) last ||= d;
        else last = 0;
      }
      return (c.max ?? 20) * sign;
    };
    return { p, n, l: edge(-1), r: edge(1) };
  });
  // Bark is rough, texels are few: the outline is smoothed over a few rows.
  return rows.map((row, i) => {
    const near = rows.slice(Math.max(i - 1, 0), i + 2);
    const m = (k) => near.reduce((s, q) => s + q[k], 0) / near.length;
    return { ...row, l: m('l'), r: m('r') };
  });
}

/** Painted colour -> stored colour and surface. */
function surface(look, [r, g, b], x, y) {
  const v = Math.max(r, g, b);
  const sat = v > 0 ? (v - Math.min(r, g, b)) / v : 0;
  const warm = r > b;
  const l = 0.3 * r + 0.55 * g + 0.15 * b;
  switch (look) {
    case 'metal':
      return gloss(0.35 + 0.5 * smooth(0.3, 0.85, v));
    case 'gold':
      return b > r ? glow(0.24 * smooth(0.5, 0.95, v)) : gloss(0.7);
    case 'steel':
      return sat < 0.35 ? gloss(0.55) : gloss(0.1);
    case 'enamel':
      return gloss(0.55);
    case 'stone':
      return gloss(0.22);
    case 'horn':
      return gloss(0.16);
    case 'wood':
      return gloss(0.05);
    case 'pearl':
      return gloss(0.22);
    case 'bell':
      return warm && sat > 0.55 && v > 0.62 && y > 0.18 && y < 0.7
        ? glow(0.55 * smooth(0.6, 0.95, v))
        : gloss(0.6);
    // Only the light lines shine, the glass keeps its gloss.
    case 'orb': {
      const k = smooth(0.62, 0.95, l) * (1 - smooth(0.93, 1, l) * 0.3);
      return k > 0.06 ? glow(0.34 * k) : gloss(0.5 * (1 - k));
    }
    case 'gem':
      return glow(0.12 + 0.3 * smooth(0.55, 0.95, l));
    case 'rune':
      return b > r * 1.25 && v > 0.4 ? glow(0.75 * smooth(0.35, 0.9, v)) : gloss(0.04);
    case 'chalk': {
      const k = smooth(0.0, 0.1, b - r) * smooth(0.75, 0.98, v);
      return k > 0.05 ? glow(0.5 * k) : MATTE;
    }
    case 'fire':
      return warm && sat > 0.6 && v > 0.5
        ? glow(0.6 * smooth(0.45, 0.95, v) * smooth(0.55, 0.8, sat))
        : gloss(0.16);
    case 'flame':
      return glow(0.16 + 0.36 * smooth(0.5, 0.95, v));
    case 'sun':
      return glow(0.3 + 0.22 * smooth(0.4, 0.95, l));
    case 'silver':
      return gloss(0.16);
    case 'ice':
      return glow(0.06 + 0.12 * smooth(0.55, 0.95, l));
    case 'sign':
      return warm && sat > 0.5 && v > 0.55 ? glow(0.62 * smooth(0.5, 0.9, v)) : gloss(0.35);
    case 'lamp':
      return glow(0.62 * smooth(0.25, 0.8, v));
    default:
      return MATTE;
  }
}
const despill = (c, of) => {
  if (of === 'beacon_focus' || of.startsWith('highland')) return c;
  const s = Math.min(c[0], c[2]) - c[1];
  if (s > 0 && 0.35 * c[0] + 0.55 * c[1] + 0.1 * c[2] < 0.22) return [c[0] - s, c[1], c[2] - s];
  return s > 0.06 ? [c[0] - (s - 0.06), c[1], c[2] - (s - 0.06)] : c;
};
const lumOf = (c) => 0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2];
const percentile = (list, q) => [...list].sort((x, y) => x - y)[Math.floor(q * (list.length - 1))];
/** Crystals: rock, wood and ground that stand before or beside them take the colour of the nearest facet. */
function fill(px, w) {
  const good = px.map(
    (q) =>
      lumOf(q) > 0.3 &&
      q[2] > q[0] + 0.03 &&
      q[2] >= q[1] - 0.02 &&
      Math.min(q[0], q[2]) - q[1] < 0.12,
  );
  // A pixel at the edge of the outline is half of it: not good either.
  const sure = good.map((g, i) => g && [-1, 1, -w, w].every((d) => good[i + d] ?? true));
  let out = px.map((q, i) => (sure[i] ? [...q] : null));
  while (out.some((q) => !q)) {
    const next = [...out];
    for (let i = 0; i < out.length; i += 1) {
      if (out[i]) continue;
      const near = [i % w ? i - 1 : -1, i % w < w - 1 ? i + 1 : -1, i - w, i + w]
        .map((k) => out[k])
        .filter(Boolean);
      if (near.length)
        next[i] = [0, 1, 2].map((k) => near.reduce((s, q) => s + q[k], 0) / near.length);
    }
    if (next.every((q, i) => q === out[i])) break;
    out = next;
  }
  return out;
}
/** The dark outline (and the ground behind it) at the sides of a cut: replaced by what lies inside of it, turned round. */
function heal(px, w, h, c) {
  const l = px.map(lumOf);
  const middle = percentile(
    l.filter((_, i) => Math.abs((i % w) / w - 0.5) < 0.2),
    0.5,
  );
  const dark = Math.min(middle * (c.heal ?? 0.5), 0.17);
  const bad = (i) =>
    l[i] < dark || (l[i] < 0.24 && Math.min(px[i][0], px[i][2]) - px[i][1] > 0.045);
  const reach = Math.round(w * 0.3);
  const raw = [];
  for (let y = 0; y < h; y += 1)
    raw.push(
      [0, 1].map((side) => {
        let [e, n] = [0, 0];
        for (let k = 0; k < reach; k += 1)
          if (bad(y * w + (side ? w - 1 - k : k))) {
            n += 1;
            if (n >= 0.4 * (k + 1)) e = k + 2.5;
          }
        return e;
      }),
    );
  // The edge runs smoothly from row to row.
  const R = 5;
  const edges = raw.map((_, y) =>
    [0, 1].map((side) => {
      let top = 0;
      for (let d = -R; d <= R; d += 1)
        top = Math.max(top, (raw[y + d]?.[side] ?? 0) * (1 - (Math.abs(d) / (R + 1)) ** 2));
      return top;
    }),
  );
  const at = (x, y) => {
    const X = Math.min(Math.max(x, 0), w - 1);
    const i = Math.floor(X);
    const f = X - i;
    const [p, q] = [px[y * w + i], px[y * w + Math.min(i + 1, w - 1)]];
    return p.map((v, k) => v + (q[k] - v) * f);
  };
  const out = [];
  for (let y = 0; y < h; y += 1) {
    const [a, b] = [edges[y][0], w - 1 - edges[y][1]];
    // Turned round at the edge, slightly squeezed: the copy is no mirror picture of the sign beside it.
    for (let x = 0; x < w; x += 1)
      out.push(
        x < a ? at(a + (a - x) * 0.6, y) : x > b ? at(b - (x - b) * 0.6, y) : [...px[y * w + x]],
      );
  }
  return out;
}
/** Bark: the darkest fifth is lifted, so that a side seen from an angle has no black patches. */
function lift(px, amount) {
  const low = percentile(px.map(lumOf), 0.3);
  return px.map((q) => {
    const l = lumOf(q);
    return l >= low
      ? q
      : q.map((x) => x * Math.min((low - (low - l) * (1 - amount)) / Math.max(l, 0.02), 3));
  });
}
/** Fire that stays orange when it shines: green follows red at a distance. */
const ember = ([r, g, b], k = 0.62, deep = 0.16) =>
  r > b && r > 0.45
    ? [r, Math.min(g, k * r * Math.min(1, g / r) ** 0.9), Math.min(b, deep * r)]
    : [r, g, b];
const RECOLOUR = {
  fire: (q) => ember(q, 0.62),
  flame: (q) => ember(q, 0.64, 0.08),
  // The sun in the ashen staff: the glow of the molten ball, no white highlight.
  sun: (q, s, t) => {
    const e = Math.hypot(2 * s - 1, 2 * t - 1);
    const l = c01(0.5 - 0.3 * e + 1.05 * (lumOf(q) - 0.3));
    return [c01(0.5 + 0.8 * l), 0.03 + 0.62 * l * l + 0.12 * l, 0.012 + 0.09 * l * l];
  },
  silver: (q) => {
    const l = c01(0.34 + 0.66 * lumOf(q));
    return [0.93 * l, 0.965 * l, l];
  },
  ice: (q) => {
    const l = c01(0.06 + 1.0 * lumOf(q));
    return [0.84 * l, 0.95 * l, Math.min(1, 1.06 * l)];
  },
};
export async function writeAtlas() {
  const [W, H] = SIZE;
  const data = Buffer.alloc(W * H * 4, 0);
  for (const [id, c] of Object.entries(CELLS)) {
    const at = c.of ? await upright(c.of) : null;
    const { x: X, y: Y, w, h } = PLACES[id];
    const line = c.path ? await lineOf(id) : null;
    const lineAt = (t) => {
      const i = c01(t) * (line.length - 1);
      const [a, b] = [line[Math.floor(i)], line[Math.min(Math.floor(i) + 1, line.length - 1)]];
      const f = i % 1;
      const mix = (p, q) => p + (q - p) * f;
      return {
        p: [mix(a.p[0], b.p[0]), mix(a.p[1], b.p[1])],
        n: [mix(a.n[0], b.n[0]), mix(a.n[1], b.n[1])],
        l: mix(a.l, b.l),
        r: mix(a.r, b.r),
      };
    };
    const place = (s, t, turned) => {
      if (c.ball) {
        if (turned) [s, t] = [1 - s, 1 - t];
        const [x, y] = [2 * s - 1, 2 * t - 1];
        const q = Math.hypot(x, y);
        // Angle from the front grows evenly from the middle to the edge: no stretched rim.
        const k = c.flat ? 1 : q > 1e-6 ? Math.sin((Math.min(q, 1.02) * Math.PI) / 2) / q : 1;
        return [c.ball.at[0] + x * k * c.ball.r, c.ball.at[1] + y * k * c.ball.r];
      }
      const { p, n, l, r } = lineAt(t);
      const x = c.round ? Math.sin((s - 0.5) * Math.PI * 0.96) : 2 * s - 1;
      const d = (l + r) / 2 + (x * (r - l)) / 2;
      return [p[0] + n[0] * d, p[1] + n[1] * d];
    };
    let px = [];
    for (let ty = 0; ty < h; ty += 1)
      for (let tx = 0; tx < w; tx += 1) {
        const sum = [0, 0, 0];
        if (c.paint) {
          px.push(c.paint((tx + 0.5) / w, 1 - (ty + 0.5) / h));
          continue;
        }
        for (const [dx, dy] of [
          [0.25, 0.25],
          [0.75, 0.25],
          [0.25, 0.75],
          [0.75, 0.75],
        ])
          at(...place((tx + dx) / w, 1 - (ty + dy) / h)).forEach((q, k) => (sum[k] += q / 4));
        // Claws are painted over the lower half of some balls: there the upper half turned round.
        if (c.ball?.turn !== undefined) {
          const k = 1 - smooth(c.ball.turn - 0.06, c.ball.turn + 0.06, 1 - (2 * ty) / h);
          if (k > 0) {
            const q = at(...place((tx + 0.5) / w, 1 - (ty + 0.5) / h, true));
            for (let i = 0; i < 3; i += 1) sum[i] += (q[i] - sum[i]) * k;
          }
        }
        if (c.ball?.claw) {
          // One claw before the ball: what stands beside it, moved over.
          const [x0, half, shift] = c.ball.claw;
          const [x, y] = [(2 * tx) / w - 1, 1 - (2 * ty) / h];
          const k =
            (1 - smooth(half - 0.08, half + 0.08, Math.abs(x - x0))) * (1 - smooth(0.3, 0.46, y));
          if (k > 0) {
            const q = at(...place((tx + 0.5) / w + shift / 2, 1 - (ty + 0.5) / h));
            for (let i = 0; i < 3; i += 1) sum[i] += (q[i] - sum[i]) * k;
          }
        }
        px.push(sum);
      }
    if (c.look === 'gem' || c.look === 'ice') px = fill(px, w);
    else if (
      c.heal !== false &&
      !c.paint &&
      ((c.round && !['metal', 'bell', 'enamel', 'steel', 'silver'].includes(c.look)) || c.heal)
    )
      px = heal(px, w, h, c);
    if (c.lift ?? (['wood', 'horn', 'matte', 'rune'].includes(c.look) && c.round))
      px = lift(px, c.lift ?? 0.6);
    // Stones: less of the painted light and shade, the facets have their own.
    if (c.calm) {
      const mean = px.reduce((n, q) => n + lumOf(q), 0) / px.length;
      px = px.map((q) => {
        const l = Math.max(lumOf(q), 0.02);
        return q.map((x) => x * ((mean + (l - mean) * (1 - c.calm)) / l));
      });
    }
    if (c.grey)
      px = px.map((q) => {
        const l = lumOf(q);
        return q.map((x, k) => x + ([0.97, 1, 1.05][k] * l - x) * c.grey);
      });
    px = px.map((q, i) => {
      const [s, t] = [((i % w) + 0.5) / w, 1 - (Math.floor(i / w) + 0.5) / h];
      let rgb = c.paint ? q : despill(q, c.of);
      if (c.ball && !c.flat) {
        const dim = 1 - 0.42 * smooth(0.55, 1, Math.hypot(2 * s - 1, 2 * t - 1));
        rgb = rgb.map((x) => x * dim);
      }
      return RECOLOUR[c.look] ? RECOLOUR[c.look](rgb, s, t) : rgb;
    });
    for (let y = -PAD; y < h + PAD; y += 1)
      for (let x = -PAD; x < w + PAD; x += 1) {
        const [tx, ty] = [Math.min(Math.max(x, 0), w - 1), Math.min(Math.max(y, 0), h - 1)];
        const rgb = px[ty * w + tx];
        const o = ((Y + y) * W + X + x) * 4;
        for (let k = 0; k < 3; k += 1) data[o + k] = Math.round(255 * c01(rgb[k] * (c.dim ?? 1)));
        const a = surface(c.look, rgb, (tx + 0.5) / w, 1 - (ty + 0.5) / h);
        data[o + 3] = Math.round(255 * (a < MATTE ? MATTE - (MATTE - a) * (c.glow ?? 1) : a));
      }
  }
  return toWebp(data, W, { Q: 84, alpha_q: 75, effort: 6 });
}
