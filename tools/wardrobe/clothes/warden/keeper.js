/**
 * KEEPER (level 20, epic): what the last keeper of Černá Hláska wore, after the draft „Hlídač majáku“ the owner chose. Faceted slate steel in
 * layers, a thin turquoise line on every main edge, the flame of the lighthouse on the breast, a cape over the left shoulder, and the
 * lighthouse itself on the helmet. Built from the neutral cells only; the lines are the cell `ember` in the family's own colour.
 */
import {
  backplate,
  belt,
  both2,
  calfPlate,
  cos,
  cuff,
  cuirassChart,
  curve,
  elbow,
  emblem,
  footSlabs,
  glove,
  gorget,
  handSlabs,
  HEAD,
  helm,
  hipChart,
  knee,
  lames,
  legCloth,
  lerp,
  lowShoe,
  mantleChart,
  neckCloth,
  pauldron,
  plate,
  seat,
  sheet,
  shirt,
  shoe,
  shape,
  shoulderChart,
  sleeve,
  sleeves,
  smooth,
  Soup,
  tasset,
  tent,
  tuck,
  Vector3,
} from './helpers.js';
import { backCloth } from '../../lib/cloth.js';
import { boss, restOn } from '../boss.js';
import { band, DIAMOND } from '../lines.js';

const palette = {
  steel: '#4e5668',
  deep: '#373f50',
  trim: '#6f7a90',
  cloth: '#20273f',
  cape: '#29345a',
  tabard: '#262f50',
  lining: '#1a2036',
  leather: '#242732',
  mail: '#343a4a',
  line: '#00909f',
};
/** Few lines and sharp creases: every plate shows its facets. */
const FACET = { cell: 'steel', scale: 0.42, crease: 12 };
const LINE = { w: 0.008, h: 0.003, zone: 'line', cell: 'ember' };
const RIM = { w: 0.006, h: 0.003, zone: 'trim' };
/** A glowing line or sign laid on finished plates. */
const lit = (kit, o) =>
  emblem(kit, {
    zone: 'line',
    cell: 'ember',
    scale: 99,
    gap: 0.004,
    high: 0.003,
    rim: 0.8,
    max: 0.025,
    ...o,
  });

/** Over the shoulder like a mantle, on the back no further out than the long part under it. */
function foldChart(kit) {
  const { chart, skin } = mantleChart(kit, { out: 0.095, rise: 0.05, gap: 0.03 });
  const { torso } = kit.charts;
  return {
    skin,
    chart: shape(chart, (r, a, h) => {
      const back = Math.max(torso.r(a, Math.max(h, kit.y.chest)), 0.105) + 0.062;
      return lerp(
        r,
        Math.min(r, back),
        smooth(118, 150, a) * smooth(kit.y.neck - 0.05, kit.y.shoulder - 0.02, h),
      );
    }),
  };
}
/** Upper fold of the cape: from the boss on the left collar bone over the shoulder, half way down the upper arm, across the back. */
function fold(kit) {
  const { y } = kit;
  const { chart, skin } = foldChart(kit);
  const low = curve([
    [0, y.chest + 0.05],
    [0.12, y.chest - 0.03],
    [0.36, y.chest - 0.02],
    [0.62, y.chest - 0.09],
    [0.86, y.chest - 0.06],
    [1, y.chest + 0.08],
  ]);
  return plate(kit, {
    chart,
    a: [30, 226],
    h: [low, (u) => y.neck + 0.012 - 0.012 * tent(u)],
    uLines: [0.06, 0.12, 0.24, 0.36, 0.49, 0.62, 0.74, 0.86, 0.93],
    nv: 4,
    gap: 0.012,
    flare: (u, v) => (1 - v) * (0.014 + 0.01 * Math.cos(u * 12 * Math.PI)),
    thick: 0.007,
    crease: 28,
    zone: 'cape',
    cell: 'cloth',
    scale: 0.7,
    edge: {
      bottom: { ...LINE, w: 0.012 },
      left: { ...LINE, w: 0.009 },
      right: { ...LINE, w: 0.009 },
    },
    skin,
    lining: 'lining',
    wall: ['bottom', 'left', 'right'],
    shade: (u, v) => lerp(1.12, 0.94, v),
  });
}
/** Its long part: hangs from the left shoulder and the back down to the calves. */
function halfCape(kit) {
  const { y, charts } = kit;
  const chart = shape(charts.torso, (r, a, h) =>
    Math.max(charts.torso.r(a, Math.max(h, y.chest)), 0.105),
  );
  const [a0, a1] = [112, 226];
  return plate(kit, {
    chart,
    a: [(v) => lerp(a0 - 6, a0 + 6, v), (v) => lerp(a1 + 4, a1 - 14, v)],
    h: [(u) => y.knee - 0.02 - 0.17 * tent(u, 0.36), y.shoulder - 0.01],
    uLines: [0.12, 0.24, 0.36, 0.49, 0.62, 0.75, 0.88],
    nv: 6,
    gap: 0.05,
    flare: (u, v) => 0.17 * (1 - v) ** 1.4 + 0.02 * (1 - v) ** 0.7 * Math.cos(u * 8 * Math.PI),
    thick: 0.007,
    crease: 40,
    zone: 'cape',
    cell: 'cloth',
    scale: 0.8,
    edge: {
      bottom: { ...LINE, w: 0.015 },
      left: { ...LINE, w: 0.01 },
      right: { ...LINE, w: 0.01 },
    },
    skin: backCloth(kit, { sway: 0.5 }),
    lining: 'lining',
    wall: ['bottom', 'left', 'right'],
    shade: (u, v) => 0.95 + 0.2 * Math.cos(u * 8 * Math.PI) * (1 - v) ** 0.6,
  });
}

function chest(kit) {
  const { y, both } = kit;
  const out = new Soup();
  const torso = cuirassChart(kit);
  const side = curve([
    [0, 90],
    [0.5, 78],
    [1, 50],
  ]);
  const neck = curve([
    [0, 0],
    [0.22, -0.002],
    [0.5, -0.06],
    [0.78, -0.002],
    [1, 0],
  ]);
  // Breast in three layers, each ends in a point: the upper one carries the boss.
  const front = plate(kit, {
    chart: torso,
    a: [(v) => -side(v), side],
    h: [(u) => y.chest - 0.045 - 0.085 * tent(u), (u) => y.shoulder + 0.03 + neck(u)],
    uLines: [0.14, 0.32, 0.5, 0.68, 0.86],
    nv: 3,
    gap: 0.03,
    relief: (u, v) => 0.036 * tent(u) ** 1.1 * smooth(1.05, 0.55, v) + 0.012 * (1 - v) ** 1.5,
    thick: 0.012,
    ...FACET,
    zone: 'steel',
    edge: { bottom: LINE, left: RIM, right: RIM },
    skin: { near: true, stiff: 0.55 },
    wall: ['bottom', 'left', 'right'],
    shade: (u, v) => lerp(1.12, 0.92, v),
  });
  const belly = lames(kit, {
    count: 3,
    from: y.chest - 0.03,
    to: y.waist - 0.035,
    drop: 0.066,
    high: 0.15,
    gap: 0.021,
    step: 0.002,
    keel: 0.026,
    half: 80,
    uLines: [0.18, 0.34, 0.5, 0.66, 0.82],
    ...FACET,
    edge: { bottom: RIM },
  });
  const breast = new Soup().add(front).add(belly);
  out.add(front).add(belly);
  out.add(
    boss(kit, {
      at: restOn(kit, front, torso, { a: 0, h: y.chest + 0.045, r: 0.056, tilt: 0.12 }),
      r: 0.06,
      skin: { spine_03: 0.9, spine_02: 0.1 },
    }),
  );
  // The line from the boss down to the belt.
  out.add(
    lit(kit, {
      chart: torso,
      at: [0, y.belly],
      outline: band(
        [
          [0, y.chest - 0.03 - y.belly],
          [0, y.waist - 0.03 - y.belly],
        ],
        0.009,
      ),
      on: breast,
    }),
  );
  out.add(backplate(kit, { ...FACET, uLines: [0.2, 0.5, 0.8], nv: 3, keel: 0.03, edge: RIM }));
  out.add(lames(kit, { back: true, count: 2, ...FACET, zone: 'deep', edge: { bottom: LINE } }));
  out.add(
    gorget(kit, {
      ring: false,
      yokeDrop: 0.045,
      yoke: { ...FACET, zone: 'deep', nu: 12, nv: 2, edge: { bottom: { ...RIM, w: 0.009 } } },
    }),
  );
  // High collar, open in front, its corners stand beside the jaw.
  out.add(
    plate(kit, {
      chart: kit.charts.neck,
      a: [34, 326],
      h: [
        y.neck - 0.035,
        (u) => y.neck + 0.046 + 0.026 * smooth(0.25, 0, Math.min(u, 1 - u)) + 0.012 * tent(u),
      ],
      uLines: [0.1, 0.22, 0.36, 0.5, 0.64, 0.78, 0.9],
      nv: 2,
      gap: 0.016,
      flare: (u, v) => 0.03 * (1 - v) ** 2 + 0.05 * v ** 1.3,
      thick: 0.008,
      ...FACET,
      zone: 'steel',
      edge: { top: LINE, left: LINE, right: LINE },
      skin: { spine_03: 0.6, neck_01: 0.4 },
      lining: 'lining',
      wall: ['top', 'left', 'right'],
    }),
  );
  out.add(neckCloth(kit, { zone: 'cloth', cell: 'cloth' }));

  // Right shoulder: three great slabs. The left one is under the cape.
  const ball = shoulderChart(kit, { size: 1.14, up: 0.004 });
  const slab = [0.18, 0.36, 0.5, 0.64, 0.82];
  const right = pauldron(kit, {
    chart: ball,
    ...FACET,
    ridge: 0.034,
    power: 1,
    point: 20,
    edge: LINE,
    slabs: [
      {
        e: [14, 90],
        a: [-46, 226],
        gap: 0.036,
        out: 0.036,
        arm: 0.5,
        plate: { nv: 2, uLines: slab },
      },
      { e: [-16, 26], a: [-30, 210], gap: 0.022, out: 0.034, arm: 0.68, plate: { zone: 'deep' } },
      { e: [-44, -2], a: [-16, 196], gap: 0.01, out: 0.03, arm: 0.86 },
    ],
  });
  out.add(kit.mirror(right));
  const arms = new Soup();
  arms.add(sleeve(kit, { zone: 'mail', to: 1.05 }).stay());
  arms.add(elbow(kit, { ...FACET, edge: { top: RIM, bottom: RIM } }));
  out.add(both(arms));

  // Cloth to the knees with a lit hem in points, layered plates over the hips, a long tabard.
  const points = 8;
  out.add(
    plate(kit, {
      chart: seat(kit),
      closed: true,
      a: [0, 360],
      // Its upper edge stays under the belt: any higher it comes through the lowest lame of the belly.
      h: [(u) => y.hip - 0.33 - 0.09 * tent((u * points) % 1), y.waist - 0.035],
      uLines: Array.from({ length: points * 4 - 1 }, (_, i) => (i + 1) / (points * 4)),
      nv: 2,
      gap: 0.013,
      flare: (u, v) => 0.062 * (1 - v) + 0.01 * (1 - v) * Math.cos(u * points * Math.PI),
      thick: 0.005,
      zone: 'cloth',
      cell: 'cloth',
      scale: 0.7,
      crease: 40,
      edge: { bottom: { ...LINE, w: 0.011 } },
      skin: legCloth(kit, { follow: 0.92, calf: 0.05, blend: 0.12, lag: 0.05 }),
      wall: ['bottom'],
      lining: 'lining',
    }),
  );
  for (let k = 0; k < 3; k += 1)
    out.add(
      both(
        tasset(kit, {
          half: [24 + 2 * k, 118 - 4 * k],
          h: [
            (u) => y.hip - 0.2 + 0.085 * k - 0.05 * tent(u, 0.42),
            y.hip - 0.2 + 0.085 * k + (k === 2 ? y.waist - 0.048 - (y.hip - 0.03) : 0.085),
          ],
          uLines: [0.22, 0.42, 0.7],
          nv: 1,
          gap: 0.032 + 0.007 * k,
          flare: (u, v) => 0.018 * (1 - v) + 0.03 * (1 - 0.4 * k),
          relief: (u, v) => 0.016 * tent(u, 0.42) * (1 - 0.6 * v),
          ...FACET,
          zone: k % 2 ? 'deep' : 'steel',
          edge: { bottom: LINE },
          lining: k === 0 ? 'lining' : undefined,
          wall: ['bottom', 'left', 'right'],
        }),
      ),
    );
  const tabard = plate(kit, {
    chart: hipChart(kit, 0.035),
    a: [(v) => -lerp(17, 14, v), (v) => lerp(17, 14, v)],
    h: [(u) => y.hip - 0.4 - 0.08 * tent(u), y.waist - 0.05],
    uLines: [0.25, 0.5, 0.75],
    nv: 5,
    gap: 0.034,
    flare: (u, v) => 0.066 * (1 - v),
    relief: (u) => 0.007 * tent(u),
    thick: 0.006,
    zone: 'tabard',
    cell: 'cloth',
    edge: {
      left: { ...LINE, w: 0.009 },
      right: { ...LINE, w: 0.009 },
      bottom: { ...LINE, w: 0.013 },
    },
    skin: legCloth(kit, { follow: 0.88, calf: 0, blend: 0.16, lag: 0 }),
    wall: ['bottom', 'left', 'right'],
    lining: 'lining',
    crease: 60,
  });
  out.add(tabard);
  const mid = y.hip - 0.12;
  const on = { chart: hipChart(kit, 0.035), at: [0, mid], on: tabard };
  out.add(
    lit(kit, {
      ...on,
      outline: band(
        [
          [0, 0.13],
          [0, -0.13],
        ],
        0.007,
      ),
    }),
  );
  out.add(
    lit(kit, {
      ...on,
      outline: DIAMOND.outer,
      holes: [DIAMOND.inner],
      size: 0.05,
      at: [0, mid - 0.18],
    }),
  );
  out.add(belt(kit, { zone: 'deep', cell: 'steel', wide: 0.046, edge: { top: RIM, bottom: RIM } }));
  out.add(
    emblem(kit, {
      chart: hipChart(kit),
      at: [0, y.waist - 0.05],
      outline: both2([
        [0, -0.62],
        [0.42, -0.2],
        [1, 0.12],
        [1, 0.5],
        [0.4, 0.3],
        [0, 0.12],
      ]),
      size: 0.075,
      gap: 0.054,
      high: 0.014,
      rim: 0.5,
      max: 0.07,
      zone: 'trim',
      cell: 'steel',
      skin: { pelvis: 0.7, spine_01: 0.3 },
    }),
  );
  const upper = fold(kit);
  out.add(halfCape(kit)).add(upper);
  out.add(
    boss(kit, {
      at: restOn(kit, upper, torso, { a: 38, h: y.chest + 0.118, r: 0.032, tilt: 0.45 }),
      r: 0.038,
      skin: { spine_03: 0.7, clavicle_l: 0.3 },
    }),
  );
  return out;
}

function hands(kit) {
  const { charts, len, both } = kit;
  const L = len.forearm;
  const out = new Soup();
  out.add(
    cuff(kit, {
      ...FACET,
      nu: 8,
      zone: 'deep',
      flare: 0.022,
      from: 0.2,
      peak: 0.05,
      edge: { bottom: LINE, top: RIM },
    }),
  );
  // Outer guard: a long facet with a point at the elbow, a second one over the wrist.
  for (const [from, to, half, gap, zone] of [
    [0.52, 0.98, 58, 0.019, 'deep'],
    [0.1, 0.72, 62, 0.027, 'steel'],
  ])
    out.add(
      plate(kit, {
        chart: charts.forearm,
        a: [(v) => 88 - half + 10 * v, (v) => 88 + half - 10 * v],
        h: [(u) => L * from - 0.045 * tent(u), (u) => L * to + 0.02 * tent(u)],
        uLines: [0.25, 0.5, 0.75],
        nv: 1,
        gap,
        flare: (u, v) => 0.02 * (1 - v),
        relief: (u) => 0.018 * tent(u),
        thick: 0.009,
        ...FACET,
        zone,
        edge: { top: LINE, ...(zone === 'steel' ? { left: LINE, right: LINE, bottom: RIM } : {}) },
        skin: { lowerarm_l: 1 },
      }),
    );
  out.add(
    handSlabs(kit, {
      ...FACET,
      each: (k) => (k === 0 ? { edge: { top: LINE } } : { zone: 'deep' }),
    }),
  );
  return both(out);
}

async function legs(kit) {
  const base = (await kit.skinTight((j) => /^(pelvis|thigh|calf)/.test(j), 0.006, 480, true)).paint(
    {
      zone: 'cloth',
    },
  );
  const T = kit.len.thigh;
  const own = new Soup();
  // Scales of steel down the outer thigh.
  for (let k = 2; k >= 0; k -= 1)
    own.add(
      plate(kit, {
        chart: kit.charts.thigh,
        a: [-34 + 4 * k, 150 - 6 * k],
        h: [T * (0.14 + 0.2 * k), (u) => T * (0.4 + 0.2 * k) + 0.045 * tent(u, 0.4)],
        uLines: [0.2, 0.4, 0.7],
        nv: 1,
        // Slim: the short skirts of other families have to lie over them.
        gap: 0.013 - 0.003 * k,
        flare: (u, v) => 0.009 * v,
        relief: (u) => 0.008 * tent(u, 0.4),
        thick: 0.007,
        ...FACET,
        zone: k % 2 ? 'deep' : 'steel',
        edge: { top: LINE },
        skin: { thigh_l: 1 },
        wall: ['top', 'left', 'right'],
      }),
    );
  own.add(
    knee(kit, {
      ...FACET,
      size: 1.16,
      point: 36,
      spike: 0.036,
      wings: { ...FACET, zone: 'deep' },
      edge: { left: RIM, right: RIM, top: RIM, bottom: LINE },
    }),
  );
  // The cloth stays whole: past the edge of a lame one looks under it.
  return base.stay().add(kit.both(own));
}

async function feet(kit) {
  const S = kit.len.shin;
  const boot = lowShoe(await shoe(kit, { zone: 'leather', triangles: 260 }), 0.2);
  const own = new Soup();
  own.add(
    calfPlate(kit, {
      ...FACET,
      zone: 'deep',
      to: 0.92,
      // Its upper edge stands off: the calf of a bent knee must not come through.
      flare: (u, v) => 0.014 * (1 - v),
      edge: { top: RIM, bottom: RIM },
    }),
  );
  // Greave of three chevrons, the upper one runs up in a point before the knee.
  for (const [from, to, half, gap, zone] of [
    [0.6, 0.93, 72, 0.0285, 'steel'],
    [0.36, 0.7, 76, 0.034, 'deep'],
    [0.12, 0.46, 80, 0.0395, 'steel'],
  ])
    own.add(
      plate(kit, {
        chart: kit.charts.shin,
        a: [(v) => 8 - half + 6 * v, (v) => 8 + half - 6 * v],
        h: [(u) => S * from - (from < 0.2 ? 0.06 : 0) * tent(u), (u) => S * to + 0.05 * tent(u)],
        uLines: [0.25, 0.5, 0.75],
        nv: 1,
        gap,
        flare: (u, v) => 0.01 * v,
        relief: (u) => 0.021 * tent(u),
        thick: 0.01,
        ...FACET,
        zone,
        edge: { top: LINE, ...(from < 0.2 ? { bottom: RIM } : {}) },
        skin: { calf_l: 1 },
        wall: from < 0.2 ? true : ['top', 'left', 'right'],
      }),
    );
  own.add(
    footSlabs(kit, boot, {
      count: 4,
      ...FACET,
      each: (k) => ({
        zone: k % 2 ? 'deep' : 'steel',
        edge: k === 0 || k === 3 ? { top: LINE } : {},
      }),
    }),
  );
  return kit.cull(boot, kit.both(own)).add(kit.both(own));
}

/** A block with four corners: `levels` = [height, half width, half depth, shift in depth] from below. */
const block = (kit, { z, levels, zone = 'steel', cell = 'steel', shade }) =>
  sheet(kit, {
    closed: true,
    nu: 4,
    vLines: levels.map((_, i) => i / (levels.length - 1)),
    zone,
    cell,
    crease: 5,
    skin: HEAD,
    uv: cell === 'ember' ? () => [0.5, 0.5] : (u, v) => [0.2 + 0.4 * u, 0.2 + 0.4 * v],
    shade: shade ? (u, v) => shade(v) : undefined,
    at: (u, v) => {
      const [y, wide, deep, shift = 0] = levels[Math.round(v * (levels.length - 1))];
      const k = Math.round(u * 4) % 4;
      return new Vector3([1, -1, -1, 1][k] * wide, y, z + shift + [1, 1, -1, -1][k] * deep);
    },
  });

function head(kit) {
  const h = helm(kit, { wide: 0.006, high: 0.126 });
  const { skull, wall } = h;
  const out = new Soup();
  const ang = (u) => ((u * 360 + 180) % 360) - 180;
  const abs = (u) => Math.abs(ang(u));
  /** Lower rim of the dome (m from the eyes' upper edge): a V between the brows, over the ears, down to the nape. */
  const rim = curve([
    [0, 0.014],
    [24, 0.038],
    [60, 0.018],
    [92, 0.002],
    [180, -0.03],
  ]);
  const lines = [0.035, 0.067, 0.12, 0.17, 0.25, 0.36, 0.5, 0.64, 0.75, 0.83, 0.88, 0.933, 0.965];
  const dome = plate(kit, {
    chart: skull,
    closed: true,
    a: [0, 360],
    h: [(u) => h.elev(rim(abs(u)), ang(u)), 90],
    uLines: lines,
    nv: 3,
    gap: 0.014,
    relief: (u, v, a, e) => 0.012 * Math.max(0, cos(a)) ** 6 * smooth(90, 50, e),
    thick: 0.009,
    ...FACET,
    zone: 'deep',
    skin: HEAD,
    wall: ['bottom'],
  });
  out.add(dome);
  // Brow plate: the lit V, its upper edge climbs to the foot of the tower.
  const wide = 112;
  const at = (u) => lerp(-wide, wide, u);
  const brow = plate(kit, {
    chart: skull,
    a: [-wide, wide],
    h: [
      (u) => h.elev(rim(Math.abs(at(u))), at(u)) - 1,
      (u) => h.elev(rim(Math.abs(at(u))), at(u)) + 14 + 34 * smooth(40, 0, Math.abs(at(u))),
    ],
    uLines: [0.2, 0.3, 0.39, 0.445, 0.5, 0.555, 0.61, 0.7, 0.8],
    nv: 1,
    gap: 0.021,
    relief: (u, v, a) => 0.014 * Math.max(0, cos(a)) ** 8 * (1 - 0.4 * v),
    thick: 0.009,
    ...FACET,
    zone: 'steel',
    skin: HEAD,
    edge: { bottom: { ...LINE, w: 0.009, h: 0.004 }, top: RIM, left: RIM, right: RIM },
  });
  out.add(brow);
  // Cheeks down to the jaw, their front edge lit; the face stays free.
  const cheek = plate(kit, {
    chart: wall,
    a: [(v) => lerp(38, 54, smooth(0.15, 0.9, v)), (v) => lerp(98, 114, smooth(0, 0.6, v))],
    h: [(u) => -0.152 + 0.04 * u, (u) => rim(lerp(54, 114, u)) + 0.004],
    uLines: [0.35, 0.7],
    nv: 3,
    gap: 0.017,
    relief: (u, v) => 0.018 * (1 - v) ** 1.6 + 0.008 * tent(u, 0.35),
    thick: 0.009,
    ...FACET,
    zone: 'steel',
    edge: { left: LINE, bottom: LINE },
    lining: 'lining',
    skin: HEAD,
    wall: ['left', 'bottom'],
  });
  const side = new Soup().add(cheek);
  side.add(
    emblem(kit, {
      chart: wall,
      at: [90, 0.012],
      outline: [
        [-0.5, -0.9],
        [0.5, -0.7],
        [0.62, 0.9],
        [-0.3, 1.05],
      ],
      size: 0.036,
      gap: 0.028,
      high: 0.014,
      rim: 0.5,
      max: 0.08,
      zone: 'trim',
      cell: 'steel',
      skin: HEAD,
    }),
  );
  out.add(kit.both(side));
  for (let k = 0; k < 2; k += 1)
    out.add(
      plate(kit, {
        chart: wall,
        a: [100 - 5 * k, 260 + 5 * k],
        h: [
          (u) => -0.09 - 0.035 * k - 0.012 * tent(u),
          (u) => (k ? -0.07 : rim(180) + 0.012 + 0.024 * (1 - tent(u))),
        ],
        uLines: [0.2, 0.4, 0.5, 0.6, 0.8],
        nv: k ? 1 : 2,
        gap: 0.015 - 0.003 * k,
        relief: (u, v) => (0.014 + 0.014 * k) * (1 - v) ** 1.5,
        thick: 0.007,
        ...FACET,
        zone: k ? 'steel' : 'deep',
        edge: { bottom: k ? LINE : RIM },
        lining: 'lining',
        skin: HEAD,
        wall: ['bottom', 'left', 'right'],
      }),
    );
  // The lighthouse: foot, shaft with a lit window on all sides, gallery, lantern, roof. Steps of a wall lead up to it from behind.
  const top = h.cy + h.size.up + 0.012;
  const z = h.cz + 0.036;
  const [K, WIDE] = [1.25, 1.8];
  const tower = (levels, o) =>
    out.add(
      block(kit, {
        z,
        levels: levels.map(([up, wide, deep]) => [top + up * K, wide * WIDE, deep * K]),
        ...o,
      }),
    );
  tower(
    [
      [-0.03, 0.031, 0.043],
      [0.01, 0.025, 0.031],
      [0.015, 0.02, 0.025],
      [0.076, 0.0165, 0.021],
    ],
    { zone: 'steel', shade: (v) => lerp(0.85, 1.15, v) },
  );
  for (const turned of [false, true]) {
    const [thin, out0, out1] = [0.0068, 0.0009, 0.0009];
    tower(
      [
        [0.018, turned ? 0.02 + out0 : thin, turned ? thin : 0.025 + out0],
        [0.074, turned ? 0.0168 + out1 : thin * 0.85, turned ? thin * 0.85 : 0.0212 + out1],
      ],
      { zone: 'line', cell: 'ember' },
    );
  }
  tower(
    [
      [0.073, 0.0165, 0.021],
      [0.082, 0.028, 0.0325],
      [0.09, 0.028, 0.0325],
      [0.0905, 0.012, 0.015],
    ],
    { zone: 'trim' },
  );
  tower(
    [
      [0.09, 0.017, 0.0205],
      [0.108, 0.017, 0.0205],
    ],
    { zone: 'line', cell: 'ember' },
  );
  tower(
    [
      [0.107, 0.012, 0.015],
      [0.1075, 0.031, 0.0355],
      [0.114, 0.029, 0.0335],
      [0.16, 0, 0],
    ],
    { zone: 'steel' },
  );
  for (const [dz, up, deep] of [
    [-0.066, 0.046, 0.022],
    [-0.106, 0.018, 0.02],
    [-0.142, -0.018, 0.018],
  ])
    out.add(
      block(kit, {
        z: z + dz,
        levels: [
          [top + up - 0.06, 0.017, deep],
          [top + up - 0.007, 0.015, deep],
          [top + up, 0.009, deep - 0.006],
          [top + up, 0, 0],
        ],
        zone: 'deep',
      }),
    );
  out.add(
    lit(kit, {
      chart: skull,
      at: [0, 46],
      outline: band(
        [
          [0, -0.042],
          [0, 0.036],
        ],
        0.012,
      ),
      on: new Soup().add(dome).add(brow),
      gap: 0.002,
    }),
  );
  return out;
}

export default {
  family: 'keeper',
  palette,
  async build(kit) {
    const armour = chest(kit);
    const under = tuck(
      kit,
      (await shirt(kit, { zone: 'cloth' }))
        // Between breast and back one looks at the shirt; before the lames it would come through them.
        .stay(
          ([x, h, z]) =>
            h > kit.y.waist - 0.06 &&
            h < kit.y.chest + 0.05 &&
            Math.abs(Math.atan2(x, z)) > (65 * Math.PI) / 180,
        )
        .add(await sleeves(kit, { zone: 'cloth' })),
      armour,
    );
    return {
      head: { soup: head(kit), hair: 'none' },
      chest: { soup: under.add(armour) },
      legs: { soup: await legs(kit) },
      hands: { soup: (await glove(kit, { zone: 'leather' })).add(hands(kit)) },
      feet: { soup: await feet(kit) },
    };
  },
};
