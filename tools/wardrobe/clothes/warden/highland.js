/**
 * HIGHLAND (level 14): bright steel of the northern pastures, after its painted icons. A great white fur collar, dark red wool with
 * embroidered borders, low round shoulders that hide under it, a horned helmet with an open T, fur at wrists, knees and boots.
 */
import {
  backplate,
  belt,
  closedHelm,
  cos,
  cuff,
  elbow,
  emblem,
  footSlabs,
  furRoll,
  glove,
  greave,
  handSlabs,
  HEAD,
  helm,
  hipChart,
  knee,
  legCloth,
  lerp,
  limbStrap,
  mantleChart,
  calfPlate,
  neckCloth,
  paintedBreast,
  paintedCape,
  pauldron,
  plate,
  pointOn,
  ringOf,
  seat,
  shirt,
  shoe,
  shoulderChart,
  sin,
  sleeve,
  sleeves,
  smooth,
  Soup,
  tasset,
  tent,
  thighs,
  through,
  trouserChart,
  tucked,
  tube,
  tuck,
  SHORT_SKIRT,
} from './helpers.js';

const palette = {
  steel: '#7c8287',
  dome: '#6e7479',
  dark: '#5a5f65',
  trim: '#989ea2',
  brass: '#a8803a',
  wool: '#6a2320',
  wool2: '#521c1a',
  hem: '#d8b98a',
  fur: '#c6c3be',
  furShade: '#98938d',
  leather: '#4d3524',
  strap: '#6b482c',
  lining: '#4a3a33',
  mail: '#6b727a',
  horn: '#b79a6c',
  cloth: '#561b1a',
};
/** Round clasp with three peaks. */
const PEAKS = [
  [-0.62, -0.42],
  [0.62, -0.42],
  [0.36, 0.1],
  [0.24, -0.06],
  [0.0, 0.56],
  [-0.22, 0.0],
  [-0.34, 0.16],
];
const clasp = (kit, chart, at, size, gap, skin) =>
  emblem(kit, {
    chart,
    at,
    outline: ringOf(10),
    size,
    gap,
    high: 0.009,
    rim: 0.6,
    max: 0.05,
    zone: 'brass',
    skin,
  }).add(
    emblem(kit, {
      chart,
      at,
      outline: PEAKS,
      size: size * 0.95,
      gap: gap + 0.009,
      high: 0.004,
      max: 0.06,
      zone: 'trim',
      skin,
    }),
  );

function chest(kit) {
  const { y, both } = kit;
  const out = new Soup();
  const front = paintedBreast(kit, 'highland', { keel: 0.024, edge: { w: 0.01, h: 0.004 } });
  out.add(front);
  out.add(backplate(kit, {}));
  // Fur: a full collar over the shoulders, thick behind the neck.
  const { chart: mantle, skin: lies } = mantleChart(kit);
  // Hem of the fur: a point on the breast, long over the arms, straight behind.
  const reach = (a) => 0.02 * Math.max(0, cos(a)) ** 3 + 0.03 * Math.abs(sin(a)) ** 3;
  out.add(
    furRoll(kit, {
      chart: mantle,
      locks: 34,
      gap: 0.016,
      ragged: 0.03,
      skin: lies,
      lines: 2,
      rows: [
        [y.neck - 0.045, (a) => y.neck - 0.13 - reach(a), 0.022, 'furShade'],
        [y.neck - 0.012, (a) => y.neck - 0.088 - reach(a) * 0.8, 0.032],
        [y.neck + 0.024, (a) => y.neck - 0.036 - reach(a) * 0.4, 0.036],
      ],
    }),
  );
  // Wool scarf inside.
  out.add(
    plate(kit, {
      chart: kit.charts.neck,
      closed: true,
      a: [0, 360],
      h: [y.neck - 0.035, (u) => y.neck + 0.04 + 0.012 * cos(u * 360 + 180)],
      nu: 12,
      nv: 2,
      gap: 0.013,
      flare: (u, v) => 0.02 * (1 - v) ** 2,
      relief: (u, v) => 0.006 * Math.sin(v * 9 + u * 6),
      zone: 'wool',
      cell: 'cloth',
      skin: { neck_01: 0.6, spine_03: 0.4 },
      wall: ['top'],
      crease: 70,
    }),
  );

  out.add(neckCloth(kit, { zone: 'wool2', cell: 'cloth', repeat: [1, 1] }));

  const ball = shoulderChart(kit, { size: 1.0 });
  const side = new Soup();
  // Two round lames under the ends of the mantle.
  side.add(
    pauldron(kit, {
      chart: ball,
      ridge: 0.002,
      power: 1,
      point: 3,
      edge: { w: 0.011, h: 0.005 },
      rivet: { r: 0.007, zone: 'brass' },
      slabs: [
        {
          e: [-8, 90],
          a: [-34, 214],
          gap: 0.02,
          out: 0.016,
          arm: 0.6,
          plate: {
            rivets: [
              [0.2, 0.16],
              [0.4, 0.16],
              [0.6, 0.16],
              [0.8, 0.16],
            ],
          },
        },
        { e: [-42, 0], a: [-14, 194], gap: 0.01, out: 0.018, arm: 0.86, plate: { zone: 'dome' } },
      ],
    }),
  );
  side.add(
    sleeve(kit, {
      zone: 'wool',
      cell: 'cloth',
      to: 0.95,
      flare: (u, v) => 0.012 * v,
      repeat: [1, 1],
    }),
  );
  side.add(
    elbow(kit, {
      zone: 'wool',
      shade: () => 1.7,
      cell: 'cloth',
      edge: {},
      a: [0, 360],
      uLines: [0.17, 0.33, 0.5, 0.67, 0.83],
      relief: () => 0.004,
      gap: 0.004,
      crease: 80,
    }),
  );
  side.add(
    furRoll(kit, {
      chart: kit.charts.upperarm,
      rows: [[kit.len.upperarm * 0.84, kit.len.upperarm * 1.0, 0.02]],
      locks: 10,
      gap: 0.03,
      ragged: 0.018,
    }),
  );
  out.add(both(side));

  // Wool kilt with an embroidered hem, two steel hip plates, broad belt with the clasp of the peaks.
  const hang = legCloth(kit, { ...SHORT_SKIRT, follow: 0.92, calf: 0.1, blend: 0.07 });
  const pleat = (u, v) => 0.05 * (1 - v) + 0.009 * (1 - v) * Math.cos(u * 32 * Math.PI);
  const kilt = {
    chart: seat(kit),
    closed: true,
    a: [0, 360],
    gap: 0.013,
    crease: 60,
    skin: hang,
    wall: false,
  };
  const low = y.hip - 0.235;
  const cut = 0.045 / (y.waist - low);
  out.add(
    plate(kit, {
      ...kilt,
      h: [low + 0.045, y.waist],
      nu: 24,
      nv: 2,
      flare: (u, v) => pleat(u, cut + v * (1 - cut)),
      zone: 'wool',
      cell: 'cloth',
      repeat: [2, 1],
      shade: (u, v) => lerp(0.95, 1, v) + 0.1 * Math.cos(u * 32 * Math.PI),
    }),
  );
  out.add(
    plate(kit, {
      ...kilt,
      h: [low, low + 0.045],
      nu: 24,
      nv: 1,
      flare: (u, v) => pleat(u, v * cut) + 0.001,
      zone: 'hem',
      cell: 'hem',
      repeat: [6, 1],
      lining: 'lining',
    }),
  );
  out.add(both(tasset(kit, { half: [30, 92], low: 0.1, point: 0.03, gap: 0.03 })));
  out.add(
    belt(kit, {
      wide: 0.05,
      edge: {
        top: { w: 0.006, h: 0.002, zone: 'brass' },
        bottom: { w: 0.006, h: 0.002, zone: 'brass' },
      },
    }),
  );
  out.add(
    clasp(kit, hipChart(kit), [0, y.waist - 0.05], 0.04, 0.055, { pelvis: 0.7, spine_01: 0.3 }),
  );
  // Short heavy cloak behind, fur along its hem.
  out.add(
    paintedCape(kit, 'highland', {
      low: y.hip - 0.24,
      half: [62, 50],
      fold: 3,
      depth: 0.018,
      trail: 0.14,
      backZone: 'wool2',
    }),
  );
  return out;
}

function hands(kit) {
  const { charts, len, both } = kit;
  const L = len.forearm;
  const out = new Soup();
  const guard = cuff(kit, { from: 0.24, flare: 0.016 });
  out.add(guard);
  out.add(
    furRoll(kit, {
      chart: charts.forearm,
      rows: [
        [L * 0.3, L * 0.14, 0.024, 'furShade'],
        [L * 0.2, L * 0.05, 0.026],
      ].reverse(),
      locks: 12,
      gap: 0.026,
      ragged: 0.018,
      skin: { lowerarm_l: 1 },
    }),
  );
  out.add(
    emblem(kit, {
      chart: charts.forearm,
      at: [90, L * 0.64],
      outline: PEAKS.map(([x, z]) => [x, -z]),
      size: 0.036,
      gap: 0.002,
      high: 0.004,
      max: 0.03,
      zone: 'dark',
      skin: { lowerarm_l: 1 },
      on: guard,
    }),
  );
  out.add(handSlabs(kit, { edge: { top: { w: 0.006, h: 0.003 } } }));
  return both(out);
}

async function legs(kit) {
  const base = tucked(
    kit,
    (await kit.simplify(kit.leftOf(await kit.vendor('Ranger_Legs')), 330)).paint({ zone: 'wool2' }),
  );
  const cloth = trouserChart(kit, base);
  const T = kit.len.thigh;
  const own = new Soup();
  own.add(
    thighs(kit, {
      flare: () => 0.007,
      rows: [
        [0.42, 0.76, 78],
        [0.66, 0.92, 72],
      ],
    }),
  );
  for (const f of [0.5, 0.7])
    own.add(limbStrap(kit, cloth, T * f, [90, 316], { skin: { thigh_l: 1 }, gap: 0.008 }));
  own.add(knee(kit, { size: 1.05, point: 22, spike: 0.03, zone: 'dome' }));
  return kit.cull(base, kit.both(own)).add(kit.both(own));
}

async function feet(kit) {
  const S = kit.len.shin;
  const boot = await shoe(kit, { zone: 'leather', triangles: 300 });
  const own = new Soup();
  own.add(greave(kit, { from: 0.3, to: 0.9, half: [70, 56] }));
  own.add(calfPlate(kit, { from: 0.24, to: 0.88, zone: 'dome' }));
  own.add(
    furRoll(kit, {
      chart: kit.charts.shin,
      rows: [
        [S * 0.12, S * 0.26, 0.024, 'furShade'],
        [S * 0.02, S * 0.17, 0.03],
      ],
      locks: 12,
      gap: 0.03,
      ragged: 0.026,
      skin: { calf_l: 1 },
    }),
  );
  own.add(footSlabs(kit, boot, { count: 3 }));
  return kit.cull(boot, kit.both(own)).add(kit.both(own));
}

function head(kit) {
  const h = helm(kit, { nose: true });
  const brow = (a) =>
    a < 90
      ? lerp(0.0, 0.028, smooth(0, 20, a)) - 0.004 * smooth(40, 80, a)
      : lerp(0.024, -0.01, smooth(90, 180, a));
  const cheek = (a) => lerp(-0.012, brow(80) + 0.004, smooth(30, 66, a));
  const chin = (a) => lerp(-0.156, -0.112, smooth(0, 75, a));
  const out = closedHelm(kit, {
    h,
    brow,
    cheek,
    chin,
    slit: (v) => lerp(7, 10, v),
    zones: { dome: 'dome' },
    edge: { w: 0.013, h: 0.006 },
    point: 0.022,
    keel: 0.016,
    coif: { h: [-0.17, -0.085], flare: () => -0.003 },
  });
  // Two bands over the crown and rivets on the brow.
  for (const c of [0])
    out.add(
      plate(kit, {
        chart: h.skull,
        a: [c - 9, c + 9],
        h: [h.elev(0.012) + 3, 88],
        nu: 2,
        nv: 4,
        gap: 0.017,
        relief: (u, v, a, e) =>
          0.016 * smooth(92, 55, e) +
          0.018 * Math.max(0, cos(a)) ** 12 * (1 - v) ** 2 +
          0.022 * smooth(48, 90, e) ** 2 +
          0.004 * tent(u),
        thick: 0.006,
        zone: 'trim',
        skin: HEAD,
        wall: ['left', 'right'],
      }),
    );
  // Horns: out of a brass socket, out, forwards and up.
  const from = pointOn(h.skull, 84, 24, 0.0);
  const path = through([
    from.toArray(),
    [from.x + 0.05, from.y + 0.012, from.z + 0.004],
    [from.x + 0.093, from.y + 0.05, from.z + 0.018],
    [from.x + 0.1, from.y + 0.105, from.z + 0.034],
    [from.x + 0.072, from.y + 0.155, from.z + 0.05],
  ]);
  const horn = tube(kit, {
    path,
    r: (t) => 0.034 * (1 - t) ** 0.7 + 0.001,
    sides: 8,
    segs: 8,
    zone: 'horn',
    cell: 'horn',
    skin: HEAD,
    shade: (u, v) => lerp(0.85, 1.25, v),
  });
  horn.add(
    tube(kit, {
      path: (t) => path(0.09 + 0.1 * t),
      r: () => 0.038,
      sides: 8,
      segs: 1,
      zone: 'brass',
      cell: 'trim',
      skin: HEAD,
      uv: () => [0.5, 0.5],
    }),
  );
  out.add(kit.both(horn));
  return out;
}

export default {
  family: 'highland',
  palette,
  async build(kit) {
    const armour = chest(kit);
    const under = tuck(
      kit,
      (await shirt(kit, { zone: 'wool2' })).add(await sleeves(kit, { zone: 'wool' })),
      armour,
    );
    return {
      head: { soup: head(kit), hair: 'none', beard: false },
      chest: { soup: under.add(armour) },
      legs: { soup: await legs(kit) },
      hands: { soup: (await glove(kit, { zone: 'leather' })).add(hands(kit)) },
      feet: { soup: await feet(kit) },
    };
  },
};
