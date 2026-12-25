// The atlas of the warden's weapons (1024 x 1024): the project's own paintings of the items turned upright, and a few neutral materials coloured per
// vertex. Same meaning as the atlas of the sets: RGB = colour (neutral cells: brightness around MEAN), ALPHA = surface (matte 0.6, metal up, glow down).
import { toWebp } from '../lib/env.js';
import { CELLS as SHARED, fbm, gloss, glow, matte, MEAN, noise, voronoi } from '../lib/paint.js';
import { ARTS, lookAlong } from './arts.js';

const SIZE = 1024;
const PAD = 2;
const c01 = (x) => Math.min(Math.max(x, 0), 1);
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const hsv = ([r, g, b]) => {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d > 0) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, max > 0 ? d / max : 0, max];
};
const isKey = ([r, g, b]) => (r > 0.8 && g > 0.86 && b > 0.86) || Math.min(r, b) - g > 0.36;

/** What a painted pixel is made of. `metal`, `gold` = polish of grey and yellow; `fire` = orange glows; `dull` = everything matte. */
function surfaceOf(rgb, { metal = 0.6, gold = 0.75, fire = 0, hot = 0.62, dull = false }) {
  const [h, s, v] = hsv(rgb);
  if (fire && h < 62 && s > 0.55 && v > hot)
    return glow(fire * c01((v - hot + 0.1) * 2.6) * c01((s - 0.45) * 3));
  if (dull) return matte;
  if (h > 30 && h < 56 && s > 0.45 && v > 0.5) return gloss(gold);
  if (s < 0.3) return gloss(metal * c01(v * 1.7));
  return h > 170 && h < 260 ? gloss(metal * 0.8) : gloss(0.06);
}

/** Neutral materials of the weapons. */
const PAINTERS = {
  steel: SHARED.steel,
  trim: SHARED.trim,
  leather: SHARED.leather,
  /** End of a branch: rings and cracks. */
  endgrain: (s, t) => {
    const d = Math.hypot(s - 0.5, t - 0.5) * 2 + 0.05 * (fbm(s, t, 5, 3, 301) - 0.5);
    const a = Math.atan2(t - 0.5, s - 0.5);
    const crack =
      c01(1 - Math.abs(Math.sin(a * 2.5 + 3 * fbm(s, t, 4, 2, 303))) * 9) * c01(d * 1.6);
    return [
      0.62 +
        0.07 * Math.sin(d * 30 + 4 * fbm(s, t, 3, 2, 304)) +
        0.3 * (fbm(s, t, 12, 3, 302) - 0.5) -
        0.3 * crack -
        0.2 * c01((d - 0.86) * 8),
      matte,
    ];
  },
  moss: (s, t) => {
    const v = voronoi(s, t, 9, 311);
    return [0.5 + 0.32 * (1 - v.d1 * 1.3) + 0.3 * (fbm(s, t, 9, 3, 312) - 0.5), matte];
  },
  /** Broken rock: slabs with light chipped edges. */
  rock: (s, t) => {
    const v = voronoi(s + 0.06 * fbm(s, t, 5, 3, 321), t, 4, 322);
    const gap = v.d2 - v.d1;
    return [
      0.55 +
        0.2 * (v.id - 0.5) +
        0.3 * (fbm(s, t, 12, 4, 323) - 0.5) -
        0.2 * c01(1 - gap * 18) +
        0.16 * c01(1 - Math.abs(gap - 0.1) * 14),
      gloss(0.35),
    ];
  },
  /** One leaf or petal, root at t = 0: midrib and side veins. */
  leaf: (s, t) => {
    const x = Math.abs(s - 0.5) * 2;
    const w = Math.abs((((t - x * 0.32) * 6) % 1) * 2 - 1);
    return [
      0.52 +
        0.24 * c01(1 - x / 0.09) +
        0.12 * c01((w - 0.8) * 5) * c01(1.1 - x) +
        0.2 * (fbm(s, t, 7, 3, 331) - 0.5) +
        0.12 * c01((x - 0.8) * 5),
      gloss(0.06),
    ];
  },
  pearl: (s, t) => [0.8 + 0.15 * t + 0.1 * (fbm(s, t, 3, 2, 341) - 0.5), gloss(0.85)],
  rope: (s, t) => {
    const w = Math.abs(((((s + t * 5) % 1) + 1) % 1) * 2 - 1);
    return [0.36 + 0.42 * c01(w * 1.4) + 0.12 * (noise(s * 16, t * 32, 32, 351) - 0.5), matte];
  },
  gem: (s, t) => [0.62 + 0.3 * t + 0.16 * (fbm(s, t, 4, 2, 361) - 0.5), glow(0.36)],
  /** Worn enamel of one facet: darker towards both ends (t), light bare edges (s), long scratches. */
  enamel: (s, t) => {
    const end = Math.abs(t - 0.5) * 2;
    const edge = Math.min(s, 1 - s);
    const worn = c01((fbm(s, t, 9, 4, 381) - 0.44) * 5) * c01(1 - edge / 0.1);
    const chip =
      c01(1 - Math.abs(t - 0.62 - 0.1 * (fbm(s, 0.3, 6, 3, 382) - 0.5)) * 36) *
      c01((fbm(s, t, 7, 2, 383) - 0.42) * 6);
    const line =
      c01(1 - Math.abs((((s * 0.7 + t * 1.3) * 4 + 0.7 * fbm(s, t, 2, 2, 384)) % 1) - 0.5) * 26) *
      c01((fbm(s, t, 5, 2, 385) - 0.52) * 8);
    return [
      0.6 -
        0.3 * end ** 2.2 +
        0.24 * (fbm(s, t, 6, 4, 386) - 0.5) +
        0.42 * worn +
        0.2 * chip +
        0.16 * line,
      gloss(0.42 + 0.35 * worn),
    ];
  },
  /** Inside of a wing case: ribs across, a dull sheen. */
  shellback: (s, t) => {
    const w = (t + 0.3 * (s - 0.5) ** 2 + 0.03 * (fbm(s, t, 4, 2, 392) - 0.5)) * 8;
    const rib = Math.abs((((w % 1) + 1) % 1) - 0.5) * 2;
    const seam = Math.abs(s - 0.5);
    return [
      0.42 +
        0.34 * c01(rib * 1.7 - 0.5) +
        0.3 * (fbm(s, t, 10, 4, 391) - 0.5) -
        0.3 * c01(1 - seam / 0.022) +
        0.24 * c01(1 - Math.abs(seam - 0.045) / 0.02),
      gloss(0.4),
    ];
  },
};

/** Shelf packer: tallest first. */
function pack(cells) {
  const order = Object.entries(cells).sort(([, a], [, b]) => b.h - a.h || b.w - a.w);
  let [x, y, row] = [0, 0, 0];
  const shelves = [];
  for (const [, c] of order) {
    const shelf = shelves.find((s) => s.x + c.w <= SIZE && c.h <= s.h);
    if (shelf) {
      [c.x, c.y] = [shelf.x, shelf.y];
      shelf.x += c.w;
      continue;
    }
    y += row;
    row = c.h;
    if (y + row > SIZE) throw new Error(`atlas is full at ${y}`);
    shelves.push({ x: c.w, y, h: row });
    [c.x, c.y] = [x, y];
  }
  return y + row;
}

/**
 * `cells`: neutral `{ w, h }`; `strip` = a round part, every row stretched from its left to its right edge: `{ art, a: [low, high], clip?: [[a, l, r]] }`;
 * `flat` = a picture as it is: `{ art, a, b: [left, right], holes?: (a, b) => cut away }`. Units: share of the axis, raw px beside it.
 */
export async function createAtlas(given) {
  const cells = Object.fromEntries(Object.entries(given).map(([id, c]) => [id, { ...c }]));
  const used = pack(cells);
  for (const c of Object.values(cells)) {
    if (!c.art) continue;
    const look = await lookAlong(ARTS[c.art]);
    c.look = look;
    c.L = look.L;
    if (c.flat) continue;
    // Edges of the strip, row by row, inside the drawn black line.
    const inset = c.inset ?? 3;
    const N = 240;
    const limit = (a) => {
      if (!c.clip) return [-ARTS[c.art].half, ARTS[c.art].half];
      const i = Math.max(
        c.clip.findIndex((r) => r[0] >= a),
        1,
      );
      const [p, q] = [c.clip[i - 1], c.clip[i]];
      const f = c01((a - p[0]) / (q[0] - p[0] || 1));
      return [p[1] + (q[1] - p[1]) * f, p[2] + (q[2] - p[2]) * f];
    };
    c.rows = Array.from({ length: N }, (_, i) => {
      const a = c.a[0] + ((c.a[1] - c.a[0]) * i) / (N - 1);
      const [lo, hi] = limit(a);
      let [l, r] = [lo, hi];
      while (l < r && isKey(look(a, l))) l += 0.5;
      while (r > l && isKey(look(a, r))) r -= 0.5;
      const cut = Math.min(inset, (r - l) / 2 - 0.5);
      return [l > lo ? l + cut : l, r < hi ? r - cut : r];
    });
    if (c.soft) {
      // Rough outlines (bark): the picture is stretched between calm lines a little inside, else the grain zigzags.
      const n = c.soft;
      const near = (i, f) => f(c.rows.slice(Math.max(i - n, 0), i + n + 1));
      const tight = c.rows.map((_, i) =>
        near(i, (q) => [Math.max(...q.map((r) => r[0])), Math.min(...q.map((r) => r[1]))]),
      );
      c.calm = tight.map((_, i) => {
        const q = tight.slice(Math.max(i - n, 0), i + n + 1);
        return [0, 1].map((k) => q.reduce((m, r) => m + r[k], 0) / q.length);
      });
    }
  }
  const edge = (c, a, rows = c.rows) => {
    const x = c01((a - c.a[0]) / (c.a[1] - c.a[0])) * (rows.length - 1);
    const i = Math.floor(x);
    const [p, q] = [rows[i], rows[Math.min(i + 1, rows.length - 1)]];
    return p.map((v, k) => v + (q[k] - v) * (x - i));
  };
  const cellOf = (id) => {
    if (!cells[id]) throw new Error(`no cell ${id}`);
    return cells[id];
  };
  const api = {
    cells,
    used,
    /** Atlas uv of (s, t), t = 0 at the bottom. */
    at(id, s, t) {
      const c = cellOf(id);
      return [
        (c.x + PAD + c01(s) * (c.w - 2 * PAD)) / SIZE,
        (c.y + PAD + (1 - c01(t)) * (c.h - 2 * PAD)) / SIZE,
      ];
    },
    /** The same by painting coordinates. */
    along(id, a, s) {
      const c = cellOf(id);
      return api.at(id, s, (a - c.a[0]) / (c.a[1] - c.a[0]));
    },
    plane(id, a, b) {
      const c = cellOf(id);
      return api.at(id, (b - c.b[0]) / (c.b[1] - c.b[0]), (a - c.a[0]) / (c.a[1] - c.a[0]));
    },
    /** Left and right edge (px beside the axis) of a strip at `a`, a little smoothed. */
    edges(id, a) {
      const c = cellOf(id);
      const d = 0.004;
      const list = [-d, 0, d].map((o) => edge(c, a + o));
      return [0, 1].map((k) => (list[0][k] + list[1][k] + list[2][k]) / 3 + (k ? 1 : -1) * 2);
    },
    /** The WebP file. */
    async webp() {
      const rgba = Buffer.alloc(SIZE * SIZE * 4, 0);
      const put = (c, x, y, rgb, a) => {
        const o = ((c.y + y) * SIZE + c.x + x) * 4;
        for (let k = 0; k < 3; k += 1) rgba[o + k] = Math.round(255 * c01(rgb[k]));
        rgba[o + 3] = Math.round(255 * c01(a));
      };
      for (const [id, c] of Object.entries(cells)) {
        const { w, h } = c;
        const st = (x, y) => [
          c01((x + 0.5 - PAD) / (w - 2 * PAD)),
          c01(1 - (y + 0.5 - PAD) / (h - 2 * PAD)),
        ];
        const { lift = 1, tone = [1, 1, 1], fix } = c;
        const finish = (rgb, a, b) => {
          const q = fix ? fix(rgb, a, b, c.look) : rgb;
          return [q.map((v, k) => v * lift * tone[k]), surfaceOf(q, c)];
        };
        if (c.flat) {
          const seen = new Array(w * h);
          const inside = new Uint8Array(w * h);
          const [px, py] = [(c.b[1] - c.b[0]) / w, ((c.a[1] - c.a[0]) * c.L) / h];
          for (let y = 0; y < h; y += 1)
            for (let x = 0; x < w; x += 1) {
              const [s, t] = st(x, y);
              const [a, b] = [c.a[0] + (c.a[1] - c.a[0]) * t, c.b[0] + (c.b[1] - c.b[0]) * s];
              seen[y * w + x] = [c.look(a, b), a, b];
              inside[y * w + x] = c.holes?.(a, b) ? 0 : isKey(seen[y * w + x][0]) ? 2 : 1;
            }
          // Only what is connected with the frame is ground; white inside stays. Then a rim as wide as the black line goes away.
          const queue = [];
          for (let i = 0; i < w * h; i += 1)
            if (
              inside[i] === 0 ||
              (inside[i] === 2 && (i % w === 0 || i % w === w - 1 || i < w || i >= w * (h - 1)))
            )
              queue.push(i);
          for (const i of queue) inside[i] = 0;
          for (let n = 0; n < queue.length; n += 1) {
            const i = queue[n];
            for (const [j, ok] of [
              [i - 1, i % w > 0],
              [i + 1, i % w < w - 1],
              [i - w, i >= w],
              [i + w, i < w * (h - 1)],
            ]) {
              if (!ok || inside[j] !== 2) continue;
              inside[j] = 0;
              queue.push(j);
            }
          }
          const rim = c.inset ?? 3;
          const [rx, ry] = [Math.ceil(rim / px), Math.ceil(rim / py)];
          const good = inside.map((v, i) => {
            if (!v) return 0;
            const [x, y] = [i % w, Math.floor(i / w)];
            for (let q = -ry; q <= ry; q += 1)
              for (let p = -rx; p <= rx; p += 1) {
                if (
                  Math.hypot(p * px, q * py) > rim ||
                  x + p < 0 ||
                  x + p >= w ||
                  y + q < 0 ||
                  y + q >= h
                )
                  continue;
                if (!inside[(y + q) * w + x + p]) return 0;
              }
            return 1;
          });
          const from = new Int32Array(w * h).fill(-1);
          let front = [];
          good.forEach((v, i) => {
            if (!v) return;
            from[i] = i;
            front.push(i);
          });
          while (front.length > 0) {
            const next = [];
            for (const i of front)
              for (const [j, ok] of [
                [i - 1, i % w > 0],
                [i + 1, i % w < w - 1],
                [i - w, i >= w],
                [i + w, i < w * (h - 1)],
              ]) {
                if (!ok || from[j] >= 0) continue;
                from[j] = from[i];
                next.push(j);
              }
            front = next;
          }
          for (let i = 0; i < w * h; i += 1) {
            const [rgb, a, b] = seen[from[i]];
            put(c, i % w, Math.floor(i / w), ...finish(rgb, a, b));
          }
          continue;
        }
        if (c.art) {
          for (let y = 0; y < h; y += 1)
            for (let x = 0; x < w; x += 1) {
              const [s, t] = st(x, y);
              const a = c.a[0] + (c.a[1] - c.a[0]) * t;
              const [l, r] = edge(c, a, c.calm);
              let b = l + (r - l) * s;
              let rgb = c.look(a, b);
              // Ground of the sheet between spikes and beside the pearl: the next painted pixel towards the middle.
              for (
                let n = 0;
                n < 40 && Math.min(rgb[0], rgb[2]) - rgb[1] > 0.2 && rgb[0] > 0.35;
                n += 1
              )
                rgb = c.look(a, (b += (l + r) / 2 > b ? 1 : -1));
              put(c, x, y, ...finish(rgb, a, b));
            }
          continue;
        }
        const paint = PAINTERS[id];
        if (!paint) throw new Error(`no painter ${id}`);
        const values = [];
        for (let y = 0; y < h; y += 1)
          for (let x = 0; x < w; x += 1) values.push(paint((x + 0.5) / w, 1 - (y + 0.5) / h));
        if (values[0].rgb) {
          values.forEach(({ rgb, a }, i) => put(c, i % w, Math.floor(i / w), rgb, a));
          continue;
        }
        const mean = values.reduce((sum, [l]) => sum + toLinear(c01(l)), 0) / values.length;
        values.forEach(([l, a], i) => {
          const v = toSrgb(c01((toLinear(c01(l)) * MEAN) / mean));
          put(c, i % w, Math.floor(i / w), [v, v, v], a);
        });
      }
      return toWebp(rgba, SIZE, { Q: 84, alpha_q: 75, effort: 6 });
    },
  };
  return api;
}
