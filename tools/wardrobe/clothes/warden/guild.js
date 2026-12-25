/**
 * GUILD (level 6): the first steel, given out by the guild, after its painted icons. A short bright cuirass over a blue quilted coat, broad
 * leather straps with brass buckles, the badge of the cog and the leaf, a helmet with a brass brow band.
 */
import {
  backplate,
  belt,
  calfPlate,
  cos,
  cuff,
  cuirassChart,
  emblem,
  flank,
  footSlabs,
  glove,
  handSlabs,
  HEAD,
  helm,
  hipChart,
  knee,
  legCloth,
  lerp,
  limbStrap,
  neckCharts,
  neckCloth,
  paintedBreast,
  pauldron,
  plate,
  riding,
  ringOf,
  seat,
  shape,
  shirt,
  shoe,
  SHORT_SKIRT,
  shoulderChart,
  sin,
  sleeve,
  sleeves,
  smooth,
  Soup,
  strap,
  tasset,
  tent,
  trouserChart,
  tuck,
  tucked,
} from './helpers.js';

const palette = {
  steel: '#737270',
  dome: '#676665',
  dark: '#54524f',
  trim: '#a07632',
  brass: '#a87c34',
  blue: '#3a4c72',
  blue2: '#2c3a58',
  leather: '#633f28',
  leather2: '#4c3020',
  strap: '#6b4329',
  lining: '#46403c',
  mail: '#60676f',
  cloth: '#2c477c',
  badge: '#4a3518',
};
const BRASS = { w: 0.01, h: 0.004, zone: 'brass' };
/** Badge of the guild (painted boss of its shield) laid on the plate `on`; `small` = fewer corners. */
const badge = (kit, chart, at, size, on, skin, small = false) => {
  const out = emblem(kit, {
    chart,
    at,
    skin,
    on,
    outline: ringOf(small ? 8 : 12),
    size,
    gap: 0.005,
    high: 0.006,
    rim: 0.7,
    max: small ? 0.04 : 0.026,
    zone: 'paint',
    cell: 'badge_guild',
    scale: size * 2.04,
  });
  return out;
};

/** The skirt as a chart, so the border of the overlap lies on it. */
const pointOnSkirt = (kit, low) =>
  shape(seat(kit), (r, a, h) => r + 0.016 + 0.067 * (1 - (h - low) / (kit.y.waist - 0.02 - low)));

function chest(kit) {
  const { y, both } = kit;
  const out = new Soup();
  const torso = cuirassChart(kit);
  const front = paintedBreast(kit, 'guild', {
    keel: 0.012,
    swell: 0.014,
    drop: 0.012,
    neckDrop: 0.075,
    edge: { w: 0.007, h: 0.004, zone: 'brass' },
  });
  out.add(front);
  const back = backplate(kit, { cell: 'steel', low: y.waist - 0.03, edge: BRASS, keel: 0.012 });
  out.add(back);
  const ride = riding(kit, front, back);
  const quilt = { zone: 'blue', cell: 'quilt' };
  // Skirt of the coat: one sheet that overlaps in front, a straight leather hem down to mid-thigh.
  const hang = legCloth(kit, { ...SHORT_SKIRT, follow: 0.9, calf: 0, blend: 0.13 });
  out.add(
    plate(kit, {
      chart: seat(kit),
      closed: true,
      a: [0, 360],
      h: [(u) => y.hip - 0.235 - 0.012 * cos(u * 720), y.waist - 0.02],
      nu: 18,
      nv: 3,
      gap: 0.014,
      flare: (u, v) => 0.06 * (1 - v) + 0.007 * (1 - v) * cos(u * 360 * 9),
      ...quilt,
      repeat: [6, 2],
      skin: hang,
      wall: ['bottom'],
      thick: 0.007,
      lining: 'lining',
      crease: 60,
      edge: { bottom: { w: 0.014, h: 0.003, zone: 'leather' } },
    }),
  );
  const low = y.hip - 0.235 - 0.012;
  const fall = pointOnSkirt(kit, low);
  out.add(
    plate(kit, {
      chart: fall,
      a: [(v) => lerp(-3, 2, v), (v) => lerp(2.5, 7, v)],
      h: [low, y.waist - 0.05],
      nu: 1,
      nv: 3,
      gap: 0.004,
      zone: 'leather',
      cell: 'leather',
      skin: hang,
      wall: ['left', 'right'],
      thick: 0.006,
    }),
  );
  // Scarf and collar.
  out.add(
    plate(kit, {
      chart: kit.charts.neck,
      closed: true,
      a: [0, 360],
      h: [y.neck - 0.035, (u) => y.neck + 0.03 + 0.012 * cos(u * 360 + 180)],
      nu: 12,
      nv: 2,
      gap: 0.013,
      flare: (u, v) => 0.03 * (1 - v) ** 2,
      relief: (u, v) => 0.006 * Math.sin(v * 9 + u * 6),
      zone: 'blue',
      cell: 'cloth',
      skin: { neck_01: 0.6, spine_03: 0.4 },
      wall: ['top'],
      crease: 70,
    }),
  );
  out.add(neckCloth(kit, { zone: 'blue2', cell: 'cloth', repeat: [1, 1] }));
  const { yoke } = neckCharts(kit);
  out.add(
    plate(kit, {
      chart: yoke,
      closed: true,
      a: [0, 360],
      h: [(u) => y.neck - 0.04 - 0.03 * Math.max(0, cos(u * 360)) ** 2, y.neck - 0.002],
      nu: 16,
      nv: 3,
      gap: 0.0,
      relief: (u, v) => 0.007 * Math.sin(v * 9 + 2 * cos(u * 360)),
      zone: 'blue',
      cell: 'cloth',
      repeat: [2, 1],
      skin: { spine_03: 0.9, neck_01: 0.1 },
      wall: ['bottom'],
      crease: 70,
    }),
  );

  // Shoulders: one steel cap, two of leather under it; a buckled strap over each.
  const ball = shoulderChart(kit, { size: 0.98 });
  const side = new Soup();
  side.add(
    pauldron(kit, {
      chart: ball,
      ridge: 0.004,
      power: 1,
      point: 6,
      edge: BRASS,
      rivet: { r: 0.0065, zone: 'brass' },
      slabs: [
        {
          e: [20, 90],
          a: [-36, 216],
          gap: 0.026,
          out: 0.012,
          arm: 0.5,
          plate: {
            cell: 'steel',
            rivets: [
              [0.14, 0.2],
              [0.5, 0.2],
              [0.86, 0.2],
            ],
          },
        },
        {
          e: [-10, 32],
          a: [-22, 202],
          gap: 0.017,
          out: 0.014,
          arm: 0.68,
          plate: { zone: 'steel', cell: 'steel' },
        },
        {
          e: [-36, 0],
          a: [-10, 190],
          gap: 0.009,
          out: 0.012,
          arm: 0.86,
          plate: {
            zone: 'leather',
            cell: 'leather',
            edge: { bottom: { w: 0.009, h: 0.003, zone: 'leather2' } },
            rivets: [
              [0.12, 0.4],
              [0.5, 0.3],
              [0.88, 0.4],
            ],
          },
        },
      ],
    }),
  );
  side.add(
    strap(kit, {
      chart: torso,
      path: [
        [30, y.chest + 0.06],
        [36, y.chest + 0.11],
        [42, y.shoulder + 0.03],
      ],
      width: 0.036,
      zone: 'strap',
      nu: 4,
      gap: 0.04,
      skin: ride,
      buckle: 0.3,
    }),
  );
  side.add(
    strap(kit, {
      chart: torso,
      path: [
        [150, y.chest + 0.02],
        [146, y.chest + 0.09],
        [140, y.shoulder + 0.03],
      ],
      width: 0.034,
      zone: 'strap',
      nu: 4,
      gap: 0.03,
      skin: ride,
    }),
  );
  side.add(
    sleeve(kit, {
      zone: 'blue',
      cell: 'quilt',
      to: 0.95,
      repeat: [2, 1],
      flare: (u, v) => 0.006 * v,
      crease: 60,
    }),
  );
  out.add(both(side));

  // Wide belt, leather hip guards with steel.
  out.add(
    belt(kit, {
      wide: 0.055,
      at: -0.045,
      edge: {
        top: { w: 0.006, h: 0.002, zone: 'leather2' },
        bottom: { w: 0.006, h: 0.002, zone: 'leather2' },
      },
    }),
  );
  const buckle = [
    [-0.5, -0.5],
    [0.5, -0.5],
    [0.5, 0.5],
    [-0.5, 0.5],
  ];
  out.add(
    emblem(kit, {
      chart: hipChart(kit),
      at: [0, y.waist - 0.045],
      outline: buckle,
      holes: [buckle.map(([a, b]) => [a * 0.62, b * 0.55])],
      size: 0.075,
      gap: 0.054,
      high: 0.009,
      rim: 0.8,
      max: 0.06,
      skin: { pelvis: 0.7, spine_01: 0.3 },
      zone: 'brass',
    }),
  );
  out.add(
    both(
      tasset(kit, {
        hang,
        half: [30, 88],
        low: 0.075,
        point: 0.012,
        gap: 0.026,
        zone: 'leather',
        cell: 'leather',
        edge: {
          bottom: { w: 0.01, h: 0.004, zone: 'brass' },
          left: { w: 0.007, h: 0.003, zone: 'leather2' },
          right: { w: 0.007, h: 0.003, zone: 'leather2' },
        },
        rivets: [
          [0.2, 0.3],
          [0.8, 0.3],
          [0.2, 0.75],
          [0.8, 0.75],
        ],
        rivet: { r: 0.006, zone: 'brass' },
      }),
    ),
  );
  return out;
}

function hands(kit) {
  const { charts, len, both } = kit;
  const L = len.forearm;
  const out = new Soup();
  const hide = { zone: 'leather', cell: 'leather' };
  out.add(
    cuff(kit, {
      ...hide,
      from: 0.18,
      flare: 0.01,
      edge: {
        bottom: { w: 0.012, h: 0.005, zone: 'leather2' },
        top: { w: 0.009, h: 0.004, zone: 'leather2' },
      },
    }),
  );
  const slab = plate(kit, {
    chart: charts.forearm,
    a: [(v) => 90 - lerp(48, 40, v), (v) => 90 + lerp(48, 40, v)],
    h: [() => L * 0.2, (u) => L * 0.72 + 0.02 * tent(u)],
    uLines: [0.25, 0.5, 0.75],
    nv: 1,
    gap: 0.021,
    flare: (u, v) => 0.017 * (1 - v) ** 1.5,
    thick: 0.008,
    ...hide,
    edge: { all: { w: 0.009, h: 0.004, zone: 'brass' } },
    skin: { lowerarm_l: 1 },
  });
  out.add(slab);
  out.add(badge(kit, charts.forearm, [90, L * 0.44], 0.028, slab, { lowerarm_l: 1 }, true));
  out.add(
    limbStrap(kit, charts.forearm, L * 0.82, [0, 360], {
      gap: 0.02,
      buckle: 0.25,
      skin: { lowerarm_l: 1 },
      nu: 8,
    }),
  );
  out.add(
    handSlabs(kit, {
      count: 2,
      ...hide,
      edge: { top: { w: 0.007, h: 0.003, zone: 'brass' } },
      rivets: [
        [0.25, 0.4],
        [0.5, 0.4],
        [0.75, 0.4],
      ],
      rivet: { r: 0.004, zone: 'brass' },
    }),
  );
  return both(out);
}

async function legs(kit) {
  const { len, both } = kit;
  const T = len.thigh;
  const base = tucked(
    kit,
    await kit.simplify(kit.leftOf(await kit.vendor('Ranger_Legs')).paint({ zone: 'leather' }), 340),
  );
  const cloth = trouserChart(kit, base);
  const own = new Soup();
  const hide = { zone: 'leather2', cell: 'leather' };
  own.add(
    plate(kit, {
      chart: cloth,
      a: [(v) => 30 - lerp(56, 46, v), (v) => 30 + lerp(56, 46, v)],
      h: [T * 0.3, (u) => T * 0.76 + 0.02 * tent(u)],
      uLines: [0.25, 0.5, 0.75],
      nv: 2,
      gap: 0.009,
      thick: 0.008,
      ...hide,
      edge: { all: { w: 0.008, h: 0.003, zone: 'leather' } },
      skin: { thigh_l: 1 },
      rivets: [
        [0.1, 0.1],
        [0.9, 0.1],
        [0.08, 0.5],
        [0.92, 0.5],
        [0.12, 0.9],
        [0.88, 0.9],
      ],
      rivet: { r: 0.0055, zone: 'brass' },
    }),
  );
  own
    .add(limbStrap(kit, cloth, T * 0.42, [80, 340], { skin: { thigh_l: 1 }, gap: 0.009 }))
    .add(
      limbStrap(kit, cloth, T * 0.66, [80, 340], { skin: { thigh_l: 1 }, gap: 0.009, buckle: 0.1 }),
    );
  own.add(
    knee(kit, {
      size: 1.13,
      point: 10,
      spike: 0.014,
      wings: { ...hide },
      cell: 'steel',
      edge: { all: BRASS },
    }),
  );
  return base.add(both(own));
}

async function feet(kit) {
  const S = kit.len.shin;
  const shin = kit.charts.shin;
  const boot = await shoe(kit, { zone: 'leather', triangles: 320 });
  const own = new Soup();
  own.add(
    plate(kit, {
      chart: shin,
      a: [(v) => 8 - lerp(58, 46, v), (v) => 8 + lerp(58, 46, v)],
      h: [S * 0.24, S * 0.84],
      uLines: [0.25, 0.5, 0.75],
      nv: 2,
      gap: 0.027,
      relief: (u) => 0.006 * tent(u),
      thick: 0.009,
      cell: 'steel',
      edge: { all: BRASS },
      skin: { calf_l: 1 },
    }),
  );
  own.add(
    calfPlate(kit, {
      from: 0.16,
      to: 0.82,
      zone: 'leather2',
      cell: 'leather',
      edge: {
        top: { w: 0.008, h: 0.003, zone: 'leather' },
        bottom: { w: 0.008, h: 0.003, zone: 'leather' },
      },
    }),
  );
  for (const f of [0.42, 0.68])
    own.add(
      limbStrap(kit, shin, S * f, [62, 314], { gap: 0.036, buckle: 0.5, skin: { calf_l: 1 } }),
    );
  // Turned shaft with the badge outside.
  const turned = plate(kit, {
    chart: shin,
    closed: true,
    a: [0, 360],
    h: [S * 0.03, (u) => S * 0.2 + 0.02 * Math.max(0, sin(u * 360)) ** 4],
    nu: 12,
    nv: 1,
    gap: 0.034,
    flare: (u, v) => 0.012 * v,
    thick: 0.008,
    zone: 'leather',
    cell: 'leather',
    edge: { top: { w: 0.009, h: 0.003, zone: 'leather2' } },
    lining: 'lining',
    skin: { calf_l: 1 },
    wall: ['bottom', 'top'],
    crease: 60,
  });
  own.add(turned);
  own.add(badge(kit, shin, [90, S * 0.125], 0.026, turned, { calf_l: 1 }, true));
  own.add(
    footSlabs(kit, boot, {
      count: 2,
      cell: 'leather',
      zone: 'leather2',
      edge: { top: { w: 0.008, h: 0.003, zone: 'brass' } },
    }),
  );
  return kit.cull(boot, kit.both(own)).add(kit.both(own));
}

function head(kit) {
  const h = helm(kit);
  const { skull, wall } = h;
  const out = new Soup();
  const rim = (a) =>
    a < 90 ? lerp(0.036, 0.008, smooth(30, 90, a)) : lerp(0.008, -0.03, smooth(90, 180, a));
  const ang = (u) => ((u * 360 + 180) % 360) - 180;
  const abs = (u) => Math.abs(ang(u));
  const lines = [0.03, 0.08, 0.15, 0.22, 0.3, 0.4, 0.5, 0.6, 0.7, 0.78, 0.85, 0.92, 0.97];
  out.add(
    plate(kit, {
      chart: skull,
      closed: true,
      a: [0, 360],
      h: [(u) => h.elev(rim(abs(u)), ang(u)), 90],
      uLines: lines,
      nv: 4,
      gap: 0.014,
      relief: (u, v, a, e) => 0.012 * smooth(60, 90, e) ** 2,
      thick: 0.008,
      crease: 50,
      zone: 'dome',
      cell: 'steel',
      scale: 0.5,
      skin: HEAD,
      wall: ['bottom'],
    }),
  );
  // Comb over the crown, brow band of brass that rises to a point with the badge.
  for (const [a, from] of [
    [0, 34],
    [180, 0],
  ])
    out.add(
      plate(kit, {
        chart: skull,
        a: [a - 7, a + 7],
        h: [from, 90],
        nu: 2,
        nv: 4,
        gap: 0.018,
        relief: (u, v, x, e) => 0.012 * smooth(60, 90, e) ** 2 + 0.008 * tent(u),
        thick: 0.006,
        zone: 'steel',
        cell: 'steel',
        skin: HEAD,
        wall: ['left', 'right'],
        crease: 20,
      }),
    );
  const band = plate(kit, {
    chart: skull,
    closed: true,
    a: [0, 360],
    h: [
      (u) => h.elev(rim(abs(u)), ang(u)) - 1 - 5 * smooth(26, 0, abs(u)),
      (u) => h.elev(rim(abs(u)), ang(u)) + 13 + 9 * smooth(34, 0, abs(u)),
    ],
    uLines: lines,
    nv: 1,
    gap: 0.0195,
    relief: (u, v, a) => 0.005 * Math.max(0, cos(a)) ** 12,
    thick: 0.008,
    crease: 30,
    zone: 'brass',
    cell: 'trim',
    skin: HEAD,
    wall: ['bottom', 'top'],
    rivets: [0.1, 0.16, 0.23, 0.77, 0.84, 0.9].map((u) => [u, 0.5]),
    rivet: { r: 0.006, zone: 'badge' },
  });
  out.add(band);
  out.add(badge(kit, skull, [0, 25], 0.034, band, HEAD));
  const half = new Soup();
  half.add(
    plate(kit, {
      chart: wall,
      a: [(v) => lerp(50, 56, v), (v) => lerp(92, 112, smooth(0, 0.6, v))],
      h: [(u) => -0.125 + 0.018 * u, (u) => rim(lerp(56, 112, u)) + 0.004],
      nu: 4,
      nv: 3,
      gap: 0.014,
      relief: (u, v) => 0.012 * (1 - v) ** 2,
      thick: 0.008,
      crease: 30,
      zone: 'steel',
      cell: 'steel',
      edge: {
        left: { w: 0.01, h: 0.004, zone: 'brass' },
        bottom: { w: 0.009, h: 0.004, zone: 'brass' },
      },
      lining: 'lining',
      skin: HEAD,
      wall: ['left', 'bottom'],
      rivets: [
        [0.3, 0.18],
        [0.3, 0.8],
      ],
      rivet: { r: 0.006, zone: 'brass' },
    }),
  );
  out.add(kit.both(half));
  out.add(
    plate(kit, {
      chart: wall,
      a: [102, 258],
      h: [(u) => -0.115 - 0.01 * tent(u), (u) => rim(180) + 0.012 + 0.024 * (1 - tent(u))],
      nu: 7,
      nv: 3,
      gap: 0.013,
      relief: (u, v) => 0.024 * (1 - v) ** 2,
      thick: 0.007,
      cell: 'steel',
      zone: 'steel',
      edge: { bottom: { w: 0.009, h: 0.004, zone: 'brass' } },
      lining: 'lining',
      skin: HEAD,
      wall: ['bottom', 'left', 'right'],
    }),
  );
  return out;
}

export default {
  family: 'guild',
  palette,
  async build(kit) {
    const armour = chest(kit);
    const under = tuck(
      kit,
      (await shirt(kit, { zone: 'blue2', triangles: 400, gap: 0.001 }))
        .filter((at) => at[1] > kit.y.chest - 0.03 || flank(kit)(at))
        .stay(flank(kit))
        .add(await sleeves(kit, { zone: 'blue' })),
      armour,
    );
    return {
      head: { soup: head(kit), hair: 'none' },
      chest: { soup: under.add(armour) },
      legs: { soup: await legs(kit) },
      hands: { soup: (await glove(kit, { zone: 'leather', triangles: 200 })).add(hands(kit)) },
      feet: { soup: await feet(kit) },
    };
  },
};
