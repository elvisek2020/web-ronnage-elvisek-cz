// The atlas of a class: neutral (grey) painted materials, coloured per vertex by the palette of a family.
//
// RGB = brightness only, every cell scaled to the same mean (MEAN, linear), so a palette colour looks like itself on
// every material. ALPHA = surface: 0.6 matte, up to 1.0 polished metal, down to 0.2 glowing (the client's armour material).
// Cells with `art` or `shield` carry a painting of the project in its own colours.
import { join } from 'node:path';
import { folders, reads, THREE, vips } from './env.js';

export const SIZE = 2048;
export const MEAN = 0.55;
export const matte = 0.6;
export const gloss = (x) => matte + 0.4 * x;
export const glow = (x) => matte - 0.4 * x;
const c01 = (x) => Math.min(Math.max(x, 0), 1);
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

// ---- noise (tiles at the period) ---------------------------------------------------------------
const hash = (x, y, s) => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const mod = (a, n) => ((a % n) + n) % n;
export function noise(x, y, period, seed = 1) {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const at = (a, b) => hash(mod(a, period), mod(b, period), seed);
  return (
    (at(i, j) * (1 - sx) + at(i + 1, j) * sx) * (1 - sy) +
    (at(i, j + 1) * (1 - sx) + at(i + 1, j + 1) * sx) * sy
  );
}
/** Fractal noise 0..1 over s, t in 0..1 (tiles); `f` = features across the cell. */
export function fbm(s, t, f, octaves = 4, seed = 1) {
  let sum = 0;
  let amp = 0.5;
  let total = 0;
  for (let o = 0; o < octaves; o += 1) {
    sum += amp * noise(s * f, t * f, f, seed + o * 17);
    total += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / total;
}
/** Nearest and second nearest cell point (tiles): { d1, d2, id }. */
export function voronoi(s, t, f, seed = 1) {
  const x = s * f;
  const y = t * f;
  let d1 = 9;
  let d2 = 9;
  let id = 0;
  for (let j = Math.floor(y) - 1; j <= Math.floor(y) + 1; j += 1) {
    for (let i = Math.floor(x) - 1; i <= Math.floor(x) + 1; i += 1) {
      const px = i + 0.15 + 0.7 * hash(mod(i, f), mod(j, f), seed);
      const py = j + 0.15 + 0.7 * hash(mod(i, f), mod(j, f), seed + 5);
      const d = Math.hypot(px - x, py - y);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        id = hash(mod(i, f), mod(j, f), seed + 9);
      } else if (d < d2) d2 = d;
    }
  }
  return { d1, d2, id };
}
/** Fine bright scratches along random directions, 0..1. */
function scratches(count, seed, long = 0.22) {
  const list = Array.from({ length: count }, (_, i) => {
    const a = hash(i, 1, seed) * Math.PI;
    return {
      x: hash(i, 2, seed),
      y: hash(i, 3, seed),
      dx: Math.cos(a),
      dy: Math.sin(a),
      l: long * (0.3 + hash(i, 4, seed)),
      w: 0.0011 + 0.0012 * hash(i, 5, seed),
      k: hash(i, 6, seed),
    };
  });
  return (s, t) => {
    let v = 0;
    for (const c of list) {
      const x = s - c.x;
      const y = t - c.y;
      const along = x * c.dx + y * c.dy;
      if (Math.abs(along) > c.l) continue;
      const off = Math.abs(-x * c.dy + y * c.dx);
      if (off < c.w * 2.2)
        v = Math.max(v, (1 - off / (c.w * 2.2)) * (1 - Math.abs(along) / c.l) * (0.4 + 0.6 * c.k));
    }
    return v;
  };
}

// ---- shared material cells: (s, t) 0..1 -> [brightness (as seen, 0..1), alpha] -------------------
const scratchA = scratches(70, 3);
const scratchB = scratches(26, 8, 0.12);
export const CELLS = {
  /** Worn plate: cloudy hand-painted tones, light scratches, dull spots. */
  steel: (s, t) => {
    const cloud = fbm(s, t, 4, 4, 11);
    const fine = fbm(s, t, 40, 2, 12);
    const spot = fbm(s, t, 9, 3, 13);
    const cut = scratchA(s, t);
    const dull = c01((spot - 0.56) * 4);
    return [
      0.66 + 0.3 * (cloud - 0.5) + 0.06 * (fine - 0.5) + 0.14 * cut - 0.06 * dull,
      gloss(0.72 + 0.25 * cut - 0.35 * dull + 0.2 * (cloud - 0.5)),
    ];
  },
  /** Plate with the marks of the hammer. */
  hammered: (s, t) => {
    const { d1, d2, id } = voronoi(s, t, 13, 21);
    const cloud = fbm(s, t, 3, 3, 22);
    return [
      0.62 +
        0.13 * (id - 0.5) +
        0.12 * c01(d1 * 1.2) -
        0.12 * c01(1 - (d2 - d1) * 5) +
        0.25 * (cloud - 0.5),
      gloss(0.6 + 0.3 * (id - 0.5)),
    ];
  },
  /** Polished border, rivets, buckles. */
  trim: (s, t) => [0.72 + 0.16 * (fbm(s, t, 10, 3, 31) - 0.5) + 0.2 * scratchB(s, t), gloss(0.9)],
  /** Ring mail: overlapping rows (tiles). About 26 rings across: use `scale` 0.24-0.3 or `repeat`. */
  mail: (s, t) => {
    const n = 22;
    const y = t * n;
    let best = 0.16;
    let z = 0;
    for (let k = -1; k <= 1; k += 1) {
      const row = Math.floor(y) + k;
      const x = s * n * 0.75 + (mod(row, 2) === 0 ? 0 : 0.5);
      const fx = x - Math.floor(x) - 0.5;
      const fy = y - row - 0.5;
      const d = Math.hypot(fx * 1.0, fy * 0.86);
      const ring = 1 - Math.abs(d - 0.44) / 0.17;
      if (ring <= 0) continue;
      const order = ring * 0.4 - fy;
      if (order > z || best === 0.16) {
        z = order;
        best = 0.34 + 0.55 * Math.sqrt(ring) * (0.75 - 0.5 * fy);
      }
    }
    const tone = fbm(s, t, 5, 3, 41);
    return [best + 0.16 * (tone - 0.5), best > 0.3 ? gloss(0.55) : matte];
  },
  /** Overlapping scales, points down. */
  scales: (s, t) => {
    const n = 9;
    const y = t * n * 1.25;
    let out = [0.3, matte];
    for (let k = 1; k >= -1; k -= 1) {
      const row = Math.floor(y) + k;
      const x = s * n + (mod(row, 2) === 0 ? 0 : 0.5);
      const col = Math.floor(x);
      const fx = (x - col - 0.5) * 2;
      const fy = y - row;
      const low = -0.42 + 0.55 * fx * fx;
      if (fy < low || fy > 1) continue;
      const rimmed = c01((fy - low) * 7);
      const id = hash(mod(col, n), mod(row, Math.round(n * 1.25)), 51);
      out = [
        0.42 + 0.34 * rimmed + 0.12 * (id - 0.5) - 0.28 * c01(fy) + 0.08 * (1 - Math.abs(fx)),
        gloss(0.7 * rimmed),
      ];
    }
    return out;
  },
  leather: (s, t) => {
    const v = voronoi(s, t, 46, 61);
    const cloud = fbm(s, t, 4, 4, 62);
    const wear = c01((fbm(s, t, 7, 4, 63) - 0.56) * 5);
    return [
      0.55 +
        0.3 * (cloud - 0.5) +
        0.07 * c01((v.d2 - v.d1) * 4) +
        0.16 * wear +
        0.12 * scratchB(t, s),
      gloss(0.1 + 0.12 * wear),
    ];
  },
  /** Woven cloth with soft painted folds along t. */
  cloth: (s, t) => {
    const n = 150;
    const weave = 0.035 * (Math.sin(s * n * 2 * Math.PI) * Math.sin(t * n * 2 * Math.PI));
    const fold = fbm(s, t * 0.5, 8, 3, 71);
    return [0.62 + weave + 0.24 * (fold - 0.5) + 0.12 * (fbm(s, t, 30, 2, 72) - 0.5), matte];
  },
  /** Quilted gambeson: diamonds with stitches. */
  quilt: (s, t) => {
    const n = 7;
    const a = mod((s + t) * n, 1);
    const b = mod((s - t) * n, 1);
    const seam = Math.min(a, 1 - a, b, 1 - b);
    const puff = c01(seam * 5);
    return [0.36 + 0.34 * Math.sqrt(puff) + 0.14 * (fbm(s, t, 24, 3, 81) - 0.5), matte];
  },
  /** Hair from the root (t = 0) to the tip. */
  fur: (s, t) => {
    const sway = 0.02 * Math.sin(t * 7 + 9 * noise(s * 8, t, 8, 93));
    const strand = noise(mod(s + sway, 1) * 64, t * 3, 64, 91);
    const wide = noise(mod(s + sway, 1) * 18, t * 2, 18, 92);
    return [0.5 + 0.16 * t + 0.3 * (strand - 0.5) + 0.34 * (wide - 0.5), matte];
  },
  /** Slabs of slate with light chipped edges and thin cracks. */
  stone: (s, t) => {
    const v = voronoi(s, t, 5, 101);
    const gap = v.d2 - v.d1;
    const grain = fbm(s, t, 24, 3, 102);
    const vein = Math.abs(fbm(s, t, 6, 4, 103) - 0.5);
    return [
      0.54 +
        0.2 * (v.id - 0.5) +
        0.2 * (grain - 0.5) -
        0.3 * c01(1 - gap * 14) +
        0.16 * c01(1 - Math.abs(gap - 0.12) * 12) +
        0.2 * c01(1 - vein * 40),
      gloss(0.22),
    ];
  },
};

// ---- vendor textures ---------------------------------------------------------------------------
const hsv = (r, g, b) => {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d > 0) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, max > 0 ? d / max : 0, max];
};
/** What a texel of the two outfit textures shows, by its hue: green or cream = cloth, brown = leather, grey = metal. */
const VENDOR_TEXTURES = {
  ranger: {
    file: 'outfits/T_Ranger_BaseColor.png',
    zone: (r, g, b) => {
      const [h, s, v] = hsv(r, g, b);
      if (s < 0.3 && v > 0.3) return 'metal';
      return h > 60 && h < 175 ? 'cloth' : 'leather';
    },
    alpha: { metal: gloss(0.75), leather: gloss(0.1), cloth: matte },
  },
  peasant: {
    file: 'outfits/T_Peasant_BaseColor.png',
    zone: (r, g, b) => {
      const [h, s, v] = hsv(r, g, b);
      if (s < 0.2 && v > 0.55) return 'metal';
      if (s < 0.45 && v > 0.42) return 'cloth';
      if (s > 0.6 && v > 0.33) return 'leather';
      return h > 35 && h < 60 ? 'cloth2' : 'cloth2';
    },
    alpha: { metal: gloss(0.75), leather: gloss(0.1), cloth: matte, cloth2: matte },
  },
};
const decoded = new Map();
async function vendorTexture(name) {
  reads('parts', VENDOR_TEXTURES[name].file);
  if (!decoded.has(name)) {
    const v = await vips();
    let image = v.Image.newFromFile(join(folders.parts, VENDOR_TEXTURES[name].file)).thumbnailImage(
      1024,
    );
    if (image.bands > 3) image = image.extractBand(0, { n: 3 });
    const data = image.writeToMemory();
    const { zone, alpha } = VENDOR_TEXTURES[name];
    const zones = new Array(1024 * 1024);
    const light = new Float32Array(1024 * 1024);
    const sum = {};
    for (let i = 0; i < zones.length; i += 1) {
      const rgb = [data[i * 3] / 255, data[i * 3 + 1] / 255, data[i * 3 + 2] / 255];
      zones[i] = zone(...rgb);
      const [r, g, b] = rgb.map(toLinear);
      light[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const s = (sum[zones[i]] ??= { n: 0, l: 0 });
      s.n += 1;
      s.l += light[i];
    }
    decoded.set(name, { zones, light, sum, alpha });
  }
  return decoded.get(name);
}

// ---- the project's own paintings (raw sheets of the item icons) ---------------------------------
const sheets = new Map();
/** A raw sheet: `at(x, y)` = sRGB 0..1 at sheet coordinates scaled so that the sheet is 1500 wide (bilinear). */
export async function painting(name) {
  reads('paintings', name);
  if (!sheets.has(name)) {
    const v = await vips();
    let image = v.Image.newFromFile(join(folders.paintings, `${name}.png`));
    if (image.bands > 3) image = image.flatten({ background: [255, 255, 255] });
    const d = image.writeToMemory();
    const [w, h] = [image.width, image.height];
    const k = w / 1500;
    const px = (x, y, c) =>
      d[(Math.min(Math.max(y, 0), h - 1) * w + Math.min(Math.max(x, 0), w - 1)) * 3 + c] / 255;
    const at = (x, y) => {
      const X = x * k - 0.5,
        Y = y * k - 0.5,
        i = Math.floor(X),
        j = Math.floor(Y),
        f = X - i,
        g = Y - j;
      return [0, 1, 2].map(
        (c) =>
          (px(i, j, c) * (1 - f) + px(i + 1, j, c) * f) * (1 - g) +
          (px(i, j + 1, c) * (1 - f) + px(i + 1, j + 1, c) * f) * g,
      );
    };
    sheets.set(name, { at, k });
  }
  return sheets.get(name);
}
const isKey = ([r, g, b]) => (r > 0.8 && g > 0.86 && b > 0.86) || Math.min(r, b) - g > 0.42;
/**
 * Outline of an object that stands free on its sheet: for `count` heights between top and bottom the left and right edge, `inset` units inside
 * the drawn black line. `{ top, bottom, rows: [[left, right], ...] }` (row 0 = top), sheet units.
 */
async function silhouette({ sheet, box: [x0, y0, x1, y1], inset = 2.5 }, count = 200) {
  const { at } = await painting(sheet);
  const edge = (y) => {
    let l = x0;
    let r = x1;
    while (l < r && isKey(at(l, y))) l += 0.5;
    while (r > l && isKey(at(r, y))) r -= 0.5;
    return [l, r];
  };
  let top = y0;
  let bottom = y1;
  while (edge(top)[1] - edge(top)[0] < 4) top += 0.5;
  while (edge(bottom)[1] - edge(bottom)[0] < 4) bottom -= 0.5;
  top += inset;
  bottom -= inset;
  const rows = Array.from({ length: count }, (_, i) => {
    const [l, r] = edge(top + ((bottom - top) * i) / (count - 1));
    const cut = Math.min(inset, (r - l) / 2 - 0.5);
    return [l + cut, r - cut];
  });
  return { top, bottom, rows };
}
/** The same by columns, for shields with horns beside the peak: `{ left, right, columns: [[top, bottom], ...] }`. */
async function silhouetteColumns({ sheet, box: [x0, y0, x1, y1], inset = 2.5 }, count = 200) {
  const { at } = await painting(sheet);
  const edge = (x) => {
    let l = y0;
    let r = y1;
    while (l < r && isKey(at(x, l))) l += 0.5;
    while (r > l && isKey(at(x, r))) r -= 0.5;
    return [l, r];
  };
  let left = x0;
  let right = x1;
  while (edge(left)[1] - edge(left)[0] < 20) left += 0.5;
  while (edge(right)[1] - edge(right)[0] < 20) right -= 0.5;
  left += inset;
  right -= inset;
  return {
    left,
    right,
    columns: Array.from({ length: count }, (_, i) =>
      edge(left + ((right - left) * i) / (count - 1)),
    ).map(([a, b]) => [a + inset, b - inset]),
  };
}
/** Surface of a painted pixel: glowing orange, gold, grey metal or matte. */
const surfaceOf = ([r, g, b], { metal = 0.5, gold = 0.65, fire = false, cloth = false }) => {
  const [h, s, v] = hsv(r, g, b);
  if (fire && h < 62 && s > 0.62 && v > 0.62)
    return glow(c01((v - 0.55) * 1.7) * c01((s - 0.5) * 3));
  if (cloth) return matte;
  if (h > 28 && h < 56 && s > 0.45 && v > 0.5) return gloss(gold);
  if (s < 0.28) return gloss(metal * c01(v * 1.7));
  return s > 0.35 && h < 40 ? gloss(0.08) : gloss(metal * 0.55);
};
/** (s, t) of a cell -> sheet position. `rows` = [[y, left, middle, right], ...] from the top; `turn` = half angle of the plate that carries it. */
/** `under` = share of the plate at its top that a collar covers: the picture starts below it. */
function warpOf({ rows, turn, columns, left, right, under = 0 }) {
  if (columns) {
    return (s, t) => {
      const i = s * (columns.length - 1);
      const [a, b] = [
        columns[Math.floor(i)],
        columns[Math.min(Math.floor(i) + 1, columns.length - 1)],
      ];
      const [top, bottom] = [0, 1].map((k) => a[k] + (b[k] - a[k]) * (i % 1));
      return [left + (right - left) * s, top + (1 - t) * (bottom - top)];
    };
  }
  const at = (y) => {
    const i =
      Math.max(
        rows.findIndex((r) => r[0] >= y),
        1,
      ) - 1;
    const [a, b] = [rows[i], rows[Math.min(i + 1, rows.length - 1)]];
    const f = b[0] === a[0] ? 0 : c01((y - a[0]) / (b[0] - a[0]));
    return a.map((q, k) => q + (b[k] - q) * f);
  };
  const [top, bottom] = [rows[0][0], rows[rows.length - 1][0]];
  return (s, t) => {
    const y = top + c01((1 - t - under) / (1 - under)) * (bottom - top);
    const [, l, m, r] = at(y);
    const x = turn
      ? Math.sin(((2 * s - 1) * turn * Math.PI) / 180) / Math.sin((turn * Math.PI) / 180)
      : 2 * s - 1;
    return [x < 0 ? m + (m - l) * x : m + (r - m) * x, y];
  };
}

// ---- the atlas ---------------------------------------------------------------------------------

/**
 * `cells`: `{ name: { x, y, w, h, vendor?: 'ranger', raw?: true } }` in pixels (`raw` = brightness as painted, not scaled to
 * the mean: nearly black rock with glowing cracks); painters come from CELLS and `painters`.
 * Returns `at(cell, s, t)` (atlas uv; t = 0 is the root / bottom), `pixels()` and vendor helpers.
 */
export async function createAtlas(name, given, painters = {}) {
  const cells = { ...given };
  const all = { ...CELLS, ...painters };
  const PAD = 3;
  const cellOf = (id) => {
    const cell = cells[id];
    if (!cell) throw new Error(`atlas ${name} has no cell ${id}`);
    return cell;
  };
  for (const [id, cell] of Object.entries(cells)) {
    if (!cell.shield) continue;
    // A shield fills its cell row by row; the mesh uses the same outline (shields.js).
    if (cell.shield.byColumns) {
      cells[id] = { ...cell, art: { ...cell.shield, ...(await silhouetteColumns(cell.shield)) } };
      continue;
    }
    const { top, bottom, rows } = await silhouette(cell.shield);
    cells[id] = {
      ...cell,
      art: {
        ...cell.shield,
        rows: rows.map(([l, r], i) => [
          top + ((bottom - top) * i) / (rows.length - 1),
          l,
          (l + r) / 2,
          r,
        ]),
      },
    };
  }
  const vendor = {};
  for (const cell of Object.values(cells))
    if (cell.vendor) vendor[cell.vendor] = await vendorTexture(cell.vendor);
  return {
    name,
    cells,
    at(id, s, t) {
      const c = cellOf(id);
      return [
        (c.x + PAD + Math.min(Math.max(s, 0), 1) * (c.w - 2 * PAD)) / SIZE,
        (c.y + PAD + (1 - Math.min(Math.max(t, 0), 1)) * (c.h - 2 * PAD)) / SIZE,
      ];
    },
    /** Options of `loadPart` for a part of the outfit pack: its uvs into the atlas, its zones from the texture. */
    vendorPart(id) {
      const [cellName, c] = Object.entries(cells).find(([, cell]) => cell.vendor === id) ?? [];
      if (!cellName) throw new Error(`atlas ${name} has no vendor texture ${id}`);
      const { zones } = vendor[id];
      const wrap = (x) => x - Math.floor(x);
      const zone = (u, v) =>
        zones[
          Math.min(Math.floor(wrap(v) * 1024), 1023) * 1024 +
            Math.min(Math.floor(wrap(u) * 1024), 1023)
        ];
      return {
        uv: (u, v) => [(c.x + wrap(u) * c.w) / SIZE, (c.y + wrap(v) * c.h) / SIZE],
        zoneAt: (u, v, corners) => {
          const votes = {};
          for (const [x, y] of [
            [u, v],
            [u, v],
            ...corners.map(([a, b]) => [(a + u) / 2, (b + v) / 2]),
          ]) {
            const z = zone(x, y);
            votes[z] = (votes[z] ?? 0) + 1;
          }
          return Object.entries(votes).sort((a, b) => b[1] - a[1])[0][0];
        },
      };
    },
    /** The whole picture, `SIZE` x `SIZE` RGBA. */
    async pixels() {
      const rgba = Buffer.alloc(SIZE * SIZE * 4, 0);
      for (const [id, c] of Object.entries(cells)) {
        // A window into another cell: that one paints it.
        if (c.within) continue;
        if (c.vendor) {
          const { zones, light, sum, alpha } = vendor[c.vendor];
          for (let y = 0; y < c.h; y += 1) {
            for (let x = 0; x < c.w; x += 1) {
              const step = 1024 / c.w;
              const i = Math.floor((y / c.h) * 1024) * 1024 + Math.floor((x / c.w) * 1024);
              const z = zones[i];
              const mean = sum[z].l / sum[z].n;
              let lit = 0;
              if (c.nearest) lit = light[i];
              else
                for (let q = 0; q < step; q += 1)
                  for (let p = 0; p < step; p += 1) lit += light[i + q * 1024 + p] / step ** 2;
              const l = Math.round(255 * toSrgb(c01(MEAN * (lit / mean) ** 0.72)));
              const o = ((c.y + y) * SIZE + c.x + x) * 4;
              rgba[o] = rgba[o + 1] = rgba[o + 2] = l;
              rgba[o + 3] = Math.round(255 * (alpha[z] ?? matte));
            }
          }
          continue;
        }
        if (c.art) {
          const { at: look } = await painting(c.art.sheet);
          const warp = warpOf(c.art);
          const { lift = 1, tone = [1, 1, 1] } = c.art;
          for (let y = 0; y < c.h; y += 1) {
            for (let x = 0; x < c.w; x += 1) {
              // PAD: the frame of a cell repeats its edge.
              const s = c01((x + 0.5 - PAD) / (c.w - 2 * PAD));
              const t = c01(1 - (y + 0.5 - PAD) / (c.h - 2 * PAD));
              const rgb = look(...warp(s, t));
              const o = ((c.y + y) * SIZE + c.x + x) * 4;
              for (let k = 0; k < 3; k += 1)
                rgba[o + k] = Math.round(255 * c01(rgb[k] * lift * tone[k]));
              rgba[o + 3] = Math.round(255 * c01(surfaceOf(rgb, c.art)));
            }
          }
          continue;
        }
        const paint = all[id];
        if (!paint) throw new Error(`no painter for cell ${id}`);
        const values = new Float32Array(c.w * c.h);
        const surface = new Float32Array(c.w * c.h);
        const tint = new Array(c.w * c.h);
        let sum = 0;
        for (let y = 0; y < c.h; y += 1) {
          for (let x = 0; x < c.w; x += 1) {
            const [l, a, rgb] = paint((x + 0.5) / c.w, 1 - (y + 0.5) / c.h, c);
            const i = y * c.w + x;
            values[i] = toLinear(c01(l));
            surface[i] = a ?? matte;
            // A painter may give its own colour (sRGB): raw cells whose ground and lines differ in hue.
            tint[i] = rgb;
            sum += values[i];
          }
        }
        const scale = c.raw ? 1 : MEAN / (sum / values.length);
        for (let y = 0; y < c.h; y += 1) {
          for (let x = 0; x < c.w; x += 1) {
            const i = y * c.w + x;
            const o = ((c.y + y) * SIZE + c.x + x) * 4;
            rgba[o] = rgba[o + 1] = rgba[o + 2] = Math.round(255 * toSrgb(c01(values[i] * scale)));
            if (tint[i])
              for (let k = 0; k < 3; k += 1) rgba[o + k] = Math.round(255 * c01(tint[i][k]));
            rgba[o + 3] = Math.round(255 * c01(surface[i]));
          }
        }
      }
      return rgba;
    },
  };
}

/** `#rrggbb` -> linear [r, g, b]. */
export const linearOf = (hex) => new THREE.Color(hex).toArray();
