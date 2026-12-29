// The warden's atlas (2048 x 2048). Neutral material cells are coloured by the palette of a family; cells with `art` or `shield` carry their own
// colours: the project's paintings of the item icons, laid flat (zone `paint`). See paint.js.
import { SHARED_CELLS } from '../../lib/cells.js';
import { fbm, gloss, glow, matte, noise, voronoi } from '../../lib/paint.js';
import { border, FLAME, inside, PEAK } from './signs.js';

const { hammered, ...SHARED } = SHARED_CELLS;
SHARED.mail = { x: 1024, y: 1024, w: 256, h: 256 };
/** 256 px places of the paintings. */
const free = [
  ...Array.from({ length: 12 }, (_, i) => [(i % 6) * 256, 512 + Math.floor(i / 6) * 256]),
  ...Array.from({ length: 4 }, (_, i) => [1536 + (i % 2) * 256, 1536 + Math.floor(i / 2) * 256]),
  ...Array.from({ length: 4 }, (_, i) => [
    hammered.x + (i % 2) * 256,
    hammered.y + Math.floor(i / 2) * 256,
  ]),
];
const place = () => {
  const [x, y] = free.shift();
  return { x, y, w: 256, h: 256 };
};
/** Breastplates: [y, left, middle, right] in the sheet (1500 units wide), `turn` = half angle of the plate at the chest. */
const CHESTS = {
  plain: {
    sheet: 'armor1',
    cloth: true,
    rows: [
      [806, 1206, 1294, 1384],
      [830, 1212, 1294, 1380],
      [880, 1212, 1294, 1380],
      [927, 1206, 1294, 1384],
      [997, 1194, 1294, 1398],
      [1046, 1192, 1294, 1398],
    ],
  },
  hide: {
    sheet: 'armor1',
    cloth: true,
    lift: 1.12,
    tone: [0.93, 1, 1.02],
    rows: [
      [1200, 116, 201, 285],
      [1211, 114, 201, 286],
      [1268, 112, 201, 288],
      [1328, 110, 201, 288],
      [1386, 110, 201, 290],
      [1412, 112, 201, 288],
    ],
  },
  guild: {
    sheet: 'guild',
    metal: 0.65,
    lift: 1.12,
    rows: [
      [482, 888, 934, 974],
      [510, 880, 934, 990],
      [541, 868, 934, 1000],
      [572, 862, 934, 1003],
      [591, 866, 934, 1000],
      [618, 858, 934, 1006],
    ],
  },
  glade: {
    sheet: 'armor1',
    cloth: true,
    lift: 1.12,
    rows: [
      [1192, 490, 559, 630],
      [1200, 484, 559, 636],
      [1244, 482, 559, 636],
      [1277, 484, 559, 634],
      [1319, 490, 559, 627],
    ],
  },
  lakeside: {
    sheet: 'lakeside',
    metal: 0.65,
    lift: 1.2,
    tone: [0.94, 1, 1.03],
    under: 0.1,
    rows: [
      [474, 878, 927, 974],
      [510, 854, 927, 1000],
      [554, 851, 927, 999],
      [591, 862, 927, 992],
      [622, 862, 927, 994],
      [640, 850, 927, 1006],
      [660, 842, 927, 1014],
      [688, 856, 927, 1000],
    ],
  },
  ridge: {
    sheet: 'armor1',
    metal: 0.65,
    lift: 1.22,
    tone: [0.9, 0.99, 1.1],
    under: 0.05,
    rows: [
      [1216, 1224, 1294, 1372],
      [1267, 1218, 1294, 1384],
      [1320, 1204, 1294, 1396],
      [1356, 1216, 1294, 1380],
      [1424, 1212, 1294, 1380],
    ],
  },
  highland: {
    sheet: 'highland',
    metal: 0.7,
    lift: 1.16,
    tone: [0.93, 0.99, 1.07],
    under: 0.1,
    rows: [
      [504, 872, 925, 984],
      [532, 870, 925, 990],
      [565, 854, 925, 1000],
      [599, 862, 925, 988],
      [640, 872, 925, 978],
    ],
  },
  ashen: {
    sheet: 'armor2',
    metal: 0.45,
    fire: true,
    rows: [
      [124, 166, 236, 274],
      [150, 157, 238, 279],
      [190, 150, 238, 281],
      [215, 161, 237, 279],
      [240, 166, 235, 274],
      [266, 172, 232, 268],
    ],
  },
  beacon: {
    sheet: 'beacon',
    metal: 0.6,
    gold: 0.8,
    rows: [
      [446, 880, 926, 973],
      [474, 870, 926, 987],
      [505, 858, 926, 996],
      [536, 860, 926, 995],
      [561, 866, 926, 988],
      [588, 872, 926, 982],
      [602, 890, 926, 963],
      [608, 896, 926, 957],
      [648, 896, 926, 957],
    ],
  },
};
const SHIELDS = {
  buckler: { sheet: 'weapons', box: [1180, 1155, 1445, 1435] },
  hide: { sheet: 'armor1', box: [60, 50, 340, 340] },
  guild: { sheet: 'guild', box: [785, 50, 1075, 342] },
  glade: { sheet: 'armor1', box: [820, 25, 1042, 362] },
  lakeside: { sheet: 'lakeside', box: [772, 20, 1082, 366] },
  ridge: { sheet: 'armor1', box: [1165, 28, 1430, 360] },
  highland: { sheet: 'highland', box: [805, 25, 1050, 366] },
  ashen: { sheet: 'armor1', box: [60, 380, 340, 730], fire: true },
  beacon: { sheet: 'beacon', box: [825, 15, 1032, 366], byColumns: true, gold: 0.8 },
};

export const CELLS = {
  ...SHARED,
  ranger: { x: 0, y: 0, w: 512, h: 512, vendor: 'ranger' },
  /** Half a doublet from the middle of the breast (s = 0) to the middle of the back, hem to shoulder: seams, stitches, a woven rhomb (plain). */
  tailor: { x: 512, y: 0, w: 512, h: 512 },
  /** A braid of gold thread along s (plain). */
  braid: { x: 1280, y: 1280, w: 256, h: 256 },
  cracks: { x: 1024, y: 0, w: 512, h: 512, raw: true },
  stone: { x: 1536, y: 0, w: 256, h: 256 },
  scales: { x: 1792, y: 0, w: 256, h: 256 },
  engraved: { x: 1536, y: 256, w: 256, h: 256 },
  drape: { x: 1792, y: 256, w: 256, h: 256 },
  cape_beacon: { x: 1024, y: 1536, w: 256, h: 512, raw: true },
  cape_highland: { x: 1280, y: 1536, w: 256, h: 512, raw: true },
  cape_ashen: { x: 512, y: 1280, w: 256, h: 256, raw: true },
  cape_glade: { x: 768, y: 1280, w: 256, h: 256, raw: true },
  /** The wolf hood from the front, laid over the hood of the pack (hide.js). */
  head_hide: {
    x: 1280,
    y: 1024,
    w: 256,
    h: 256,
    art: {
      sheet: 'armor1',
      cloth: true,
      lift: 1.02,
      tone: [0.93, 1, 1.07],
      rows: [
        [440, 1262, 1291, 1326],
        [470, 1226, 1291, 1356],
        [505, 1196, 1291, 1392],
        [560, 1184, 1291, 1406],
        [620, 1174, 1291, 1410],
        [690, 1172, 1291, 1414],
      ],
    },
  },
  /** Cog and leaf of the guild: the boss of its painted shield. */
  badge_guild: {
    x: 1024,
    y: 1280,
    w: 256,
    h: 256,
    art: {
      sheet: 'guild',
      gold: 0.75,
      rows: [
        [156, 889, 931, 973],
        [241, 889, 931, 973],
      ],
    },
  },
  leaf: { x: 1536, y: 512, w: 256, h: 256 },
  horn: { x: 1792, y: 512, w: 128, h: 256 },
  rope: { x: 1920, y: 512, w: 128, h: 256 },
  hem: { x: 1536, y: 768, w: 512, h: 128, raw: true },
  ember: { x: 1536, y: 896, w: 128, h: 128, raw: true },
  enamel: { x: 1664, y: 896, w: 384, h: 128 },
  ...Object.fromEntries(
    Object.entries(CHESTS).map(([id, art]) => [
      `chest_${id}`,
      { ...place(), art: { turn: 82, ...art } },
    ]),
  ),
  ...Object.fromEntries(
    Object.entries(SHIELDS).map(([id, shield]) => [`shield_${id}`, { ...place(), shield }]),
  ),
};

const c01 = (x) => Math.min(Math.max(x, 0), 1);
const wave = (x) => Math.abs((((x % 1) + 1) % 1) * 2 - 1);
const mix = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);
const grey = (v, [r, g, b]) => [v * r, v * g, v * b];

/** Folds of a hanging cape, 0..1 bright. */
const cloak = (s, t) => {
  const open = 0.3 + 0.7 * (1 - t);
  const w = s + 0.03 * (fbm(s, t * 0.5, 4, 3, 201) - 0.5);
  const fold = Math.cos(w * 4 * 2 * Math.PI) * 0.6 + Math.cos(w * 7 * 2 * Math.PI + 1.3) * 0.4;
  return (
    0.84 +
    0.2 * open * fold +
    0.3 * (fbm(s, t, 8, 4, 203) - 0.5) +
    0.035 * Math.sin(s * 402) * Math.sin(t * 800)
  );
};
const stitch = (s, t) =>
  0.88 + 0.12 * Math.sin((s * 60 + t * 90) * 2 * Math.PI) + 0.2 * (fbm(s, t, 20, 2, 161) - 0.5);
/** A sign sewn on cloth: gold or wool thread with a darker outline. */
const sewn = (list, x, y, line) => (inside(list, x, y) ? 1 : border(list, x, y) < line ? 0 : -1);

/** Own painters `(s, t) => [brightness, alpha, own colour?]`, see paint.js. */
/** Seams of the doublet: [t, s] from the hem to the shoulder. */
const SEAMS = [
  // Over the breast into the arm hole, at the side, over the shoulder blade.
  [
    [0, 0.3],
    [0.35, 0.21],
    [0.62, 0.27],
    [0.8, 0.4],
    [1, 0.46],
  ],
  [
    [0, 0.55],
    [0.35, 0.53],
    [1, 0.55],
  ],
  [
    [0, 0.72],
    [0.35, 0.8],
    [0.62, 0.73],
    [0.82, 0.62],
    [1, 0.58],
  ],
];
const along = (list, t) => {
  const i = Math.max(
    1,
    list.findIndex(([x]) => x >= t),
  );
  const [[t0, s0], [t1, s1]] = [list[i - 1], list[i]];
  const f = (t - t0) / (t1 - t0);
  return s0 + (s1 - s0) * f * f * (3 - 2 * f);
};
export const PAINTERS = {
  tailor: (s, t) => {
    // Rhombs woven into the cloth, only just seen.
    const [p, q] = [wave(s * 13 + t * 17), wave(s * 13 - t * 17)];
    const rhomb = c01((Math.max(p, q) - 0.86) * 9);
    const dot = c01(((1 - p) * (1 - q) - 0.62) * 5);
    let v = 0.6 + 0.055 * rhomb + 0.05 * dot + 0.16 * (fbm(s, t, 6, 4, 301) - 0.5);
    v += 0.03 * Math.sin(s * 900) * Math.sin(t * 900);
    // Cloth drawn in at the waist: short soft creases that die out upwards.
    const pull = Math.exp(-(((t - 0.36) / 0.13) ** 2));
    v += 0.09 * pull * Math.sin(s * 34 + 5 * fbm(s, t, 3, 2, 302)) - 0.05 * pull;
    for (const seam of SEAMS) {
      const d = s - along(seam, t);
      const far = Math.abs(d);
      // Into the arm hole the seams die out: there the cloth turns over the shoulder and a dark line would look like a tear.
      const on = c01((0.8 - t) / 0.1);
      if (on === 0) continue;
      v -= 0.3 * on * c01(1 - far / 0.0045);
      v += 0.07 * on * Math.exp(-(((far - 0.03) / 0.02) ** 2));
      v -= 0.06 * on * Math.exp(-((far / 0.02) ** 2));
      // A row of stitches on both sides.
      if (Math.abs(far - 0.0115) < 0.0022 && (t * 62) % 1 < 0.62) v += 0.2 * on;
    }
    // The edge that is buttoned over.
    v -= 0.26 * c01(1 - Math.abs(s - 0.05) / 0.004);
    if (Math.abs(s - 0.04) < 0.002 && (t * 62) % 1 < 0.62) v += 0.18;
    v -= 0.1 * c01((t - 0.93) / 0.07);
    return [v, gloss(0.05 + 0.12 * Math.max(rhomb, dot))];
  },
  braid: (s, t) => {
    // Two strands that cross four times, a cord at each edge.
    const y = (t - 0.5) * 2;
    const strand = (phase) => 0.52 * Math.sin((s * 4 + phase) * Math.PI);
    const over = Math.cos(s * 8 * Math.PI) > 0;
    const a = c01(1 - Math.abs(y - strand(0)) / 0.2);
    const b = c01(1 - Math.abs(y - strand(1)) / 0.2);
    const [top, low] = over ? [a, b] : [b, a];
    const knot = top > 0.04 ? 0.45 + 0.45 * Math.sqrt(top) : low > 0.04 ? 0.28 + 0.35 * low : 0.2;
    const cord = Math.abs(Math.abs(y) - 0.86);
    const twist = 0.75 + 0.2 * Math.sin((s * 26 + y * 2) * 2 * Math.PI);
    const v = cord < 0.13 ? twist * Math.sqrt(1 - cord / 0.13) * 0.9 + 0.1 : knot;
    return [
      v * (0.94 + 0.12 * Math.sin((s * 90 + t * 60) * 2 * Math.PI)),
      gloss(v > 0.4 ? 0.62 : 0.1),
    ];
  },
  /** Ashen: cold black slabs with light chipped rims, fire in the deep seams between some of them (own colours). */
  cracks: (s, t) => {
    const ws = s + 0.11 * (fbm(s, t, 5, 5, 17) - 0.5);
    const wt = t + 0.11 * (fbm(s, t, 5, 5, 18) - 0.5);
    const big = voronoi(ws, wt, 3, 71);
    const small = voronoi(ws + 0.3, wt + 0.7, 9, 77);
    const gap = big.d2 - big.d1;
    // The fire breaks open in places and dies away along the seam.
    const fire = c01((fbm(s, t, 4, 3, 73) - 0.47) * 7);
    const wide = 0.035 + 0.075 * fire * fbm(s, t, 14, 2, 74) * 1.4;
    const core = fire > 0 ? c01(1 - gap / wide) * c01(fire * 1.6) : 0;
    const halo = c01(1 - gap / 0.26) ** 2.2 * fire;
    const crack = Math.max(
      c01(1 - gap * 22),
      0.55 * c01(1 - (small.d2 - small.d1) * 12) * c01((fbm(s, t, 5, 2, 75) - 0.45) * 6),
    );
    const chip = c01(1 - Math.abs(gap - 0.075) * 22) * c01((fbm(s, t, 16, 2, 19) - 0.4) * 4);
    const v =
      0.25 +
      0.1 * (big.id - 0.5) +
      0.07 * (small.id - 0.5) +
      0.28 * (fbm(s, t, 10, 5, 9) - 0.5) +
      0.2 * chip -
      0.2 * crack;
    const rock = grey(v, [1, 0.97, 1.0]);
    if (core > 0.08)
      return [1, glow(0.45 + 0.55 * core), mix([0.8, 0.17, 0.03], [1, 0.78, 0.26], core ** 1.5)];
    if (halo > 0.06) return [v, glow(0.45 * halo), mix(rock, [0.75, 0.19, 0.05], halo * 0.8)];
    return [v, gloss(0.42 + 0.4 * chip), rock];
  },
  /** Broken rock, one tone, light chipped edges, no seams all around: the dark plates of ashen, slate of ridge. */
  stone: (s, t) => {
    const v = voronoi(s + 0.05 * fbm(s, t, 5, 3, 104), t, 3, 101);
    const gap = v.d2 - v.d1;
    const grain = fbm(s, t, 18, 4, 102);
    const slab = fbm(s, t, 4, 3, 106);
    const vein = Math.abs(fbm(s, t, 5, 4, 103) - 0.5);
    const chip = c01((fbm(s, t, 9, 3, 107) - 0.42) * 6);
    return [
      0.52 +
        0.1 * (v.id - 0.5) +
        0.3 * (grain - 0.5) +
        0.26 * (slab - 0.5) -
        0.13 * c01(1 - gap * 26) * chip +
        0.12 * c01(1 - Math.abs(gap - 0.07) * 20) * chip +
        0.13 * c01(1 - vein * 40),
      gloss(0.5),
    ];
  },
  /** Fish scales, points down: large, light belly, a dark edge below, the cloth colour is seen between them only as shadow. */
  scales: (s, t) => {
    const n = 5;
    const m = 6;
    const y = t * m;
    let out = [0.2, matte];
    // The upper row lies over the lower one.
    for (let k = 0; k <= 1; k += 1) {
      const row = Math.floor(y) + k;
      const x = s * n + (((row % 2) + 2) % 2 === 0 ? 0 : 0.5);
      const fx = (x - Math.floor(x) - 0.5) * 2;
      const fy = y - row;
      const d = fy + 0.72 - 0.62 * Math.abs(fx) ** 2.4;
      if (d < 0) continue;
      const id = noise(Math.floor(x) * 3.7, row * 5.3, 64, 51);
      const line = c01(1 - d / 0.075);
      const rim = c01(1 - Math.abs(d - 0.16) / 0.08);
      const under = c01((d - 0.75) * 2.2);
      out = [
        0.62 +
          0.14 * (id - 0.5) +
          0.1 * (1 - Math.abs(fx)) +
          0.2 * rim -
          0.32 * line -
          0.24 * under +
          0.08 * (fbm(s, t, 24, 2, 52) - 0.5),
        line > 0.4 ? matte : gloss(0.75 + 0.2 * rim - 0.4 * under),
      ];
    }
    return out;
  },
  /** Blue steel of the beacon: worn, brushed, a thin engraved line pattern of tongues that comes and goes. */
  engraved: (s, t) => {
    const cloud = fbm(s, t, 4, 4, 191);
    const wear = c01((fbm(s, t, 9, 4, 192) - 0.58) * 6);
    const spot = c01((fbm(s, t, 22, 3, 193) - 0.64) * 8);
    const x = s * 4;
    const y = t * 3;
    const f = ((x % 1) + 1) % 1;
    const curl = Math.abs(
      ((y + 0.42 * Math.sin(f * Math.PI) + 0.1 * Math.sin(f * 4 * Math.PI)) % 1) - 0.5,
    );
    const line = c01(1 - Math.abs(curl - 0.12) / 0.028) * c01((fbm(s, t, 3, 2, 194) - 0.42) * 6);
    return [
      0.62 +
        0.3 * (cloud - 0.5) +
        0.13 * wear -
        0.05 * spot -
        0.1 * line +
        0.05 * (fbm(s, t * 0.2, 60, 2, 195) - 0.5),
      gloss(0.62 + 0.25 * wear - 0.3 * spot),
    ];
  },
  /** A cape: long soft folds that open towards the hem (t = 0), a seam down the middle, dirt at the hem. */
  drape: (s, t) => {
    const open = 0.35 + 0.65 * (1 - t);
    const w = s + 0.03 * (fbm(s, t * 0.5, 4, 3, 201) - 0.5);
    const fold = Math.cos(w * 5 * 2 * Math.PI) * 0.6 + Math.cos(w * 8 * 2 * Math.PI + 1.3) * 0.4;
    const weave = 0.03 * Math.sin(s * 300) * Math.sin(t * 300);
    const seam = c01(1 - Math.abs(s - 0.5) / 0.008);
    const dirt = c01((0.16 - t) * 6) * fbm(s, t, 12, 3, 202);
    return [
      0.56 +
        0.2 * open * fold +
        0.14 * (fbm(s, t, 9, 4, 203) - 0.5) +
        weave -
        0.12 * seam -
        0.16 * dirt +
        0.05 * t,
      matte,
    ];
  },
  cape_beacon: (s, t) => {
    const v = cloak(s, t);
    const ground = grey(v, mix([0.125, 0.17, 0.33], [0.17, 0.24, 0.45], fbm(s, t, 5, 3, 211)));
    const gold = (k) => grey(v * stitch(s, t) * k, [0.8, 0.56, 0.2]);
    const side = Math.min(s, 1 - s);
    const sign = sewn(FLAME, (s - 0.5) * 1.55, (t - 0.6) * 2.4, 0.045);
    if (sign === 1) return [v, gloss(0.35), gold(1.12)];
    if (sign === 0) return [v, matte, grey(0.55, ground)];
    // A row of small flames over the hem, two borders: a broad one and a thin one.
    const x = s * 7;
    const small = sewn(FLAME, ((((x % 1) + 1) % 1) - 0.5) * 1.35, (t - 0.115) * 10.5, 0.02);
    if (t > 0.055 && t < 0.18 && side > 0.06 && small === 1) return [v, gloss(0.3), gold(0.95)];
    if (t < 0.035 || side < 0.03) return [v, gloss(0.35), gold(1)];
    if (Math.abs(t - 0.048) < 0.005 || Math.abs(side - 0.05) < 0.007)
      return [v, gloss(0.3), gold(0.75)];
    return [v, matte, ground];
  },
  cape_highland: (s, t) => {
    const v = cloak(s, t);
    const ground = grey(v, mix([0.34, 0.09, 0.085], [0.45, 0.13, 0.11], fbm(s, t, 5, 3, 221)));
    const wool = (k) => grey(v * stitch(s, t) * k, [0.82, 0.74, 0.6]);
    const sign = sewn(PEAK, (s - 0.5) * 1.75, (t - 0.62) * 2.5, 0.04);
    if (sign === 1) return [v, matte, wool(1)];
    if (sign === 0) return [v, matte, grey(0.5, ground)];
    const zig = 0.09 + 0.05 * wave(s * 9);
    const zig2 = 0.135 + 0.05 * wave(s * 9);
    if (t < 0.035 || Math.abs(t - zig) < 0.0075 || Math.abs(t - 0.2) < 0.006)
      return [v, matte, wool(0.9)];
    if (Math.abs(t - zig2) < 0.005) return [v, matte, wool(0.7)];
    return [v, matte, ground];
  },
  cape_ashen: (s, t) => {
    const v = cloak(s, t);
    const burn = 0.07 + 0.12 * fbm(s, t, 9, 4, 231);
    const ash = grey(
      v * (0.55 + 0.45 * c01((t - burn) * 5)),
      mix([0.17, 0.15, 0.155], [0.27, 0.23, 0.225], fbm(s, t, 6, 4, 232)),
    );
    const line = c01(1 - t / (0.02 + 0.05 * burn * 4 * fbm(s, t, 12, 2, 235)));
    const spark = c01((fbm(s, t, 26, 2, 233) - 0.71) * 12) * c01(1 - (t - 0.05) / 0.22);
    const fire = Math.max(line * c01((fbm(s, t, 8, 2, 234) - 0.36) * 5), spark);
    if (fire > 0.15)
      return [1, glow(0.4 + 0.6 * fire), mix([0.72, 0.16, 0.03], [1, 0.66, 0.2], fire ** 1.6)];
    return [v, matte, ash];
  },
  cape_glade: (s, t) => {
    const v = cloak(s, t);
    const x = Math.abs(s - 0.5) * 2;
    const rib = c01(1 - x / 0.05);
    const veins = c01((wave((t + x * 0.3) * 5.5) - 0.9) * 12) * c01((0.92 - x) * 8);
    const autumn = c01((fbm(s, t, 4, 3, 241) - 0.52) * 4) * c01(1.1 - t * 1.4);
    const ground = grey(
      v,
      mix(
        mix([0.2, 0.27, 0.11], [0.28, 0.36, 0.15], fbm(s, t, 7, 4, 242)),
        [0.45, 0.3, 0.12],
        autumn * 0.75,
      ),
    );
    const thread = Math.max(rib, 0.8 * veins);
    if (t < 0.03) return [v, matte, grey(v, [0.42, 0.26, 0.12])];
    return [v, matte, mix(ground, grey(v, [0.55, 0.55, 0.25]), thread * 0.75)];
  },
  /** Fur from the root (t = 0) to the tip: many fine soft locks, little contrast inside a lock. */
  fur: (s, t) => {
    const sway =
      0.035 * Math.sin(t * 6 + 9 * noise(s * 9, t, 9, 93)) + 0.02 * noise(s * 30, t * 5, 30, 94);
    const strand = noise(mod1(s + sway) * 96, t * 4, 96, 91);
    const lock = noise(mod1(s + sway * 1.5) * 26, t * 3.2, 26, 92);
    const patch = fbm(s, t, 4, 3, 95);
    return [
      0.52 + 0.1 * t + 0.16 * (strand - 0.5) + 0.2 * (lock - 0.5) + 0.12 * (patch - 0.5),
      matte,
    ];
  },
  /** One leaf, stem at t = 0, tip at t = 1: midrib, side veins, darker between them. */
  leaf: (s, t) => {
    const x = Math.abs(s - 0.5) * 2;
    const rib = c01(1 - x / 0.07);
    const v = wave((t - x * 0.32) * 6.5);
    const vein = c01((v - 0.86) * 8) * c01(1.1 - x);
    const tone = fbm(s, t, 7, 4, 131);
    const rim = c01((x - 0.86) * 7);
    return [
      0.5 +
        0.28 * (tone - 0.5) +
        0.1 * t +
        0.22 * Math.max(rib, 0.6 * vein) +
        0.13 * rim -
        0.06 * c01(1 - v * 2),
      gloss(0.06),
    ];
  },
  /** Horn and claw: rings close to the root (t = 0), smooth and lighter at the tip. */
  horn: (s, t) => {
    const ring = wave(t * 9 + 0.12 * (noise(s * 4, t * 4, 4, 141) - 0.5));
    const grain = noise(s * 26, t * 5, 26, 142);
    return [
      0.5 + 0.22 * t + 0.2 * (ring - 0.5) * (1 - t * 0.8) + 0.14 * (grain - 0.5),
      gloss(0.28 + 0.25 * t),
    ];
  },
  /** Twisted rope, tiles along t. */
  rope: (s, t) => {
    const v = wave(s * 1 + t * 4);
    return [0.36 + 0.42 * c01(v * 1.4) + 0.12 * (noise(s * 16, t * 32, 32, 151) - 0.5), matte];
  },
  /** Embroidered border, tiles along s: light thread on a dark ground (raw, the zone gives the thread colour). */
  hem: (s, t) => {
    const x = s * 8;
    const peak = Math.abs(t - (0.24 + 0.5 * wave(x))) < 0.075;
    const inner = Math.abs(t - (0.05 + 0.42 * wave(x))) < 0.045 && t > 0.14;
    const border = t < 0.1 || t > 0.9;
    const dot = Math.hypot((((x % 1) + 1) % 1) - 0.5, (t - 0.68) * 0.9) < 0.1;
    const stitch = 0.1 * Math.sin((s * 90 + t * 12) * 2 * Math.PI);
    return peak || inner || border || dot
      ? [0.84 + stitch, gloss(0.35)]
      : [0.2 + 0.1 * fbm(s, t, 20, 2, 161), matte];
  },
  /** Pure fire: eye slits, embers. */
  ember: (s, t) => {
    const n = fbm(s, t, 4, 3, 171);
    return [0.8 + 0.4 * (n - 0.5), glow(0.95)];
  },
  /** Fired enamel: smooth, deep, a few crazing lines. */
  enamel: (s, t) => {
    const cloud = fbm(s, t, 4, 3, 181);
    const craze = Math.abs(fbm(s, t, 8, 3, 182) - 0.5) < 0.006 ? 0.09 : 0;
    return [0.62 + 0.24 * (cloud - 0.5) + craze, gloss(0.72)];
  },
};
function mod1(x) {
  return ((x % 1) + 1) % 1;
}
