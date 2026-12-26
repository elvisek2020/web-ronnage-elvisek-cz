/**
 * KEEPER (level 20, epic): the robe of the last keeper of Černá Hláska, after the draft „Hlídač majáku“ the owner chose. Midnight cloth in long
 * points, two turquoise lines along every hem, blades of slate steel from the belt, lames on the right shoulder and a cape over the left one,
 * held by the flame of the lighthouse. Neutral cells only; the lines are the cell `ember` in the family's own colour.
 */
import { boss, restOn } from '../boss.js';
import { band, DIAMOND } from '../lines.js';
import { emblem } from '../warden/helpers.js';
import { backCloth } from '../../lib/cloth.js';
import {
  belt,
  BELT_SKIN,
  bodice,
  collar,
  cosd,
  cowl,
  curve,
  foreSleeve,
  hood,
  legCloth,
  lerp,
  mageCharts,
  mantleSkin,
  panel,
  plate,
  shape,
  skirt,
  skirtOut,
  sleeve,
  smooth,
  Soup,
  tent,
  underside,
} from './helpers.js';
import { boots, gloves, trousers } from './parts.js';

const palette = {
  inside: '#262f4c',
  cloth: '#232b47',
  cloth2: '#1b2239',
  light: '#2b3659',
  shirt: '#20273f',
  lining: '#222a44',
  leather: '#262a38',
  glove: '#222a48',
  dark: '#1b2036',
  strap: '#2a2f3f',
  trousers: '#232b45',
  steel: '#4e5668',
  deep: '#373f50',
  trim: '#6f7a90',
  metal: '#6f7a90',
  line: '#00909f',
};
const LINE = { w: 0.008, h: 0.003, zone: 'line', cell: 'ember' };
const HEM = { ...LINE, w: 0.013 };
const RIM = { w: 0.006, h: 0.003, zone: 'trim' };
const FACET = { cell: 'steel', scale: 0.42, crease: 12 };
/** A glowing line or sign laid on finished cloth. */
const lit = (kit, o) =>
  emblem(kit, {
    zone: 'line',
    cell: 'ember',
    scale: 99,
    gap: 0.006,
    high: 0.003,
    rim: 0.8,
    max: 0.05,
    ...o,
  });

async function chest(kit) {
  const { y, both, charts } = kit;
  const { cape, skirt: around } = mageCharts(kit);
  const { tight, drape } = await bodice(kit, { cell: 'silk' });
  const out = new Soup().add(drape);
  const base = 0.09;
  // Long points all around the hem: 10 of them, one in front under the tabard.
  const points = 10;
  const tip = (a) => tent(((((a / 360) * points + 0.5) % 1) + 1) % 1);
  const robe = {
    hem: (a) => base + 0.075 - 0.075 * tip(a) + 0.05 * Math.max(0, -cosd(a)),
    flare: 0.17,
    power: 1.3,
    count: points,
    depth: 0.028,
  };
  const lines = Array.from({ length: points * 4 - 1 }, (_, i) => (i + 1) / (points * 4));
  out.add(underside(kit, robe));
  const V = (m) => m / (y.waist - base);
  out.add(
    skirt(kit, {
      ...robe,
      uLines: lines,
      nu: points * 4,
      shadeBy: 0.38,
      rows: [
        { to: V(0.018), zone: 'line', cell: 'ember', nv: 1, scale: 99 },
        { to: V(0.048), zone: 'cloth2', cell: 'silk', nv: 1 },
        { to: V(0.057), zone: 'line', cell: 'ember', nv: 1, scale: 99 },
        { zone: 'cloth', cell: 'silk', nv: 5 },
      ],
    }),
  );
  // Tabard: lit borders, a line down the middle and the open rhomb.
  const tabard = panel(kit, {
    at: 0,
    width: (v) => lerp(0.23, 0.17, v),
    top: y.waist,
    hem: 0.32,
    base,
    tip: (u) => 0.17 * tent(u),
    flare: 0.17,
    power: 1.3,
    gap: 0.052,
    uLines: [0.25, 0.5, 0.75],
    nv: 7,
    zone: 'light',
    cell: 'silk',
    edge: { bottom: HEM, left: { ...LINE, w: 0.01 }, right: { ...LINE, w: 0.01 } },
    skin: legCloth(kit, { blend: 0.15, spread: 0.2 }),
  });
  out.add(tabard);
  const mid = lerp(0.27, y.waist, 0.5);
  // Signs are dropped onto the cloth from just before it: the chart has to stand off like the robe.
  const off = skirtOut(kit, { flare: 0.17, power: 1.3, base });
  // A hair beside the middle: a point exactly on the seam of two triangles of the cloth finds neither of them.
  const at = (h) => [0.07, h];
  const front = { chart: shape(around, (r, a, h) => r + off(h, a)), at: at(mid), on: tabard };
  out.add(
    lit(kit, {
      ...front,
      outline: band(
        [
          [0, y.waist - 0.05 - mid],
          [0, -0.07],
        ],
        0.008,
      ),
    }),
  );
  out.add(
    lit(kit, {
      ...front,
      at: at(mid - 0.14),
      outline: DIAMOND.outer,
      holes: [DIAMOND.inner],
      size: 0.066,
      max: 0.022,
      gap: 0.008,
    }),
  );
  out.add(
    lit(kit, {
      max: 0.022,
      gap: 0.008,
      ...front,
      at: at(mid - 0.14),
      outline: band(
        [
          [0, -0.066],
          [0, -0.2],
        ],
        0.008,
      ),
    }),
  );
  // Two blades of steel on each side from the belt down.
  for (const [at, wide, hem, gap, zone] of [
    [62, 0.17, 0.62, 0.05, 'deep'],
    [36, 0.13, 0.47, 0.06, 'steel'],
  ])
    out.add(
      both(
        panel(kit, {
          at,
          width: (v) => lerp(wide, wide * 0.72, v),
          top: y.waist - 0.01,
          hem: hem + 0.17,
          base,
          tip: (u) => 0.17 * tent(u, 0.35),
          flare: 0.17,
          power: 1.3,
          gap,
          uLines: [0.35, 0.7],
          nv: 4,
          ...FACET,
          relief: (u) => 0.012 * tent(u, 0.35),
          thick: 0.008,
          zone,
          edge: { bottom: LINE, left: RIM, right: RIM },
          skin: legCloth(kit),
        }),
      ),
    );
  // Bodice: two lit seams from the shoulders to the belt.
  const seam = plate(kit, {
    chart: charts.torso,
    a: [(v) => -lerp(15, 30, v), (v) => lerp(15, 30, v)],
    h: [y.waist, y.shoulder],
    nu: 4,
    nv: 4,
    gap: 0.021,
    zone: 'cloth2',
    cell: 'silk',
    edge: { left: LINE, right: LINE },
    wall: ['left', 'right'],
    skin: 'near',
  });
  out.add(seam);
  out.add(
    lit(kit, {
      chart: charts.torso,
      at: [0, y.belly],
      on: seam,
      outline: band(
        [
          [0, -0.08],
          [0, 0.09],
        ],
        0.007,
      ),
    }),
  );

  // Cape: closed ring over both shoulders, short over the right one, long behind and over the left.
  const long = curve([
    [0, 18],
    [30, 2],
    [62, -20],
    [95, -26],
    [140, -34],
    [175, -24],
    [215, 4],
    [262, 34],
    [300, 44],
    [335, 34],
    [360, 18],
  ]);
  const ring = 24;
  const cloak = plate(kit, {
    chart: cape,
    closed: true,
    a: [0, 360],
    h: [(u) => long(u * 360), 62],
    uLines: Array.from({ length: ring - 1 }, (_, i) => (i + 1) / ring),
    nv: 4,
    gap: 0.036,
    relief: (u, v) =>
      0.018 * (1 - v) ** 1.4 +
      0.008 * (1 - v) * Math.cos(u * 16 * Math.PI) +
      0.03 * Math.max(0, -cosd(u * 360)) +
      // Over the wide sleeve of the left arm, which would come through it.
      0.06 * Math.max(0, cosd(u * 360 - 108)) ** 3 * (1 - v) ** 0.7,
    thick: 0.007,
    crease: 40,
    zone: 'light',
    cell: 'silk',
    scale: 0.7,
    lining: 'lining',
    edge: { bottom: { ...LINE, w: 0.012 } },
    skin: mantleSkin(kit, { arm: 0.72 }),
    wall: ['bottom'],
    shade: (u, v) => lerp(1.12, 0.88, v),
  });
  // Nothing may take a part of it away where it touches the sleeve.
  out.add(cloak.stay());
  out.add(
    boss(kit, {
      at: restOn(kit, out, charts.torso, {
        a: -30,
        h: y.chest + 0.092,
        r: 0.036,
        tilt: 0.3,
        off: 0.008,
      }),
      r: 0.043,
      skin: { spine_03: 0.75, clavicle_r: 0.25 },
    }),
  );

  // Long cape behind, one deep point.
  const back = {
    ...around,
    r: (a, h) => Math.max(around.r(a, h), charts.torso.r(a, Math.min(h, y.shoulder)) + 0.004),
  };
  const sway = legCloth(kit);
  const high = backCloth(kit, { sway: 0.3 });
  out.add(
    plate(kit, {
      chart: back,
      a: [(v) => 180 - lerp(58, 46, v), (v) => 180 + lerp(50, 44, v)],
      h: [(u) => 0.36 - 0.13 * tent(u, 0.42), y.shoulder],
      uLines: [0.14, 0.28, 0.42, 0.57, 0.71, 0.86],
      nv: 7,
      gap: 0.04,
      flare: (u, v, a, h) =>
        0.045 * smooth(y.belly + 0.06, y.waist, h) +
        0.2 * Math.min(Math.max((y.waist + 0.1 - h) / (y.waist - 0.1), 0), 1) ** 1.2 +
        0.013 * (1 - v) * Math.cos(u * 6 * Math.PI),
      thick: 0.006,
      crease: 45,
      zone: 'light',
      cell: 'silk',
      scale: 0.9,
      lining: 'lining',
      skin: (p) => {
        const w = smooth(y.waist + 0.06, y.hip - 0.05, p.y);
        const o = {};
        for (const [m, k] of [
          [high(p), 1 - w],
          [sway(p), w],
        ])
          for (const [j, x] of Object.entries(m)) o[j] = (o[j] ?? 0) + x * k;
        return o;
      },
      edge: {
        bottom: { ...HEM, w: 0.018 },
        left: { ...LINE, w: 0.011 },
        right: { ...LINE, w: 0.011 },
      },
      wall: ['bottom', 'left', 'right'],
    }),
  );

  // Right shoulder: four lames of steel out of the cape.
  const s = kit.at('upperarm_l');
  const b = kit.big;
  const ball = kit.dome([s.x, s.y - 0.035, s.z + 0.004], {
    x: 0.108 * b,
    up: 0.112 * b,
    down: 0.18 * b,
    front: 0.118 * b,
    back: 0.114 * b,
  });
  const lames = new Soup();
  [
    [[8, 74], [-34, 214], 0.05, 0.5],
    [[-16, 18], [-24, 204], 0.038, 0.66],
    [[-40, -6], [-14, 194], 0.026, 0.82],
  ].forEach(([e, a, gap, hold], k) =>
    lames.add(
      plate(kit, {
        chart: ball,
        a,
        h: [(u) => e[0] - 17 * tent(u), (u) => e[1] - (k ? 5 * tent(u) : 0)],
        uLines: [0.2, 0.36, 0.5, 0.64, 0.8],
        nv: k ? 1 : 2,
        gap,
        relief: (u, v) => 0.034 * tent(u) * (1 - 0.6 * v) + 0.028 * (1 - v) ** 1.5,
        thick: 0.009,
        ...FACET,
        zone: k === 1 ? 'deep' : 'steel',
        edge: { bottom: LINE },
        lining: k === 2 || k === 0 ? 'lining' : undefined,
        skin: { clavicle_l: (1 - hold) * 0.8, spine_03: (1 - hold) * 0.2, upperarm_l: hold },
        wall: ['bottom', 'left', 'right'],
      }),
    ),
  );
  out.add(kit.mirror(lames));

  // Wide sleeves with the two lines, a tight sleeve under them.
  const sleeves = new Soup();
  const wide = sleeve(kit, {
    from: 0.05,
    to: 0.86,
    bell: 0.082,
    drop: 0.13,
    start: 0.33,
    nu: 12,
    folds: 0.01,
    rows: [
      { to: 0.03, zone: 'line', cell: 'ember', nv: 1, scale: 99 },
      { to: 0.075, zone: 'cloth2', cell: 'silk', nv: 1 },
      { to: 0.092, zone: 'line', cell: 'ember', nv: 1, scale: 99 },
      { zone: 'cloth', cell: 'silk', nv: 6, scale: 0.6 },
    ],
  });
  // The cape lies on them only as long as the arm hangs.
  sleeves.add(wide.stay());
  sleeves.add(foreSleeve(kit, { from: 0.6, to: 0.97, zone: 'light', cell: 'silk', edge: LINE }));
  out.add(both(sleeves));
  out.add(
    collar(kit, {
      height: 0.055,
      flare: 0.026,
      open: 76,
      zone: 'light',
      cell: 'silk',
      edge: LINE,
      back: 0.55,
    }),
  );

  // Belt: a steel band that ends in a point below the waist.
  out.add(belt(kit, { width: 0.05, gap: 0.068, zone: 'deep', cell: 'steel', edge: RIM, nu: 16 }));
  out.add(
    emblem(kit, {
      chart: around,
      at: [0, y.waist - 0.006],
      outline: [
        [0, -0.8],
        [0.45, -0.25],
        [1.1, 0.1],
        [1.1, 0.5],
        [0.4, 0.32],
        [0, 0.16],
        [-0.4, 0.32],
        [-1.1, 0.5],
        [-1.1, 0.1],
        [-0.45, -0.25],
      ],
      size: 0.075,
      gap: 0.076,
      high: 0.012,
      rim: 0.5,
      max: 0.07,
      zone: 'trim',
      cell: 'steel',
      skin: BELT_SKIN,
    }),
  );
  return kit.cull(tight, out).add(out);
}

function head(kit) {
  const cap = hood(kit, {
    cell: 'silk',
    zone: 'cloth',
    peak: 0.042,
    tail: 0.085,
    lean: 0.044,
    edge: { ...LINE, w: 0.013, h: 0.005 },
  });
  const out = new Soup().add(cap);
  // The keel of the hood from the brow to the peak behind, and the mark over the brow.
  const skin = { Head: 1 };
  out.add(
    plate(kit, {
      chart: cap.chart,
      map: (u, v) => {
        const [, h] = cap.map(0.5, 0);
        return [lerp(-2.6, 2.6, u) * (1 - 0.4 * v), lerp(h - 0.016, -0.05, v)];
      },
      nu: 2,
      nv: 5,
      gap: 0.0045,
      relief: (u) => 0.004 * tent(u),
      thick: 0.003,
      zone: 'line',
      cell: 'ember',
      scale: 99,
      skin,
      crease: 20,
      wall: false,
    }),
  );
  out.add(
    cowl(kit, {
      cell: 'silk',
      zone: 'light',
      low: (a) => 50 - 9 * Math.max(0, cosd(a)) ** 3 - 8 * Math.max(0, -cosd(a)) ** 2,
      gap: 0.05,
      edge: { ...LINE, w: 0.012 },
      rolls: 1.6,
      depth: 0.012,
      nv: 4,
    }),
  );
  return out;
}

/** The scales of the trousers' icon: three lames on the outer thigh and a cop on the knee, seen only under a short coat. */
async function legs(kit) {
  const base = await trousers(kit, { triangles: 440, whole: true });
  const T = kit.len.thigh;
  const own = new Soup();
  for (let k = 2; k >= 0; k -= 1)
    own.add(
      plate(kit, {
        chart: kit.charts.thigh,
        a: [0 + 4 * k, 150 - 6 * k],
        h: [T * (0.16 + 0.19 * k), (u) => T * (0.38 + 0.19 * k) + 0.04 * tent(u, 0.45)],
        uLines: [0.45],
        nv: 1,
        gap: 0.024 - 0.004 * k,
        relief: (u) => 0.012 * tent(u, 0.45),
        thick: 0.008,
        ...FACET,
        zone: k % 2 ? 'deep' : 'steel',
        edge: { top: LINE },
        skin: { thigh_l: 1 },
        wall: ['top', 'left', 'right'],
      }),
    );
  const at = kit.at('calf_l');
  own.add(
    plate(kit, {
      chart: kit.dome([at.x + 0.004, at.y + 0.002, at.z + 0.004], {
        x: 0.074,
        up: 0.08,
        down: 0.085,
        front: 0.076,
        back: 0.07,
      }),
      a: [-62, 88],
      h: [(u) => -22 - 30 * tent(u), (u) => 20 + 34 * tent(u)],
      uLines: [0.25, 0.5, 0.75],
      nv: 2,
      gap: 0.013,
      relief: (u, v) => 0.026 * tent(u) * tent(v),
      thick: 0.008,
      ...FACET,
      zone: 'steel',
      edge: { bottom: LINE },
      skin: { thigh_l: 0.5, calf_l: 0.5 },
    }),
  );
  // The cloth stays whole: past the edge of a lame one looks under it.
  return base.stay().add(kit.both(own));
}

const guard = (kit, { chart, h: [from, to], a, half, gap, zone, skin, point = 0.03 }) =>
  plate(kit, {
    chart,
    a: [(v) => a - half + 10 * v, (v) => a + half - 10 * v],
    h: [(u) => from - point * tent(u), (u) => to + point * 0.8 * tent(u)],
    uLines: [0.25, 0.5, 0.75],
    nv: 1,
    gap,
    flare: (u, v) => 0.012 * (1 - v),
    relief: (u) => 0.013 * tent(u),
    thick: 0.008,
    ...FACET,
    zone,
    edge: { top: LINE, bottom: RIM, left: RIM, right: RIM },
    skin,
  });
const hands = (kit) =>
  gloves(kit, {
    cuff: [0.4, 1],
    flare: 0.016,
    edge: LINE,
    wrap: [],
    triangles: 200,
    extra: (L) =>
      new Soup()
        .add(
          guard(kit, {
            chart: kit.charts.forearm,
            h: [L * 0.62, L * 0.98],
            a: 90,
            half: 50,
            gap: 0.021,
            zone: 'deep',
            skin: { lowerarm_l: 1 },
          }),
        )
        .add(
          guard(kit, {
            chart: kit.charts.forearm,
            h: [L * 0.4, L * 0.76],
            a: 90,
            half: 54,
            gap: 0.029,
            zone: 'steel',
            skin: { lowerarm_l: 1 },
          }),
        ),
  });
const feet = (kit) =>
  boots(kit, {
    zone: 'glove',
    cuff: [0.2, 0.44],
    cuffZone: 'cloth2',
    edge: LINE,
    topEdge: RIM,
    triangles: 200,
    extra: (S) =>
      new Soup()
        .add(
          guard(kit, {
            chart: kit.charts.shin,
            h: [S * 0.5, S * 0.86],
            a: 8,
            half: 62,
            gap: 0.03,
            zone: 'deep',
            skin: { calf_l: 1 },
          }),
        )
        .add(
          guard(kit, {
            chart: kit.charts.shin,
            h: [S * 0.18, S * 0.62],
            a: 8,
            half: 66,
            gap: 0.048,
            zone: 'steel',
            skin: { calf_l: 1 },
            point: 0.045,
          }),
        ),
  });

export default {
  family: 'keeper',
  palette,
  async build(kit) {
    return {
      head: { soup: head(kit), hair: 'hood' },
      chest: { soup: await chest(kit), cover: 0.23 },
      legs: { soup: await legs(kit) },
      hands: { soup: await hands(kit) },
      feet: { soup: await feet(kit) },
    };
  },
};
