/**
 * GLADE (level 8): the wardens of the forest, after its painted icons. A deep hood, a laced green jerkin with a cut hem, a small mantle of leaves
 * on the shoulders, clasps of copper in the shape of a bud, bark-brown trousers and leather. No steel plate at all.
 */
import {
  backplate,
  belt,
  brow,
  both2,
  neckCloth,
  paintedBreast,
  paintedCape,
  plate,
  castDome,
  cos,
  cuff,
  emblem,
  grow,
  footSlabs,
  glove,
  hipChart,
  knee,
  kneeChart,
  leaf,
  legCloth,
  limbStrap,
  neckCharts,
  seat,
  shape,
  shirt,
  shoe,
  shoulderChart,
  sleeves,
  smooth,
  Soup,
  strap,
  trouserChart,
  tuck,
  tucked,
  VEST,
  SHORT_SKIRT,
} from './helpers.js';

const palette = {
  cloth: '#4a5a2c',
  green2: '#3b4a27',
  bark: '#4d3b28',
  leaf: '#5d7236',
  leaf2: '#475c2c',
  leaf3: '#8a6330',
  leather: '#5c3d27',
  strap: '#6d4629',
  metal: '#a4683a',
  copper: '#b56f3c',
  trim: '#a4683a',
  gold: '#b08a45',
  lining: '#39401f',
  steel: '#6d757e',
  dark: '#33451f',
  brown: '#4b3220',
};
const BUD = both2([
  [0, -0.5],
  [0.2, -0.22],
  [0.3, 0.05],
  [0.16, 0.32],
  [0, 0.55],
]);
/** Copper bud with a raised heart. */
const bud = (kit, chart, at, size, gap, skin, on) =>
  emblem(kit, {
    chart,
    at,
    outline: BUD,
    size,
    gap,
    high: 0.006,
    rim: 0.7,
    max: 0.1,
    zone: 'copper',
    skin,
    on,
  }).add(
    emblem(kit, {
      chart,
      at,
      outline: BUD,
      size: size * 0.62,
      gap: gap + 0.006,
      high: 0.007,
      rim: 0.2,
      max: 0.03,
      zone: 'gold',
      skin,
      on,
    }),
  );
const TONES = ['leaf', 'leaf2', 'leaf', 'leaf2', 'leaf3', 'leaf'];

async function chest(kit) {
  const { y, both } = kit;
  const out = new Soup();
  const seam = { w: 0.009, h: 0.004, zone: 'strap' };
  const cloth = { zone: 'cloth', cell: 'cloth', crease: 60, skin: { near: true, stiff: 0.2 } };
  out.add(
    paintedBreast(kit, 'glade', {
      side: VEST,
      ends: 0.03,
      keel: 0,
      swell: 0.012,
      drop: 0,
      low: y.waist - 0.06,
      crease: 60,
      skin: { near: true, stiff: 0.2 },
      edge: seam,
    }),
  );
  out.add(
    backplate(kit, { ...cloth, side: VEST, keel: 0, low: y.waist - 0.05, gap: 0.016, edge: seam }),
  );
  out.add(neckCloth(kit, { up: 0.6, zone: 'green2', cell: 'cloth', repeat: [1, 1] }));
  // Skirt of the jerkin: cloth cut into points with a bark-brown border, leaves only sewn along the belt.
  const hang = legCloth(kit, { ...SHORT_SKIRT, follow: 0.92, calf: 0.1, blend: 0.12 });
  const points = (u) => Math.abs(((u * 6 + 0.5) % 1) * 2 - 1);
  out.add(
    plate(kit, {
      chart: seat(kit),
      closed: true,
      a: [0, 360],
      h: [(u) => y.hip - 0.2 - 0.075 * points(u), y.waist - 0.02],
      uLines: Array.from({ length: 23 }, (_, i) => (i + 1) / 24),
      nv: 3,
      gap: 0.016,
      flare: (u, v) => 0.055 * (1 - v) + 0.008 * (1 - v) * points(u),
      zone: 'cloth',
      cell: 'cloth',
      repeat: [2, 1],
      skin: hang,
      wall: ['bottom'],
      thick: 0.006,
      lining: 'dark',
      crease: 60,
      edge: { bottom: { w: 0.013, h: 0.003, zone: 'strap' } },
    }),
  );
  const hip = shape(
    kit.charts.torso,
    (r, a, h) =>
      Math.max(r, 0.11) +
      0.02 * smooth(y.waist, y.hip - 0.08, h) +
      0.016 * smooth(y.waist, y.hip, h) * Math.max(0, -cos(a)),
  );
  for (let i = 0; i < 10; i += 1) {
    const a = 58 + (i % 5) * 16 + (i > 4 ? 180 : 0) - 14;
    out.add(
      leaf(kit, {
        chart: hip,
        a,
        h: y.waist - 0.062,
        long: 0.12 * (0.9 + 0.25 * kit.random()),
        wide: 0.056,
        gap: 0.04,
        lift: 0.024,
        bend: 0.008,
        turn: (kit.random() - 0.5) * 16,
        zone: TONES[Math.floor(kit.random() * 6)],
        skin: hang,
      }),
    );
  }
  out.add(belt(kit, { wide: 0.044, gap: 0.044, at: -0.045 }));
  out.add(
    bud(kit, hipChart(kit), [0, y.waist - 0.05], 0.11, 0.074, { pelvis: 0.7, spine_01: 0.3 }),
  );

  // Mantle: leaves over the shoulders, then a ring of them around the neck.
  const ball = shoulderChart(kit, { size: 1.04 });
  const side = new Soup();
  const arm = (w) => ({ clavicle_l: (1 - w) * 0.8, spine_03: (1 - w) * 0.2, upperarm_l: w });
  for (const [list, e, long, wide, gap, w] of [
    [[-34, -8, 18, 44, 70, 96, 122, 148, 174, 200], 14, 0.095, 0.058, 0.016, 0.7],
    [[-24, 6, 36, 66, 96, 126, 156, 186], 40, 0.095, 0.062, 0.026, 0.5],
  ]) {
    for (const a of list)
      side.add(
        leaf(kit, {
          chart: ball,
          a,
          h: e + (kit.random() - 0.5) * 6,
          long: long * (0.92 + 0.18 * kit.random()),
          wide,
          gap,
          lift: 0.034,
          bend: 0.012,
          turn: (kit.random() - 0.5) * 16,
          zone: TONES[Math.floor(kit.random() * 6)],
          skin: arm(w),
        }),
      );
  }
  side.add(
    strap(kit, {
      chart: kit.charts.forearm,
      path: [
        [0, 0.02],
        [120, 0.022],
        [240, 0.022],
        [360, 0.02],
      ],
      width: 0.02,
      zone: 'strap',
      nu: 8,
      bevel: 0,
      gap: 0.014,
      wall: false,
      skin: { lowerarm_l: 0.6, upperarm_l: 0.4 },
    }),
  );
  out.add(both(side));
  const { yoke } = neckCharts(kit);
  const n = 18;
  for (let i = 0; i < n; i += 1) {
    const a = ((i + 0.5) / n) * 360;
    // Free in front: the lacing and the painted collar of leaves show there.
    if (Math.abs(((a + 180) % 360) - 180) < 34) continue;
    out.add(
      leaf(kit, {
        chart: yoke,
        a,
        h: y.neck - 0.012,
        long: 0.1 * (0.92 + 0.16 * kit.random()),
        wide: 0.062,
        gap: 0.014,
        lift: 0.02,
        bend: 0.01,
        turn: (kit.random() - 0.5) * 12,
        zone: TONES[Math.floor(kit.random() * 6)],
        skin: { spine_03: 0.92, neck_01: 0.08 },
      }),
    );
  }
  // Short forest cloak with a leafy hem.
  const teeth = (u) => 0.09 * Math.abs(((u * 6 + 0.5) % 1) * 2 - 1);
  out.add(
    paintedCape(kit, 'glade', {
      low: y.hip - 0.24,
      half: [56, 46],
      fold: 3,
      depth: 0.018,
      trail: 0.13,
      backZone: 'dark',
      flat: true,
      rag: teeth,
      nu: 12,
      nv: 5,
    }),
  );
  const under = (await shirt(kit, { zone: 'green2' })).add(
    await sleeves(kit, { zone: 'green2', triangles: 220 }),
  );
  return tuck(kit, under, out).add(out);
}

function hands(kit) {
  const { charts, len, both } = kit;
  const L = len.forearm;
  const out = new Soup();
  out.add(
    cuff(kit, {
      zone: 'leather',
      cell: 'leather',
      from: 0.22,
      flare: 0.012,
      edge: {
        bottom: { w: 0.01, h: 0.004, zone: 'strap' },
        top: { w: 0.009, h: 0.004, zone: 'strap' },
      },
    }),
  );
  for (const [a, h, z] of [
    [50, 0.34, 'leaf2'],
    [130, 0.34, 'leaf'],
    [90, 0.3, 'leaf3'],
  ])
    out.add(
      leaf(kit, {
        chart: charts.forearm,
        a,
        h: L * h,
        down: 1,
        long: 0.15,
        wide: 0.066,
        gap: 0.02,
        lift: 0.014,
        bend: 0.008,
        zone: z,
        skin: { lowerarm_l: 1 },
      }),
    );
  out.add(
    limbStrap(kit, charts.forearm, L * 0.42, [0, 360], {
      gap: 0.03,
      skin: { lowerarm_l: 1 },
      nu: 8,
    }),
  );
  out.add(bud(kit, charts.forearm, [90, L * 0.42], 0.066, 0.036, { lowerarm_l: 1 }));
  for (const [a, z] of [
    [62, 'leaf2'],
    [118, 'leaf'],
    [90, 'leaf3'],
  ])
    out.add(
      leaf(kit, {
        chart: charts.hand,
        a,
        h: -0.008,
        down: 1,
        long: len.hand * 0.95,
        wide: 0.05,
        gap: 0.012,
        lift: 0.008,
        bend: 0.006,
        zone: z,
        skin: { hand_l: 1 },
      }),
    );
  return both(out);
}

async function legs(kit) {
  const { len, both } = kit;
  const base = tucked(
    kit,
    await kit.simplify(kit.leftOf(await kit.vendor('Ranger_Legs')).paint({ zone: 'bark' }), 440),
  );
  const cloth = trouserChart(kit, base);
  const own = new Soup();
  const pad = knee(kit, {
    zone: 'leather',
    cell: 'leather',
    size: 1.16,
    point: 34,
    spike: 0.02,
    wings: null,
    edge: { all: { w: 0.009, h: 0.004, zone: 'copper' } },
  });
  own.add(pad);
  own.add(
    bud(kit, kneeChart(kit, 1.16), [14, 2], 0.062, 0.003, { thigh_l: 0.5, calf_l: 0.5 }, pad),
  );
  for (const f of [0.5, 0.66])
    own.add(
      limbStrap(kit, cloth, len.thigh * f, [0, 360], {
        gap: 0.007,
        skin: { thigh_l: 1 },
        nu: 9,
        width: 0.022,
        buckle: f > 0.6 ? 0.1 : undefined,
      }),
    );
  return base.add(both(own));
}

async function feet(kit) {
  const S = kit.len.shin;
  const shin = kit.charts.shin;
  const boot = await shoe(kit, { zone: 'leather', triangles: 440 });
  const own = new Soup();
  for (let i = 0; i < 9; i += 1)
    own.add(
      leaf(kit, {
        chart: shin,
        a: i * 40 + 8,
        h: S * 0.04,
        down: 1,
        long: 0.1,
        wide: 0.062,
        gap: 0.03,
        lift: 0.024,
        bend: 0.01,
        zone: TONES[i % 6],
        skin: { calf_l: 1 },
      }),
    );
  own
    .add(limbStrap(kit, shin, S * 0.52, [0, 360], { gap: 0.022, skin: { calf_l: 1 }, nu: 9 }))
    .add(limbStrap(kit, shin, S * 0.76, [0, 360], { gap: 0.022, skin: { calf_l: 1 }, nu: 9 }));
  own.add(bud(kit, shin, [14, S * 0.5], 0.075, 0.034, { calf_l: 1 }));
  own.add(
    footSlabs(kit, boot, {
      count: 2,
      zone: 'leather',
      cell: 'leather',
      edge: { top: { w: 0.008, h: 0.003, zone: 'copper' } },
    }),
  );
  return boot.add(kit.both(own));
}

async function head(kit) {
  const hood = brow(
    kit,
    grow(
      (await kit.simplify(await kit.vendor('Ranger_Head_Hood'), 760)).paint({ zone: 'cloth' }),
      0.007,
    ),
  );
  // A row of leaves sewn along the back of the hood, a seam over the crown.
  const box = hood.bounds();
  const chart = castDome(kit, hood, [0, box.max[1] - 0.13, (box.min[2] + box.max[2]) / 2 - 0.01]);
  const own = new Soup();
  for (const [a, e, z] of [
    [140, 6, 'leaf2'],
    [172, 14, 'leaf'],
    [108, 0, 'leaf'],
  ])
    own.add(
      leaf(kit, {
        chart,
        a,
        h: e,
        long: 0.12,
        wide: 0.075,
        gap: 0.005,
        lift: 0.012,
        bend: 0.01,
        zone: z,
        skin: { Head: 0.8, neck_01: 0.2 },
      }),
    );
  return hood.add(kit.both(own));
}

export default {
  family: 'glade',
  palette,
  async build(kit) {
    return {
      head: { soup: await head(kit), hair: 'hood' },
      chest: { soup: await chest(kit) },
      legs: { soup: await legs(kit) },
      hands: { soup: (await glove(kit, { zone: 'green2' })).add(hands(kit)) },
      feet: { soup: await feet(kit) },
    };
  },
};
