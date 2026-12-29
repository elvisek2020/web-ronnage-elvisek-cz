// Colour cells of the mage's atlas: own embroidery patterns. `(s, t) => [r, g, b, alpha]`, sRGB 0..1 as seen, t = 0 is the hem.
import { fbm, gloss, glow, matte } from '../../lib/paint.js';

const c01 = (x) => Math.min(Math.max(x, 0), 1);
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * c01(t));
const times = (a, k) => a.map((x) => c01(x * k));
const seg = (x, y, [ax, ay, bx, by]) => {
  const [dx, dy] = [bx - ax, by - ay];
  const t = c01(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1));
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
};
const path = (points) => points.slice(1).map((p, i) => [...points[i], ...p]);
const near = (x, y, list) => list.reduce((d, s) => Math.min(d, seg(x, y, s)), 9);
const inside = (x, y, poly) => {
  let odd = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [a, b] = [poly[i], poly[j]];
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0])
      odd = !odd;
  }
  return odd;
};
/** Smooth closed or open curve through points. */
function spline(points, closed = false, step = 6) {
  const n = points.length;
  const at = (i) => points[closed ? ((i % n) + n) % n : Math.min(Math.max(i, 0), n - 1)];
  const out = [];
  for (let i = 0; i < (closed ? n : n - 1); i += 1) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let k = 0; k < step; k += 1) {
      const t = k / step;
      out.push(
        [0, 1].map(
          (q) =>
            0.5 *
            (2 * b[q] +
              (c[q] - a[q]) * t +
              (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t +
              (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t ** 3),
        ),
      );
    }
  }
  if (!closed) out.push(points[n - 1]);
  return out;
}

/** Painted ground: the same soft folds as the neutral cloth, so a hem band continues the skirt above it. */
const ground =
  (colour, seed = 71, amount = 1) =>
  (s, t) =>
    times(
      colour,
      1 +
        amount *
          (0.42 * (fbm(s, t * 0.5, 8, 3, seed) - 0.5) +
            0.16 * (fbm(s, t, 30, 2, seed + 1) - 0.5) +
            0.04 * Math.sin(s * 640) * Math.sin(t * 320)),
    );

// ---- own signs of the rune mage: built of rhombs, bars, dots and nested angles, box -0.5..0.5 x -0.5..0.5 ------------------------
const D = (w, h, y = 0) =>
  path([
    [0, y + h],
    [w, y],
    [0, y - h],
    [-w, y],
    [0, y + h],
  ]);
const V = (w, h, y) =>
  path([
    [-w, y],
    [0, y + h],
    [w, y],
  ]);
const SIGNS = [
  [...D(0.3, 0.42), ...D(0.1, 0.14)],
  [...V(0.28, 0.2, 0.18), ...V(0.28, 0.2, -0.06), ...D(0.06, 0.08, -0.32)],
  [...V(0.3, 0.24, 0.18), ...D(0.13, 0.16, -0.02), [-0.28, -0.38, 0.28, -0.38]],
  [
    [0, 0.42, 0, -0.42],
    ...path([
      [-0.28, 0.16],
      [-0.16, 0],
      [-0.28, -0.16],
      [-0.4, 0],
      [-0.28, 0.16],
    ]),
    ...path([
      [0.28, 0.16],
      [0.4, 0],
      [0.28, -0.16],
      [0.16, 0],
      [0.28, 0.16],
    ]),
  ],
  [
    [-0.28, 0.34, 0.28, 0.34],
    [-0.14, 0.1, 0.14, 0.1],
    [-0.28, -0.14, 0.28, -0.14],
    ...D(0.07, 0.09, -0.38),
  ],
  [...V(0.3, 0.26, 0.16), ...V(0.3, -0.26, -0.16), ...D(0.1, 0.13)],
];
// The burnt signs of ashen: broken, open, pointed upwards like tongues; none of them is a sign of the ridge.
const BURNT = [
  [
    ...path([
      [-0.3, -0.36],
      [-0.12, 0.1],
      [-0.2, 0.42],
    ]),
    ...path([
      [0.04, -0.4],
      [0.12, 0.02],
      [0, 0.3],
    ]),
    ...path([
      [0.34, -0.3],
      [0.26, 0.06],
      [0.36, 0.26],
    ]),
  ],
  [
    ...path([
      [-0.32, 0],
      [0, 0.42],
      [0.18, 0.18],
    ]),
    ...path([
      [0.32, 0],
      [0, -0.42],
      [-0.18, -0.18],
    ]),
    [-0.06, 0.04, 0.06, -0.04],
  ],
  [
    ...path([
      [-0.34, -0.3],
      [0, -0.06],
      [0.34, -0.3],
    ]),
    ...path([
      [0, 0.02],
      [0, 0.44],
    ]),
    ...path([
      [-0.2, 0.2],
      [-0.12, 0.34],
    ]),
    ...path([
      [0.2, 0.2],
      [0.12, 0.34],
    ]),
  ],
];
/** Glowing line: core, halo; returns [colour, alpha]. */
const lit = (base, d, w, core, halo, power = 1) => {
  const line = c01((w - d) / (w * 0.45) + 0.5);
  const soft = c01(1 - d / (w * 4.2)) ** 2 * 0.55;
  const colour = mix(mix(base, halo, soft), core, line);
  return [
    ...colour,
    line > 0.05 || soft > 0.12 ? glow(c01(Math.max(line, soft * 0.55) * power)) : matte,
  ];
};
/** Embroidered line in thread: slightly raised, with stitches along it. */
const sewn = (base, d, w, thread, stitch, shine = 0.25) => {
  const line = c01((w - d) / (w * 0.4) + 0.5);
  const shade = c01(1 - Math.abs(d - w * 1.5) / (w * 0.9)) * 0.35;
  return [
    ...mix(times(base, 1 - shade), times(thread, 0.86 + 0.2 * Math.sin(stitch)), line),
    line > 0.3 ? gloss(shine) : matte,
  ];
};
const border = (base, y, at, w, colour, shine = 0.3) =>
  Math.abs(y - at) < w
    ? [...times(colour, 0.95 + 0.15 * (1 - Math.abs(y - at) / w)), gloss(shine)]
    : base;

// Deep hem 512 x 256: x 0..2, y 0..1. `n` signs across, big and small in turns.
function runeHem({ cloth, core, halo, trim, high = 0.42, power = 0.6 }) {
  const paint = ground(hex(cloth));
  const [C, H, T] = [hex(core), hex(halo), hex(trim)];
  return (s, t) => {
    const x = s * 2;
    const cell = Math.floor(x * 2);
    const big = cell % 2 === 0;
    const fx = (x * 2 - cell - 0.5) / 2;
    const size = big ? 0.5 : 0.32;
    const mid = big ? high : high - 0.1;
    let d = near(fx / size, (t - mid) / size, SIGNS[big ? 0 : 5]) * size;
    if (big)
      d = Math.min(
        d,
        near(fx / 0.2, (t - 0.8) / 0.2, D(0.32, 0.4)) * 0.2,
        Math.abs(Math.hypot(fx, t - 0.93) - 0) + 0.004,
      );
    else d = Math.min(d, near(fx / 0.2, (t - 0.62) / 0.2, D(0.25, 0.32)) * 0.2);
    let out = lit(paint(s, t), d, 0.014, C, H, power);
    out = border(out, t, 0.07, 0.013, T);
    return t < 0.04 ? [...times(T, 0.8 + 0.3 * fbm(s, t, 40, 2, 5)), gloss(0.3)] : out;
  };
}
/** Border strip 512 x 128 with a row of signs, x 0..4. */
function runeStrip({
  cloth,
  core,
  halo,
  trim,
  n = 6,
  power = 1,
  signs = SIGNS,
  size = 0.62,
  line = 0.036,
}) {
  const paint = ground(hex(cloth));
  const [C, H, T] = [hex(core), hex(halo), hex(trim)];
  return (s, t) => {
    const k = Math.floor(s * n);
    const fx = (s * n - k - 0.5) * (4 / n);
    // Signs stand upright on a strip that hangs: turned by 90 degrees (s runs downwards there).
    let d = near((t - 0.5) / size, -fx / size, signs[k % signs.length]) * size;
    // A small rhomb between two signs keeps the strip together.
    if (n < 5)
      d = Math.min(
        d,
        near((t - 0.5) / 0.2, -(fx - Math.sign(fx) * (2 / n)) / 0.2, D(0.3, 0.42)) * 0.2,
      );
    let out = lit(paint(s, t), d, line, C, H, power);
    out = border(out, t, 0.06, 0.05, T);
    return border(out, t, 0.94, 0.05, T);
  };
}

/** A curling wave: spiral head and a long tail, x 0..1 wide. */
const curl = (() => {
  const head = Array.from({ length: 22 }, (_, i) => {
    const a = 2.6 - i * 0.36;
    const r = 0.055 + 0.0105 * (21 - i) * 1.0;
    return [0.56 + Math.cos(a + 3.6) * r, 0.5 + Math.sin(a + 3.6) * r];
  }).reverse();
  return head;
})();
function lakeHem() {
  const paint = ground(hex('#17686b'));
  const [W, T] = [hex('#d9efe6'), hex('#cfc39a')];
  const big = [
    ...path(curl),
    ...path(
      spline([
        [0.02, 0.2],
        [0.2, 0.22],
        [0.36, 0.36],
        [0.4, 0.56],
        [0.52, 0.76],
        [0.7, 0.74],
        [0.82, 0.58],
      ]),
    ),
    ...path(
      spline([
        [0.5, 0.18],
        [0.72, 0.24],
        [0.88, 0.36],
        [1.02, 0.2],
      ]),
    ),
  ];
  const small = path(
    spline([
      [0, 0.13],
      [0.14, 0.16],
      [0.25, 0.12],
      [0.39, 0.16],
      [0.5, 0.13],
      [0.64, 0.16],
      [0.75, 0.12],
      [0.89, 0.16],
      [1, 0.13],
    ]),
  );
  return (s, t) => {
    const x = (s * 2) % 1;
    const base = paint(s, t);
    const foam = [
      [0.9, 0.62],
      [0.95, 0.72],
      [0.12, 0.42],
      [0.18, 0.52],
      [0.32, 0.72],
    ].reduce(
      (d, [a, b], i) => Math.min(d, Math.abs(Math.hypot(x - a, t - b) - 0.012 - 0.004 * (i % 3))),
      9,
    );
    const d = Math.min(near(x, t, big), near(x + 1, t, big), near(x - 1, t, big));
    let out = sewn(times(base, t < 0.3 ? 0.92 : 1), d, 0.017, W, (x + t) * 260, 0.2);
    out = foam < 0.008 ? [...W, gloss(0.2)] : out;
    const d2 = near(x, t, small);
    if (d2 < 0.012) out = [...times(W, 0.85), matte];
    return t < 0.06 ? [...times(T, 0.85 + 0.3 * fbm(s, t, 40, 2, 6)), gloss(0.15)] : out;
  };
}
function lakeStrip() {
  const paint = ground(hex('#1f7a78'));
  const [W, T] = [hex('#e2f1e8'), hex('#cfc39a')];
  const wave = spline([
    [0, 0.3],
    [0.22, 0.34],
    [0.42, 0.6],
    [0.62, 0.74],
    [0.8, 0.6],
    [0.74, 0.44],
    [0.6, 0.46],
    [0.62, 0.56],
  ]);
  const lines = [
    ...path(wave),
    ...path(
      spline([
        [0.42, 0.6],
        [0.56, 0.32],
        [0.8, 0.26],
        [1, 0.3],
      ]),
    ),
  ];
  return (s, t) => {
    const x = (s * 4) % 1;
    const d = Math.min(near(x, t, lines), near(x - 1, t, lines), near(x + 1, t, lines));
    let out = sewn(paint(s, t), d, 0.035, W, (x + t) * 90, 0.2);
    out = border(out, t, 0.06, 0.055, T, 0.15);
    return border(out, t, 0.94, 0.055, T, 0.15);
  };
}

/** Counted stitches (highland): white thread on red, a mountain zigzag with crosses. */
function crossStitch(rows, aspect, cloth = '#4a1b20', thread = '#b9a98c') {
  const paint = ground(hex(cloth));
  const W = hex(thread);
  const h = rows.length;
  const w = rows[0].length;
  return (s, t) => {
    const px = 1 / (h + 2);
    const gx = Math.floor(((s * aspect) / px) % w);
    const gy = Math.floor((1 - t) / px) - 1;
    const base = paint(s, t);
    if (gy < 0 || gy >= h || rows[gy][gx] !== '#') return [...base, matte];
    const fx = ((s * aspect) / px) % 1;
    const fy = ((1 - t) / px) % 1;
    const cross = Math.min(Math.abs(fx - fy), Math.abs(fx + fy - 1));
    return cross < 0.3 ? [...times(W, 1.04 - 0.5 * cross), matte] : [...times(base, 0.72), matte];
  };
}
const ZIGZAG = [
  '################',
  '................',
  '.......#........',
  '......###.......',
  '.....##.##......',
  '....##.#.##.....',
  '...##.###.##....',
  '..##...#...##...',
  '.##.........##..',
  '##....#.#....##.',
  '.......#.......#',
  '......#.#.......',
  '................',
  '################',
];

/** The mountain of the highland in counted stitches, 33 x 33: three peaks, snow on the middle one, the sun over it. */
function highCrest() {
  const n = 33;
  const rows = Array.from({ length: n }, (_, j) =>
    Array.from({ length: n }, (_, i) => {
      const [x, y] = [i - 16, n - 1 - j];
      const top = Math.max(
        22 - Math.abs(x) * 1.5,
        14 - Math.abs(x + 9) * 1.5,
        14 - Math.abs(x - 9) * 1.5,
      );
      const edge = y <= top && y > top - 2.2;
      const snow =
        Math.abs(x) < 6 &&
        y <= 22 - Math.abs(x) * 1.5 &&
        y > 13 + 2 * ((x + 20) % 3 ? 1 : 0) &&
        (x + y) % 2 === 0;
      const sun =
        Math.max(Math.abs(x), Math.abs(y - 28)) <= 1 ||
        (Math.abs(x) + Math.abs(y - 28) === 4 && (x === 0 || y === 28 || Math.abs(x) === 2));
      const base = y === 1 || (y === 3 && x % 4 === 0);
      return (edge && y > 4) || snow || sun || base ? '#' : '.';
    }).join(''),
  );
  return crossStitch(rows, 1, '#4a1b20', '#b9a98c');
}
/** Back of the lakeside robe: one breaking wave over two calm ones, foam above it. */
function lakeCrest() {
  const paint = ground(hex('#17686b'));
  const W = hex('#d9efe6');
  // The curl of the hem, alone and large.
  const k = ([x, y]) => [0.5 + (x - 0.52) * 0.98, 0.6 + (y - 0.52) * 0.98];
  const big = [
    ...path(curl.map(k)),
    ...path(
      spline(
        [
          [-0.02, 0.2],
          [0.2, 0.22],
          [0.36, 0.36],
          [0.4, 0.56],
          [0.52, 0.76],
          [0.7, 0.74],
          [0.82, 0.58],
        ].map(k),
      ),
    ),
    ...path(
      spline(
        [
          [0.5, 0.18],
          [0.72, 0.24],
          [0.88, 0.36],
          [1.02, 0.2],
        ].map(k),
      ),
    ),
    ...path(
      spline([
        [0.1, 0.17],
        [0.28, 0.22],
        [0.46, 0.15],
        [0.64, 0.22],
        [0.9, 0.16],
      ]),
    ),
    ...path(
      spline([
        [0.26, 0.05],
        [0.38, 0.09],
        [0.52, 0.04],
        [0.66, 0.09],
        [0.76, 0.05],
      ]),
    ),
  ];
  const foam = [
    [0.93, 0.74, 0.014],
    [0.89, 0.86, 0.02],
    [0.76, 0.94, 0.013],
    [0.18, 0.5, 0.016],
    [0.26, 0.64, 0.012],
  ];
  return (s, t) => {
    const base = paint(s, t);
    for (const [x, y, r] of foam)
      if (Math.abs(Math.hypot(s - x, t - y) - r) < 0.007) return [...W, gloss(0.2)];
    return sewn(base, near(s, t, big), 0.013, W, (s + t) * 300, 0.2);
  };
}
/** Vine of the glade along a hem: a stalk with small leaves, copper buds, x 0..4. */
function gladeHem() {
  const paint = ground(hex('#4a5531'));
  const [L, M, C, B] = [hex('#93a04e'), hex('#b39a48'), hex('#c07a44'), hex('#6a4a2e')];
  return (s, t) => {
    const x = (s * 4) % 1;
    const base = paint(s, t);
    if (t < 0.1) return [...times(B, 0.85 + 0.35 * fbm(s, t, 40, 2, 8)), gloss(0.12)];
    const stalk = 0.5 + 0.13 * Math.sin(x * 2 * Math.PI);
    let out = [...base, matte];
    if (Math.abs(t - stalk) < 0.028) out = [...times(M, 0.8), matte];
    for (const [cx, cy, dir, k] of [
      [0.12, 0.66, 1, 0],
      [0.38, 0.62, 1, 1],
      [0.62, 0.34, -1, 0],
      [0.88, 0.38, -1, 1],
    ]) {
      for (const wrap of [-1, 0, 1]) {
        const [dx, dy] = [x - cx - wrap - 0.05, (t - cy) * dir];
        const along = dy * 0.86 + dx * 0.5;
        const across = Math.abs(dx * 0.86 - dy * 0.5);
        const u = along / 0.26;
        if (u > 0 && u < 1 && across < 0.075 * Math.sin(Math.PI * u ** 0.8))
          out =
            across < 0.01
              ? [...times(base, 0.8), matte]
              : [...times(k ? M : L, 0.85 + 0.3 * u), gloss(0.08)];
      }
    }
    for (const [cx, cy] of [
      [0.25, 0.86],
      [0.75, 0.2],
    ])
      if (Math.hypot(x - cx, t - cy) < 0.042) out = [...C, gloss(0.4)];
    return out;
  };
}
/** Cape of the beacon, 1 : 2: the great flame at the shoulder blades, sparks falling from it to the hem. */
function beaconCape() {
  const paint = ground(hex('#1a2342'));
  return (s, t) => {
    const [x, y] = [s, t * 2];
    const wear = fbm(s, t, 24, 3, 405);
    const base = paint(s, t);
    // The cell is stretched over a cape that is three times as wide at the hem: signs near the shoulders are drawn wider.
    const main = flameEdge(
      (x - 0.5) / 0.6 + 0.5,
      (y - 0.62) / 0.72,
      () => gold(1 - (y - 0.62) / 0.72, wear),
      base,
    );
    if (main) return main;
    for (const [cx, cy, k] of [
      [0.5, 0.3, 0.2],
      [0.2, 0.42, 0.14],
      [0.8, 0.42, 0.14],
      [0.32, 0.17, 0.12],
      [0.68, 0.17, 0.12],
    ]) {
      const f = flameEdge(
        (x - cx) / k + 0.5,
        (y - cy) / (k * 1.3),
        () => gold(1 - (y - cy) / (k * 1.3), wear),
        base,
        false,
      );
      if (f) return f;
    }
    return [...base, matte];
  };
}
function guildStrip() {
  const L = hex('#7a4a26');
  const [B, S] = [hex('#d2a24a'), hex('#d9b98a')];
  return (s, t) => {
    const x = s * 4;
    const wear = fbm(s, t, 12, 4, 301);
    let c = times(L, 0.78 + 0.5 * wear);
    let a = gloss(0.1);
    // Two rows of saddle stitches and a stud in every tile.
    for (const y of [0.16, 0.84])
      if (Math.abs(t - y) < 0.035 && (x * 9) % 1 < 0.62) c = times(S, 0.95);
    const d = Math.hypot(((x * 1) % 1) - 0.5, t - 0.5);
    if (d < 0.17) {
      c = times(B, 1.15 - (d / 0.17) ** 2 * 0.55 + 0.25 * (t - 0.5));
      a = gloss(0.85);
    } else if (d < 0.22) c = times(c, 0.55);
    if (t < 0.05 || t > 0.95) c = times(c, 0.6);
    return [...c, a];
  };
}

/** The flame of the beacon: own outline, one tall tongue and a small one, a dark heart. Box 0..1. */
const FLAME = spline(
  [
    [0.5, 0.02],
    [0.3, 0.07],
    [0.19, 0.22],
    [0.2, 0.4],
    [0.3, 0.52],
    [0.29, 0.38],
    [0.36, 0.42],
    [0.42, 0.6],
    [0.4, 0.78],
    [0.5, 0.98],
    [0.54, 0.78],
    [0.66, 0.62],
    [0.69, 0.5],
    [0.74, 0.62],
    [0.82, 0.42],
    [0.79, 0.2],
    [0.68, 0.07],
  ],
  true,
);
const HEART = spline(
  [
    [0.5, 0.08],
    [0.39, 0.16],
    [0.4, 0.28],
    [0.48, 0.36],
    [0.52, 0.48],
    [0.6, 0.32],
    [0.62, 0.18],
  ],
  true,
);
const flameAt = (x, y) => (inside(x, y, FLAME) ? (inside(x, y, HEART) ? 2 : 1) : 0);
const GOLD = hex('#c08a34');
const LIGHT = hex('#eec468');
const gold = (y, wear) => [...times(mix(GOLD, LIGHT, y), 0.84 + 0.36 * wear), gloss(0.55)];
const BLUE = '#1f2a4e';
function flameEdge(x, y, put, base, dark = true) {
  const f = flameAt(x, y);
  if (f === 1) return put();
  if (f === 2) return [...times(base, 0.7), matte];
  if (dark && (flameAt(x + 0.03, y) || flameAt(x - 0.03, y) || flameAt(x, y + 0.03)))
    return [...times(base, 0.55), matte];
  return null;
}
function beaconHem() {
  const paint = ground(hex(BLUE));
  return (s, t) => {
    const x = (s * 2) % 1;
    const base = paint(s, t);
    const wear = fbm(s, t, 30, 3, 401);
    if (t < 0.13) return t > 0.105 ? [...times(base, 0.6), matte] : gold(0.4 + t * 3, wear);
    // A tall flame, a small one between.
    const tall = flameEdge(
      (x - 0.5) / 0.5 + 0.5,
      (t - 0.16) / 0.68,
      () => gold(1 - (t - 0.16) / 0.68, wear),
      base,
    );
    if (tall) return tall;
    const xs = ((x + 0.5) % 1) - 0.5;
    const small = flameEdge(
      0.5 - xs / 0.3,
      (t - 0.16) / 0.36,
      () => gold(1 - (t - 0.16) / 0.36, wear),
      base,
    );
    return small ?? [...base, matte];
  };
}
/** The sash of a pupil: rhombs and nested angles in gold thread between two cords, x 0..4. */
function goldSash() {
  const paint = ground(hex('#33293c'));
  const signs = [
    [...D(0.36, 0.36), ...D(0.15, 0.15)],
    [...V(0.2, 0.2, 0.12), ...V(0.2, -0.2, -0.12), ...D(0.05, 0.05)],
  ];
  return (s, t) => {
    const x = (s * 4) % 1;
    const y = (t - 0.5) * 1.35;
    const wear = fbm(s, t, 30, 3, 411);
    const thread = 0.78 + 0.22 * Math.sin((s * 180 + t * 45) * 2 * Math.PI);
    const cord = Math.abs(Math.abs(t - 0.5) - 0.43);
    if (cord < 0.045)
      return gold((0.55 + 0.35 * Math.sin((s * 56 + t * 9) * 2 * Math.PI)) * (1 - cord * 9), wear);
    const base = paint(s, t);
    const d = Math.min(
      near((x - 0.25) * 2, y, signs[0]),
      near((x - 0.75) * 2, y, signs[1]),
      Math.hypot(x * 2, y) - 0.02,
      Math.hypot(x * 2 - 2, y) - 0.02,
      Math.hypot(x * 2 - 1, y) - 0.02,
    );
    if (d < 0.034) return gold(0.95 * thread, wear);
    return [...times(base, d < 0.07 ? 0.62 : 1), matte];
  };
}
function beaconTabard() {
  const paint = ground(hex('#273560'));
  return (s, t) => {
    const x = s;
    const y = t * 2;
    const wear = fbm(s, t, 24, 3, 403);
    const base = paint(s, t);
    const rim = Math.min(x, 1 - x);
    if (rim < 0.075) return gold(0.5 + rim * 6, wear);
    if (rim > 0.12 && rim < 0.142) return gold(0.7, wear);
    const main = flameEdge(
      (x - 0.5) / 0.66 + 0.5,
      (y - 0.42) / 0.86,
      () => gold(1 - (y - 0.42) / 0.86, wear),
      base,
    );
    if (main) return main;
    for (const [cx, cy, k] of [
      [0.5, 1.5, 0.3],
      [0.32, 0.22, 0.2],
      [0.68, 0.22, 0.2],
      [0.5, 0.12, 0.26],
    ]) {
      const f = flameEdge(
        (x - cx) / k + 0.5,
        (y - cy) / (k * 1.25),
        () => gold(1 - (y - cy) / (k * 1.25), wear),
        base,
        false,
      );
      if (f) return f;
    }
    return [...base, matte];
  };
}
function beaconFlame() {
  const paint = ground(hex(BLUE));
  return (s, t) =>
    flameEdge(
      (s - 0.5) / 0.92 + 0.5,
      (t - 0.04) / 0.92,
      () => gold(1 - t, fbm(s, t, 20, 3, 404)),
      paint(s, t),
    ) ?? [...paint(s, t), matte];
}

/** Charred cloth with ember cracks: glow only where the cracks gather. */
function ashenCloth() {
  const [A, B] = [hex('#392f32'), hex('#584a4a')];
  const [hot, red] = [hex('#ffb347'), hex('#e0420f')];
  return (s, t) => {
    const n = fbm(s, t, 7, 5, 503);
    const weave = 0.05 * Math.sin(s * 700) * Math.sin(t * 700);
    const base = times(mix(A, B, fbm(s, t, 5, 4, 501) * 1.5 - 0.3), 1 + weave + 0.5 * (n - 0.5));
    const where = c01((fbm(s, t, 3, 2, 505) - 0.44) * 6);
    const d = Math.abs(fbm(s, t, 5, 5, 507) - 0.5);
    const w = 0.0125 * where;
    if (w > 0.001 && d < w) return [...mix(hot, red, (d / w) ** 1.5), glow(0.95)];
    if (w > 0.001 && d < w * 2.6)
      return [
        ...mix(times(red, 0.6), base, (d / w - 1) / 1.6),
        glow(0.35 * (1 - (d / w - 1) / 1.6)),
      ];
    return [...(d < 0.012 ? times(base, 0.55) : base), matte];
  };
}

const badge = (paint) => (s, t) => {
  const [x, y] = [s * 2 - 1, t * 2 - 1];
  return paint(x, y, Math.hypot(x, y), Math.atan2(y, x));
};
const cog = badge((x, y, r, a) => {
  const B = hex('#cf9d42');
  const tooth = 0.66 + 0.13 * (Math.cos(a * 9) > 0 ? 1 : 0);
  const wear = 0.85 + 0.3 * fbm((x + 1) / 2, (y + 1) / 2, 8, 3, 601);
  // A cog around a drop: tools and water, own sign of the guild.
  const drop = Math.hypot(x, (y + 0.05) * (y > -0.05 ? 0.62 : 1)) < 0.25 - (y > 0 ? y * 0.28 : 0);
  if (r > tooth) return [...times(B, 0.42 * wear), gloss(0.4)];
  if (r > 0.42) return [...times(B, (1.05 + 0.2 * y) * wear), gloss(0.85)];
  return drop
    ? [...times(hex('#ffe09a'), wear), gloss(0.9)]
    : [...times(B, 0.5 * wear), gloss(0.4)];
});
const peaks = badge((x, y) => {
  const S = hex('#b9c0c6');
  const top = Math.max(
    0.42 - Math.abs(x + 0.02) * 1.5,
    0.12 - Math.abs(x - 0.42) * 1.3,
    0.05 - Math.abs(x + 0.46) * 1.2,
  );
  const wear = 0.88 + 0.24 * fbm((x + 1) / 2, (y + 1) / 2, 8, 3, 611);
  if (y > top) return [...times(hex('#4a4f57'), wear), gloss(0.5)];
  if (y > top - 0.2 + 0.1 * Math.sin(x * 26)) return [...times(hex('#f2f4f5'), wear), gloss(0.8)];
  return [...times(S, (x * 9 + y * 5) % 1 > 0.5 ? 0.72 * wear : 0.86 * wear), gloss(0.7)];
});
const web = badge((x, y, r, a) => {
  const S = times(hex('#a5a299'), 0.9 + 0.2 * fbm((x + 1) / 2, (y + 1) / 2, 6, 3, 621));
  const k = (a / (2 * Math.PI)) * 10;
  const spoke = Math.abs(k - Math.round(k)) * r * 0.63;
  const sag = 1 - 0.13 * Math.cos((k - Math.round(k)) * 2 * Math.PI);
  const ring = Math.abs(((r * sag * 5) % 1) - 0.5) / 5;
  const line = Math.min(spoke, r > 0.12 ? ring : 9);
  return line < 0.018 ? [...hex('#76899a'), glow(0.12)] : [...S, gloss(0.18)];
});
const patch = (s, t) => {
  const e = Math.min(s, 1 - s, t, 1 - t);
  const run = s < 0.12 || s > 0.88 ? t : s;
  const L = times(hex('#6b4c34'), 0.82 + 0.4 * fbm(s, t, 7, 4, 631));
  if (e > 0.07 && e < 0.12 && (run * 9) % 1 < 0.6) return [...hex('#b8a583'), matte];
  return [...(e < 0.04 ? times(L, 0.55) : L), gloss(0.1)];
};

export const COLOUR = {
  rune_hem: runeHem({
    cloth: '#61707f',
    core: '#8fbcd8',
    halo: '#4a78a8',
    trim: '#8d7750',
    power: 0.3,
  }),
  glade_hem: gladeHem(),
  beacon_cape: beaconCape(),
  lake_crest: lakeCrest(),
  high_crest: highCrest(),
  ridge_hem: runeHem({
    cloth: '#63656f',
    core: '#6aa4da',
    halo: '#3a66a8',
    trim: '#a9adb8',
    high: 0.44,
  }),
  ridge_strip: runeStrip({
    cloth: '#4b4f5c',
    core: '#6aa4da',
    halo: '#3a66a8',
    trim: '#a9adb8',
    n: 4,
    power: 0.5,
  }),
  ashen_strip: runeStrip({
    cloth: '#2a2224',
    core: '#f0923a',
    halo: '#b83e12',
    trim: '#5b4a44',
    n: 3,
    signs: BURNT,
    size: 0.7,
    line: 0.032,
    power: 0.62,
  }),
  lake_hem: lakeHem(),
  lake_strip: lakeStrip(),
  high_hem: crossStitch(ZIGZAG, 4),
  guild_strip: guildStrip(),
  beacon_hem: beaconHem(),
  sash: goldSash(),
  beacon_tabard: beaconTabard(),
  beacon_flame: beaconFlame(),
  ashen_cloth: ashenCloth(),
  cog,
  peaks,
  web,
  patch,
};
