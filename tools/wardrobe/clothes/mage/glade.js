/**
 * GLADE (level 8, rare): the forest keeper's robe. Plain moss-green cloth down to the ankles over a bark-brown under-robe, a leaf vine sewn along the
 * hem, a short over-tunic; leaves grow only on the shoulders, at the end of the hood and along the tunic, a few of them already gold and rust.
 */
import {
  bodice,
  belt,
  BELT_SKIN,
  clamp,
  cord,
  cosd,
  cowl,
  foreSleeve,
  gem,
  hood,
  leaf,
  legCloth,
  lerp,
  mageCharts,
  mantle,
  mantleSkin,
  hoodSkin,
  plate,
  skirt,
  sleeve,
  Soup,
  spot,
  underside,
  norm,
} from './helpers.js';
import { boots, gloves, laces, trousers } from './parts.js';

const palette = {
  inside: '#4d4433',
  cloth: '#4a5531',
  cloth2: '#5b6538',
  bark: '#5a4531',
  shirt: '#6b5638',
  leaf: '#66753a',
  leaf2: '#7b8445',
  leaf3: '#4f6031',
  gold: '#a88a3c',
  rust: '#94572f',
  lining: '#333b22',
  leather: '#5f422c',
  glove: '#6a4c33',
  dark: '#38281d',
  strap: '#5a3f2b',
  trousers: '#54432f',
  trim: '#7a5a34',
  rope: '#7d6140',
  copper: '#b06c3e',
  bronze: '#7a5236',
  metal: '#c47a45',
  gem: '#d98b4f',
  paint: '#c4c4c4',
};
const LACE = { w: 0.01, h: 0.003, zone: 'trim' };
const TONES = [
  'leaf',
  'leaf2',
  'leaf3',
  'leaf',
  'gold',
  'leaf3',
  'leaf2',
  'leaf',
  'rust',
  'leaf3',
  'leaf2',
];
const toneOf = (i) => TONES[i % TONES.length];
/** Copper clasp: a leaf-shaped plate with a stone. */
function clasp(kit, at, r, skin) {
  const out = gem(kit, { at, r, long: r * 3.4, deep: 0.45, zone: 'copper', skin, sides: 8 });
  return out.add(
    gem(kit, {
      at: { p: at.p.clone().addScaledVector(at.n, r * 0.35), n: at.n },
      r: r * 0.5,
      long: r * 1.5,
      deep: 0.6,
      zone: 'gem',
      skin,
    }),
  );
}
async function chest(kit) {
  const { y, both, charts } = kit;
  const { skirt: around, cape } = mageCharts(kit);
  const { tight, drape } = await bodice(kit, {});
  const out = new Soup().add(drape);
  const robe = {
    hem: (ang) => 0.115 + 0.065 * Math.max(0, -cosd(ang)),
    flare: 0.14,
    count: 9,
    depth: 0.036,
    phase: 0.4,
  };
  out.add(
    skirt(kit, {
      ...robe,
      nu: 30,
      hem: robe.hem,
      rows: [
        { to: 0.05, zone: 'bark', cell: 'linen', nv: 1 },
        { to: 0.19, zone: 'paint', cell: 'glade_hem', repeat: [5, 1], nv: 2 },
        { zone: 'cloth', cell: 'cloth', nv: 5, scale: 0.8 },
      ],
    }),
  );
  out.add(underside(kit, robe));
  // Over-tunic to the middle of the thigh, cut into leaf points, open in front.
  const n = 14;
  const point = (ang) => {
    const x = ((((ang % 360) + 360) % 360) / 360) * n;
    return 1 - Math.abs(2 * (x % 1) - 1);
  };
  const low = y.hip - 0.17;
  const flow = legCloth(kit);
  out.add(
    skirt(kit, {
      hem: (a) => low - 0.05 * point(a) - 0.03 * Math.max(0, -cosd(a)),
      a: [12, 348],
      uLines: Array.from({ length: n * 2 - 1 }, (_, i) => (i + 1) / (n * 2)),
      flare: 0.066,
      power: 1.2,
      count: n,
      depth: 0.012,
      phase: Math.PI,
      gap: 0.045,
      shadeBy: 0.16,
      side: { w: 0.012, h: 0.003, zone: 'trim' },
      rows: [{ zone: 'cloth2', cell: 'cloth', nv: 3, scale: 0.6 }],
    }),
  );
  // Small leaves hang from its points.
  for (let i = 0; i < n; i += 1) {
    const a = ((i + 0.5) / n) * 360;
    if (Math.abs(norm(a)) < 14) continue;
    out.add(
      leaf(kit, {
        chart: around,
        a,
        h: low - 0.024,
        long: 0.115 * (0.8 + 0.4 * kit.random()),
        wide: 0.03,
        gap: 0.052,
        zone: ['leaf2', 'leaf', 'leaf3', 'leaf', 'gold', 'leaf2', 'leaf3'][(i * 3) % 7],
        skin: flow,
        nv: 3,
        lift: 0.01,
        fold: 0.007,
        flare: () => 0.07,
      }),
    );
  }
  // Laced front with a braid.
  out.add(
    plate(kit, {
      chart: charts.torso,
      a: [-9, 9],
      h: [y.waist, y.shoulder - 0.01],
      nu: 2,
      nv: 4,
      gap: 0.018,
      zone: 'bark',
      cell: 'linen',
      edge: { left: LACE, right: LACE },
      wall: false,
      skin: 'near',
    }),
  );
  for (let k = 0; k < 4; k += 1) {
    const h = lerp(y.waist + 0.05, y.chest + 0.01, k / 3);
    const skin =
      h > y.belly + 0.06 ? { spine_03: 0.5, spine_02: 0.5 } : { spine_02: 0.5, spine_01: 0.5 };
    for (const s of [1, -1])
      out.add(
        cord(kit, {
          points: [
            spot(charts.torso, -9 * s, h - 0.018, 0.026).p,
            spot(charts.torso, 0, h, 0.031).p,
            spot(charts.torso, 9 * s, h + 0.018, 0.026).p,
          ],
          r: 0.0035,
          sides: 3,
          skin,
        }),
      );
  }
  // Shoulders: a short cloth cape, two rows of leaves on it, none on the chest and none on the back.
  const over = mantleSkin(kit, { arm: 0.75 });
  out.add(
    mantle(kit, {
      low: (a) => 12 + 16 * Math.max(0, cosd(a)) ** 2 + 8 * Math.max(0, -cosd(a)) ** 2,
      high: 68,
      gap: 0.02,
      nu: 26,
      nv: 3,
      zone: 'cloth2',
      edge: LACE,
      flare: 0.008,
    }),
  );
  let tone = 0;
  for (const { angles, root, long, wide, gap } of [
    { angles: [48, 70, 92, 114, 136], root: 26, long: 36, wide: 0.074, gap: 0.03 },
    { angles: [58, 80, 102, 124], root: 43, long: 32, wide: 0.07, gap: 0.038 },
    { angles: [68, 91, 114], root: 57, long: 26, wide: 0.062, gap: 0.045 },
  ])
    for (const a of angles)
      for (const s of [1, -1]) {
        tone += 1;
        out.add(
          leaf(kit, {
            chart: cape,
            a: a * s,
            h: root + 3 * kit.random(),
            long: long * (0.88 + 0.24 * kit.random()),
            wide,
            gap: gap + 0.004 * (tone % 2),
            bend: 5 * (kit.random() - 0.5),
            zone: toneOf(tone),
            skin: over,
            nv: 4,
            lift: 0.02,
            fold: 0.008,
          }),
        );
      }
  const arm = new Soup();
  arm.add(
    sleeve(kit, {
      from: 0.05,
      to: 0.84,
      bell: 0.065,
      drop: 0.1,
      start: 0.36,
      nu: 12,
      folds: 0.006,
      rows: [
        { to: 0.18, zone: 'paint', cell: 'glade_hem', repeat: [2, 1], nv: 1 },
        { nv: 6, scale: 0.6 },
      ],
      hem: LACE,
    }),
  );
  arm.add(
    foreSleeve(kit, {
      from: 0.6,
      to: 0.98,
      cell: 'linen',
      zone: 'bark',
      edge: { w: 0.012, h: 0.003, zone: 'trim' },
    }),
  );
  out.add(both(arm));
  out.add(
    belt(kit, {
      width: 0.05,
      gap: 0.052,
      zone: 'leather',
      edge: { w: 0.007, h: 0.003, zone: 'dark' },
    }),
  );
  out.add(clasp(kit, spot(around, 0, y.waist - 0.005, 0.064), 0.026, BELT_SKIN));
  return kit.cull(tight, out).add(out);
}
function head(kit) {
  const { cape } = mageCharts(kit);
  const cap = hood(kit, {
    peak: 0.034,
    tail: 0.075,
    lean: 0.036,
    edge: { w: 0.013, h: 0.004, zone: 'trim' },
  });
  const out = new Soup().add(cap);
  const skin = { Head: 1 };
  // Wreath: leaves along the brow, swept back.
  for (const [i, u] of [0.3, 0.37, 0.44, 0.56, 0.63, 0.7].entries()) {
    const [a, h] = cap.map(u, 0);
    const chart = cap.chart;
    out.add(
      plate(kit, {
        chart,
        nu: 2,
        nv: 4,
        gap: 0.008,
        thick: 0.003,
        crease: 20,
        zone: ['leaf2', 'leaf', 'gold', 'leaf', 'leaf2', 'leaf3'][i],
        cell: 'leaf',
        fit: true,
        skin,
        wall: false,
        map: (s, t) => [
          a +
            norm(a) * 0.1 * t +
            ((s - 0.5) * 0.034 * Math.sin(Math.PI * (0.12 + 0.88 * t) ** 0.8) ** 0.75) /
              0.12 /
              (Math.PI / 180),
          h - 0.008 - 0.055 * t,
        ],
        relief: (s, t) => 0.012 * t + 0.004 * (1 - Math.abs(2 * s - 1)),
        shade: (s, t) => lerp(0.85, 1.15, t),
      }),
    );
  }
  const top = cap.map(0.5, 0);
  out.add(clasp(kit, spot(cap.chart, top[0], top[1] - 0.012, 0.012), 0.013, skin));
  out.add(
    cowl(kit, {
      low: (a) => 42 - 9 * Math.max(0, cosd(a)) ** 2,
      gap: 0.045,
      edge: LACE,
      rolls: 2.4,
    }),
  );
  // Small leaves along the end of the hood, the big clasp in front.
  const under = hoodSkin(kit);
  for (let i = 0; i < 16; i += 1) {
    const a = ((i + 0.5) / 16) * 360;
    const end = 42 - 9 * Math.max(0, cosd(a)) ** 2;
    out.add(
      leaf(kit, {
        chart: cape,
        a,
        h: end + 5,
        long: 19 + 4 * kit.random(),
        wide: 0.062,
        gap: 0.05,
        zone: toneOf(i * 2 + 1),
        skin: under,
        nv: 3,
        lift: 0.014,
        fold: 0.007,
      }),
    );
  }
  out.add(clasp(kit, spot(cape, 0, 33, 0.076), 0.022, { spine_03: 0.8, neck_01: 0.2 }));
  return out;
}
async function legs(kit) {
  const { charts, len, both } = kit;
  const base = await trousers(kit);
  const own = new Soup();
  const T = len.thigh;
  own.add(
    leaf(kit, {
      chart: charts.thigh,
      a: 14,
      h: T * 0.78,
      long: -T * 0.34,
      wide: 0.115,
      gap: 0.02,
      zone: 'dark',
      cell: 'leather',
      skin: { thigh_l: 0.5, calf_l: 0.5 },
      saw: 0,
      nv: 5,
      lift: 0.004,
      fold: 0.016,
      shape: (v) => Math.sin(Math.PI * clamp(0.04 + 0.92 * v)) ** 0.8,
      edge: {
        left: { w: 0.008, h: 0.003, zone: 'trim' },
        right: { w: 0.008, h: 0.003, zone: 'trim' },
      },
    }),
  );
  own.add(
    clasp(kit, spot(charts.thigh, 14, T * 0.95, 0.045), 0.014, { thigh_l: 0.5, calf_l: 0.5 }),
  );
  own.add(
    laces(kit, {
      chart: charts.thigh,
      h: [T * 0.3, T * 0.66],
      turns: 1,
      gap: 0.018,
      skin: { thigh_l: 1 },
    }),
  );
  return base.add(both(own));
}
const hands = async (kit) =>
  gloves(kit, {
    cuff: [0.5, 1],
    flare: 0.01,
    edge: LACE,
    wrap: [0.94],
    extra: (L) => {
      const { charts, len } = kit;
      const own = new Soup();
      for (const [a, z, l] of [
        [45, 'leaf', 0.4],
        [135, 'leaf3', 0.4],
        [90, 'leaf2', 0.56],
      ])
        own.add(
          leaf(kit, {
            chart: charts.forearm,
            a,
            h: L * 0.92,
            long: L * l * 1.3,
            wide: 0.075,
            gap: 0.024,
            zone: z,
            skin: { lowerarm_l: 1 },
            nv: 4,
            lift: 0.024,
            fold: 0.007,
          }),
        );
      own.add(
        leaf(kit, {
          chart: charts.hand,
          a: 90,
          h: len.hand * 0.0,
          long: -len.hand * 1.1,
          wide: 0.07,
          gap: 0.01,
          zone: 'leaf',
          skin: { hand_l: 1 },
          nv: 3,
          lift: 0.002,
          fold: 0.004,
        }),
      );
      own.add(clasp(kit, spot(charts.forearm, 90, L * 0.93, 0.03), 0.012, { lowerarm_l: 1 }));
      return own;
    },
  });
const feet = (kit) =>
  boots(kit, {
    zone: 'leather',
    cuff: null,
    cut: 0.55,
    triangles: 280,
    extra: (S) => {
      const { charts } = kit;
      const own = new Soup();
      const skin = { calf_l: 1 };
      own.add(
        plate(kit, {
          chart: charts.shin,
          closed: true,
          a: [0, 360],
          h: [S * 0.06, S * 0.6],
          nu: 10,
          nv: 3,
          gap: 0.024,
          zone: 'glove',
          cell: 'leather',
          scale: 0.5,
          skin,
          wall: false,
        }),
      );
      for (let i = 0; i < 7; i += 1)
        own.add(
          leaf(kit, {
            chart: charts.shin,
            a: (i / 7) * 360 + 15,
            h: S * 0.04,
            long: -S * (0.26 + 0.06 * (i % 2)),
            wide: 0.075,
            gap: 0.028,
            zone: toneOf(i + 3),
            skin,
            nv: 3,
            lift: 0.014,
            fold: 0.007,
          }),
        );
      own.add(
        laces(kit, { chart: charts.shin, h: [S * 0.4, S * 0.92], turns: 1.5, gap: 0.03, skin }),
      );
      own.add(clasp(kit, spot(charts.shin, 20, S * 0.5, 0.034), 0.016, skin));
      return own;
    },
  });
export default {
  family: 'glade',
  palette,
  async build(kit) {
    return {
      head: { soup: head(kit), hair: 'hood' },
      chest: { soup: await chest(kit), cover: 0.24 },
      legs: { soup: await legs(kit) },
      hands: { soup: await hands(kit) },
      feet: { soup: await feet(kit) },
    };
  },
};
