/**
 * HIGHLAND (level 14): a winter robe. Thick wine-red wool wrapped over and held by a broad belt with the badge of the peaks, grey wolf fur in a
 * heavy collar and on the cuffs, a deep band of counted cross-stitch as the hem, steel clasps like those of the warden. The hood goes over into the
 * scarf of the icon.
 */
import {
  bodice,
  skirtOut,
  stole,
  belt,
  BELT_SKIN,
  crest,
  cosd,
  cowl,
  disc,
  foreSleeve,
  hood,
  hoodSkin,
  legCloth,
  lerp,
  mageCharts,
  mantleSkin,
  panel,
  pelt,
  plate,
  skirt,
  sleeve,
  smooth,
  Soup,
  spot,
  tent,
  underside,
} from './helpers.js';
import { boots, gloves, trousers } from './parts.js';

const palette = {
  inside: '#4a2628',
  cloth: '#4a1b20',
  cloth2: '#33161a',
  hood: '#3f3631',
  shirt: '#8c7f6b',
  inner: '#57483b',
  fur: '#776b5e',
  snow: '#8a7f72',
  lining: '#3d1d20',
  leather: '#5a4030',
  glove: '#6a4a36',
  dark: '#38271e',
  strap: '#5a4030',
  trousers: '#4a3a32',
  trim: '#97835f',
  steel: '#8b939b',
  metal: '#a3aab0',
  rope: '#a08a66',
  paint: '#c4c4c4',
};
const WOOL = { w: 0.012, h: 0.003, zone: 'trim' };
async function chest(kit) {
  const { y, both, charts } = kit;
  const { skirt: around, cape, arm } = mageCharts(kit);
  const { tight, drape } = await bodice(kit, { cell: 'wool' });
  const out = new Soup().add(drape);
  const robe = {
    hem: (ang) => 0.14 + 0.06 * Math.max(0, -cosd(ang)),
    flare: 0.15,
    count: 8,
    depth: 0.045,
    phase: 0.6,
  };
  // The wrap closes left of the middle: overlapping ends.
  out.add(
    skirt(kit, {
      ...robe,
      nu: 32,
      a: [24, 372],
      side: WOOL,
      hem: robe.hem,
      rows: [
        { to: 0.035, zone: 'cloth2', cell: 'wool', nv: 1 },
        { to: 0.2, zone: 'paint', cell: 'high_hem', repeat: [6, 1], nv: 2 },
        { to: 0.225, zone: 'trim', cell: 'trim', scale: 0.2, nv: 1 },
        { zone: 'cloth', cell: 'wool', nv: 5, scale: 0.8 },
      ],
    }),
  );
  out.add(underside(kit, robe));
  const flow = legCloth(kit);
  // The mountain on the back, in the same stitches.
  out.add(
    crest(kit, {
      cell: 'high_crest',
      h: [y.waist + 0.055, y.chest + 0.035],
      gap: 0.026,
      shade: () => 1.1,
    }),
  );
  out.add(
    stole(kit, {
      chart: around,
      from: y.waist,
      to: 0.2,
      at: 19,
      width: (t) => lerp(0.062, 0.088, t),
      gap: 0.03,
      repeat: [3, 1],
      cell: 'high_hem',
      nu: 9,
      nv: 1,
      skin: flow,
      flare: skirtOut(kit, { flare: 0.15, base: 0.14 }),
      relief: () => 0.012,
    }),
  );
  // Lapel from the right shoulder to the left hip, cross-stitched; under it the shirt.
  out.add(
    plate(kit, {
      chart: charts.torso,
      map: (u, v) => [
        lerp(lerp(34, -24, u ** 0.9), lerp(52, 2, u ** 0.9), v),
        lerp(y.waist, y.shoulder, u),
      ],
      nu: 7,
      nv: 1,
      repeat: [2, 1],
      gap: 0.021,
      zone: 'paint',
      cell: 'high_hem',
      thick: 0.009,
      wall: ['bottom', 'top'],
      skin: 'near',
    }),
  );
  // Two steel clasps hold the wrap, cut like the plates of the warden.
  for (const [a, h] of [
    [18, y.belly + 0.03],
    [30, y.waist + 0.075],
  ]) {
    const skin = { spine_02: 0.6, spine_01: 0.4 };
    out.add(
      plate(kit, {
        chart: charts.torso,
        a: [a - 19, a + 13],
        h: [h - 0.01, h + 0.01],
        nu: 4,
        nv: 1,
        gap: 0.03,
        thick: 0.01,
        zone: 'leather',
        cell: 'leather',
        scale: 0.2,
        skin,
      }),
    );
    for (const d of [-17, 11])
      out.add(
        disc(kit, {
          at: spot(charts.torso, a + d, h, 0.032),
          r: 0.0165,
          zone: 'steel',
          cell: 'metal',
          rim: 'steel',
          sides: 8,
          skin,
        }),
      );
  }
  // Heavy fur collar over the shoulders, open to the front.
  const over = mantleSkin(kit, { arm: 0.6 });
  out.add(
    pelt(kit, {
      chart: cape,
      h: [60, 15],
      teeth: 42,
      rings: 2,
      gap: 0.022,
      puff: 0.034,
      ragged: 9,
      skin: over,
      nv: 2,
      zone: 'fur',
    }),
  );
  const sl = new Soup();
  sl.add(
    sleeve(kit, {
      from: 0.05,
      to: 0.86,
      bell: 0.07,
      drop: 0.045,
      start: 0.35,
      nu: 12,
      folds: 0.004,
      rows: [
        { to: 0.24, zone: 'paint', cell: 'high_hem', repeat: [2, 1], nv: 1 },
        { zone: 'cloth', cell: 'wool', nv: 6 },
      ],
    }),
  );
  const L = arm.length;
  const cuffChart = {
    ...arm,
    r: (a, h) =>
      arm.r(a, h) + 0.07 * (0.45 + 0.75 * Math.max(0, -cosd(a + 14))) * smooth(0.35, 1.02, h / L),
  };
  sl.add(
    pelt(kit, {
      chart: cuffChart,
      h: [L * 0.8, L * 0.95],
      teeth: 24,
      rings: 1,
      gap: 0.016,
      puff: 0.024,
      ragged: 0.026,
      skin: { lowerarm_l: 1 },
      nv: 2,
    }),
  );
  sl.add(foreSleeve(kit, { from: 0.6, to: 0.97, cell: 'wool', zone: 'inner' }));
  out.add(both(sl));
  // Broad belt with the badge, a sash end and a small knife sheath of leather.
  out.add(belt(kit, { width: 0.085, gap: 0.034, zone: 'cloth2', cell: 'wool' }));
  out.add(
    belt(kit, {
      width: 0.056,
      gap: 0.044,
      zone: 'leather',
      edge: { w: 0.008, h: 0.003, zone: 'dark' },
    }),
  );
  out.add(
    disc(kit, {
      at: spot(around, 0, y.waist - 0.005, 0.058),
      r: 0.043,
      cell: 'peaks',
      rim: 'steel',
      sides: 16,
      skin: BELT_SKIN,
    }),
  );
  for (const [at, long, w] of [
    [-20, 0.34, 0.052],
    [-29, 0.27, 0.046],
  ])
    out.add(
      panel(kit, {
        at,
        width: w,
        top: y.waist,
        hem: y.waist - long,
        tip: (u) => 0.02 * tent(u),
        base: 0.14,
        flare: 0.15,
        gap: 0.05,
        nu: 2,
        nv: 4,
        zone: 'leather',
        cell: 'leather',
        skin: flow,
        lining: undefined,
        edge: { bottom: { w: 0.02, h: 0.003, zone: 'steel' } },
      }),
    );
  return kit.cull(tight, out).add(out);
}
function head(kit) {
  const { cape } = mageCharts(kit);
  const cap = hood(kit, {
    zone: 'hood',
    cell: 'wool',
    peak: 0.012,
    tail: 0.055,
    edge: null,
    waves: 0.004,
  });
  const out = new Soup().add(cap);
  // Fur brim: locks around the opening, on the hood's own chart.
  const turn = hoodSkin(kit);
  const teeth = 32;
  for (const [back, long, g] of [[-0.004, 0.044, 0.004]]) {
    const len = Array.from({ length: teeth }, () => 0.3 + 1.0 * kit.random());
    const leans = Array.from({ length: teeth }, () => 9 * (kit.random() - 0.5));
    out.add(
      plate(kit, {
        chart: cap.chart,
        uLines: Array.from({ length: teeth * 2 - 1 }, (_, i) => (i + 1) / (teeth * 2)),
        nv: 3,
        gap: g,
        thick: 0.004,
        crease: 80,
        zone: 'fur',
        cell: 'down',
        repeat: [2, 1],
        skin: turn,
        wall: false,
        map: (u, v) => {
          const [a, h] = cap.map(lerp(0.2, 0.8, u), 0);
          const x = u * teeth;
          const lock = len[Math.min(Math.floor(x), teeth - 1)] * (1 - Math.abs(2 * (x % 1) - 1));
          return [
            a + leans[Math.min(Math.floor(x), teeth - 1)] * v * v * (1 - Math.abs(2 * (x % 1) - 1)),
            h - back - (long * 0.6 + long * 0.45 * lock) * v,
          ];
        },
        relief: (u, v) => 0.022 * Math.sin(Math.PI * Math.min(0.12 + v * 0.88, 1)),
        shade: (u, v) => lerp(0.8, 1.12, v ** 0.8),
      }),
    );
  }
  // The scarf: a point over the chest, fur along its edge, the badge on the left.
  const low = (ang) => 44 - 25 * Math.max(0, cosd(ang)) ** 4 - 8 * Math.max(0, -cosd(ang)) ** 2;
  out.add(cowl(kit, { cell: 'wool', low, gap: 0.066, rolls: 2.6, depth: 0.018, nv: 5, nu: 20 }));
  const n = 42;
  const lens = Array.from({ length: n }, () => 0.55 + 0.8 * kit.random());
  const lock = (u) => {
    const x = u * n;
    return lens[Math.floor(x) % n] * (1 - Math.abs(2 * (x % 1) - 1));
  };
  out.add(
    plate(kit, {
      chart: cape,
      closed: true,
      a: [0, 360],
      h: [(u) => low(u * 360) + 4, (u) => low(u * 360) - 7 - 7 * lock(u)],
      uLines: Array.from({ length: n * 2 - 1 }, (_, i) => (i + 1) / (n * 2)),
      nv: 2,
      gap: 0.066,
      relief: (u, v) => 0.03 * Math.sin(Math.PI * Math.min(0.15 + v * 0.75, 1)),
      zone: 'fur',
      cell: 'down',
      repeat: [4, 1],
      crease: 80,
      wall: false,
      skin: { spine_03: 0.9, neck_01: 0.1 },
      shade: (u, v) => lerp(0.8, 1.12, v),
    }),
  );
  const at = spot(cape, 27, 44, 0.104);
  out.add(
    disc(kit, { at, r: 0.031, cell: 'peaks', rim: 'steel', skin: { spine_03: 0.9, neck_01: 0.1 } }),
  );
  return out;
}
const legs = (kit) => trousers(kit, { triangles: 480 });
const hands = async (kit) => {
  const own = await gloves(kit, {
    cuff: [0.62, 1],
    flare: 0.01,
    edge: { w: 0.009, h: 0.003, zone: 'dark' },
    wrap: [0.94],
  });
  const L = kit.len.forearm;
  return own.add(
    kit.both(
      pelt(kit, {
        chart: kit.charts.forearm,
        h: [L * 0.72, L * 0.52],
        teeth: 12,
        rings: 1,
        gap: 0.02,
        puff: 0.02,
        ragged: 0.03,
        skin: { lowerarm_l: 1 },
      }),
    ),
  );
};
const feet = async (kit) => {
  const own = await boots(kit, {
    cuff: [0.3, 0.44],
    straps: [0.6, 0.78],
    badge: { cell: 'peaks', rim: 'steel' },
  });
  const S = kit.len.shin;
  return own.add(
    kit.both(
      pelt(kit, {
        chart: kit.charts.shin,
        h: [S * 0.1, S * 0.32],
        teeth: 15,
        rings: 2,
        gap: 0.032,
        puff: 0.03,
        ragged: 0.035,
        skin: { calf_l: 1 },
      }),
    ),
  );
};
export default {
  family: 'highland',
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
