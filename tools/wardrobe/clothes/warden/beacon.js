/**
 * BEACON (level 18): the last set of the kingdom's fire watch, after its painted icons. Deep blue enamel in gold borders, a golden
 * flame on the breast, the knees and the brow, one tall plate on each shoulder that rises like a tongue of fire, a high collar, a tabard and a
 * long cape that carries the sign.
 */
import {
  backplate,
  belt,
  both2,
  curve,
  calfPlate,
  closedHelm,
  cuff,
  fin,
  lowShoe,
  cuirassChart,
  elbow,
  emblem,
  footSlabs,
  glove,
  gorget,
  greave,
  handSlabs,
  HEAD,
  helm,
  hipChart,
  knee,
  kneeChart,
  lames,
  legCloth,
  lerp,
  neckCloth,
  paintedBreast,
  paintedCape,
  pauldron,
  plate,
  ringOf,
  seat,
  shirt,
  shoe,
  shoulderChart,
  sleeve,
  sleeves,
  smooth,
  Soup,
  tasset,
  tent,
  thighs,
  tuck,
} from './helpers.js';
import { FLAME } from './signs.js';

const palette = {
  steel: '#3a5078',
  deep: '#27354f',
  trim: '#a87a2c',
  gold: '#c08c34',
  gold2: '#8a6428',
  cloth: '#2b2a30',
  tabard: '#24304f',
  fire: '#5a241c',
  leather: '#3a2a22',
  strap: '#5a3d28',
  lining: '#39435c',
  mail: '#565d6b',
  ember: '#ffb347',
};
const ENAMEL = { cell: 'engraved', scale: 0.36 };
const GOLD = { w: 0.011, h: 0.005, zone: 'gold' };
/** The second gold: darker and thinner, for everything that is not a main border. */
const THIN = { w: 0.006, h: 0.003, zone: 'gold2' };

function chest(kit) {
  const { y, both } = kit;
  const out = new Soup();
  const torso = cuirassChart(kit);
  const front = paintedBreast(kit, 'beacon', { edge: GOLD, keel: 0.02 });
  out.add(front);
  out.add(backplate(kit, { ...ENAMEL, edge: THIN }));
  out.add(lames(kit, { back: true, count: 2, ...ENAMEL, zone: 'deep' }));
  out.add(
    gorget(kit, {
      ringUp: 0.052,
      yokeDrop: 0.03,
      yokeLow: 0.038,
      ring: {
        ...ENAMEL,
        zone: 'deep',
        edge: { top: GOLD },
        flare: (u, v) => 0.03 * (1 - v) ** 2 + 0.02 * v,
      },
      yoke: { ...ENAMEL, edge: { bottom: { ...GOLD, w: 0.013, step: true } } },
    }),
  );
  out.add(neckCloth(kit));

  // Shoulders: a round cap and a lower slab; behind the cap one tall plate rises in the shape of a flame.
  const ball = shoulderChart(kit, { size: 1.08, up: 0.004 });
  const side = new Soup();
  side.add(
    pauldron(kit, {
      chart: ball,
      ...ENAMEL,
      edge: GOLD,
      point: 16,
      ridge: 0.012,
      slabs: [
        { e: [6, 90], a: [-42, 222], gap: 0.026, out: 0.026, arm: 0.5 },
        {
          e: [-34, 16],
          a: [-16, 196],
          gap: 0.01,
          out: 0.022,
          arm: 0.82,
          plate: { zone: 'deep', edge: { bottom: THIN } },
        },
      ],
    }),
  );
  const b = kit.big;
  const s = kit.at('upperarm_l');
  const stand = {
    frame: kit.yFrame([s.x - 0.012 * b, s.y + 0.018, s.z - 0.004]),
    r: (a, h) => (0.082 + 0.52 * Math.max(h, 0)) * b,
  };
  // Three tongues over the angle, the highest over the arm.
  const tongues = curve([
    [0, 0.02],
    [0.08, 0.05],
    [0.18, 0.105],
    [0.24, 0.125],
    [0.31, 0.07],
    [0.4, 0.12],
    [0.5, 0.2],
    [0.55, 0.215],
    [0.63, 0.12],
    [0.7, 0.085],
    [0.78, 0.125],
    [0.82, 0.13],
    [0.92, 0.06],
    [1, 0.02],
  ]);
  side.add(
    plate(kit, {
      chart: stand,
      a: [-28, 196],
      h: [0.0, (u) => tongues(u) * b],
      uLines: [0.08, 0.18, 0.24, 0.31, 0.4, 0.5, 0.55, 0.63, 0.7, 0.78, 0.82, 0.92],
      nv: 2,
      gap: 0,
      relief: (u, v) => 0.008 * Math.sin(v * Math.PI),
      thick: 0.007,
      crease: 40,
      zone: 'steel',
      ...ENAMEL,
      edge: { top: { w: 0.013, h: 0.004, zone: 'gold' } },
      skin: { clavicle_l: 0.42, spine_03: 0.13, upperarm_l: 0.45 },
      lining: 'steel',
      wall: ['top', 'left', 'right'],
    }),
  );
  side.add(sleeve(kit, { zone: 'mail', to: 1.05 }));
  side.add(elbow(kit, { ...ENAMEL, edge: { top: THIN, bottom: THIN } }));
  out.add(both(side));

  // Tabard in front between the hip plates, skirt around, cape behind.
  const hang = legCloth(kit, { follow: 0.8, calf: 0.1, blend: 0.07, lag: 0 });
  out.add(
    plate(kit, {
      chart: seat(kit),
      closed: true,
      a: [0, 360],
      h: [y.hip - 0.13, y.waist],
      nu: 16,
      nv: 3,
      gap: 0.012,
      flare: (u, v) => 0.035 * (1 - v),
      repeat: [2, 1],
      thick: 0.006,
      zone: 'cloth',
      cell: 'cloth',
      skin: hang,
      wall: false,
      edge: { bottom: { w: 0.012, h: 0.002, zone: 'gold' } },
    }),
  );
  out.add(
    plate(kit, {
      chart: hipChart(kit, 0.035),
      a: [(v) => -lerp(20, 17, v), (v) => lerp(20, 17, v)],
      h: [(u) => y.hip - 0.27 - 0.05 * tent(u), y.waist - 0.05],
      uLines: [0.25, 0.5, 0.75],
      nv: 5,
      gap: 0.028,
      flare: (u, v) => 0.05 * (1 - v),
      relief: (u) => 0.006 * Math.cos((u - 0.5) * 4 * Math.PI),
      thick: 0.005,
      zone: 'tabard',
      cell: 'cloth',
      edge: {
        left: { w: 0.012, h: 0.002, zone: 'gold' },
        right: { w: 0.012, h: 0.002, zone: 'gold' },
        bottom: { w: 0.018, h: 0.002, zone: 'gold' },
      },
      skin: legCloth(kit, { follow: 0.85, calf: 0, blend: 0.16, lag: 0 }),
      wall: false,
      lining: 'lining',
      crease: 60,
    }),
  );
  for (const [half, low, gap, zone] of [
    [[26, 74], 0.09, 0.034, 'steel'],
    [[58, 112], 0.075, 0.026, 'deep'],
  ]) {
    out.add(
      both(
        tasset(kit, {
          half,
          low,
          point: 0.05,
          gap,
          zone,
          ...ENAMEL,
          edge: { bottom: { ...GOLD, w: 0.012 }, left: THIN, right: THIN },
        }),
      ),
    );
  }
  out.add(belt(kit, { wide: 0.04 }));
  const clasp = {
    chart: hipChart(kit),
    at: [0, y.waist - 0.05],
    skin: { pelvis: 0.7, spine_01: 0.3 },
  };
  out.add(
    emblem(kit, {
      ...clasp,
      outline: ringOf(12),
      size: 0.038,
      gap: 0.054,
      high: 0.01,
      rim: 0.7,
      max: 0.06,
      zone: 'gold2',
    }),
  );
  out.add(
    emblem(kit, {
      ...clasp,
      outline: ringOf(12),
      size: 0.029,
      gap: 0.062,
      high: 0.004,
      rim: 0.7,
      max: 0.06,
      zone: 'deep',
    }),
  );
  out.add(
    emblem(kit, {
      ...clasp,
      outline: FLAME,
      size: 0.05,
      gap: 0.067,
      high: 0.004,
      max: 0.06,
      zone: 'gold',
    }),
  );
  // Clasps that hold the cape.
  out.add(
    both(
      emblem(kit, {
        chart: torso,
        at: [37, y.chest + 0.1],
        outline: ringOf(8),
        size: 0.021,
        gap: 0.004,
        high: 0.011,
        rim: 0.45,
        max: 0.06,
        on: front,
      }),
    ),
  );
  out.add(
    paintedCape(kit, 'beacon', {
      low: y.knee + 0.02,
      half: [62, 46],
      fold: 4,
      depth: 0.02,
      trail: 0.2,
      gap: 0.062,
      backZone: 'fire',
    }),
  );
  return out;
}

function hands(kit) {
  const { charts, len, both } = kit;
  const L = len.forearm;
  const out = new Soup();
  const guard = cuff(kit, {
    ...ENAMEL,
    flare: 0.016,
    from: 0.2,
    edge: { bottom: { ...GOLD, w: 0.013 }, top: THIN },
  });
  out.add(guard);
  out.add(
    emblem(kit, {
      chart: charts.forearm,
      at: [90, L * 0.55],
      outline: FLAME.map(([x, z]) => [x, -z]),
      size: 0.13,
      gap: 0.004,
      high: 0.005,
      max: 0.035,
      skin: { lowerarm_l: 1 },
      on: guard,
    }),
  );
  out.add(handSlabs(kit, { ...ENAMEL, zone: 'deep', edge: { top: THIN } }));
  return both(out);
}

async function legs(kit) {
  const base = (await kit.skinTight((j) => /^(pelvis|thigh|calf)/.test(j), 0.006, 520)).paint({
    zone: 'cloth',
  });
  const T = kit.len.thigh;
  const own = new Soup();
  own.add(thighs(kit, { ...ENAMEL, zone: 'deep', edge: { bottom: THIN, top: THIN } }));
  own.add(
    plate(kit, {
      chart: kit.charts.thigh,
      a: [120, 268],
      h: [T * 0.36, T * 0.8],
      uLines: [0.25, 0.5, 0.75],
      nv: 1,
      gap: 0.013,
      relief: (u) => 0.006 * tent(u),
      thick: 0.007,
      zone: 'deep',
      ...ENAMEL,
      edge: { top: THIN, bottom: THIN },
      skin: { thigh_l: 1 },
      wall: false,
    }),
  );
  const cop = knee(kit, {
    ...ENAMEL,
    size: 1.04,
    point: 26,
    spike: 0.026,
    zone: 'deep',
    wings: ENAMEL,
    edge: { all: GOLD },
  });
  own.add(cop);
  own.add(
    emblem(kit, {
      chart: kneeChart(kit, 1.04),
      at: [14, 2],
      outline: FLAME,
      size: 0.1,
      gap: 0.003,
      high: 0.006,
      max: 0.03,
      skin: { thigh_l: 0.5, calf_l: 0.5 },
      on: cop,
    }),
  );
  return kit.cull(base, kit.both(own)).add(kit.both(own));
}

async function feet(kit) {
  const S = kit.len.shin;
  const boot = lowShoe(await shoe(kit, { zone: 'leather', triangles: 300 }), 0.2);
  const own = new Soup();
  own.add(calfPlate(kit, { ...ENAMEL, zone: 'deep', to: 0.9, edge: { top: THIN, bottom: THIN } }));
  const shin = greave(kit, { ...ENAMEL, from: 0.14, to: 0.9, edge: { all: { ...GOLD, w: 0.01 } } });
  own.add(shin);
  own.add(
    emblem(kit, {
      chart: kit.charts.shin,
      at: [8, S * 0.5],
      outline: FLAME.map(([x, z]) => [x, -z]),
      size: 0.17,
      gap: 0.004,
      high: 0.005,
      max: 0.05,
      skin: { calf_l: 1 },
      on: shin,
    }),
  );
  own.add(
    footSlabs(kit, boot, {
      count: 4,
      ...ENAMEL,
      each: (k) => ({ zone: k % 2 ? 'deep' : 'steel', edge: { top: THIN } }),
    }),
  );
  return kit.cull(boot, kit.both(own)).add(kit.both(own));
}

function head(kit) {
  const h = helm(kit, { nose: true });
  const brow = (a) =>
    a < 90
      ? lerp(0.006, 0.026, smooth(0, 16, a)) - 0.002 * smooth(30, 80, a)
      : lerp(0.024, -0.01, smooth(90, 180, a));
  const cheek = (a) => lerp(-0.013, brow(80) + 0.004, smooth(26, 62, a));
  const chin = (a) => lerp(-0.152, -0.118, smooth(0, 70, a));
  const out = closedHelm(kit, {
    h,
    brow,
    cheek,
    chin,
    zones: { dome: 'steel', face: 'steel', back: 'deep', edge: 'gold' },
    cell: 'engraved',
    scale: 0.36,
    edge: { w: 0.009, h: 0.005 },
    point: 0.026,
    keel: 0.014,
  });
  // The sign over the brow as on the icon: the flame grows out of the T of the visor and ends in a point above the crown.
  const top = h.cy + h.size.up;
  const z = h.cz;
  const line = [78, 60, 42, 24, 6].map((a) => [
    z + (h.size.front + 0.012) * Math.sin((a * Math.PI) / 180),
    h.cy + (h.size.up + 0.02) * Math.cos((a * Math.PI) / 180),
  ]);
  out.add(
    fin(kit, {
      outline: [
        ...line,
        [z - 0.03, top + 0.02],
        [z + 0.0, top + 0.1],
        [z + 0.048, top + 0.042],
        [z + 0.085, top + 0.0],
        [z + h.size.front + 0.022, h.cy + 0.075],
        [z + h.size.front + 0.034, h.cy + 0.028],
      ],
      thick: 0.013,
      max: 0.06,
      zone: 'gold',
      shade: (zz, yy) => lerp(0.85, 1.15, smooth(h.cy, top + 0.07, yy)),
    }),
  );
  out.add(
    emblem(kit, {
      chart: h.skull,
      at: [0, 24],
      outline: both2([
        [0, -0.42],
        [0.12, -0.34],
        [0.27, -0.16],
        [0.31, 0.06],
        [0.22, 0.42],
        [0.18, 0.14],
        [0.1, 0.05],
        [0.09, 0.4],
        [0, 0.95],
      ]),
      size: 0.115,
      gap: 0.027,
      high: 0.008,
      max: 0.05,
      skin: HEAD,
      follow: (a) => 0.013 * Math.max(0, Math.cos((a * Math.PI) / 180)) ** 10,
    }),
  );
  out.add(
    kit.both(
      emblem(kit, {
        chart: h.wall,
        at: [88, 0.0],
        outline: Array.from({ length: 8 }, (_, i) => [
          Math.sin((i / 8) * 2 * Math.PI),
          Math.cos((i / 8) * 2 * Math.PI),
        ]),
        size: 0.022,
        gap: 0.02,
        high: 0.012,
        rim: 0.4,
        skin: HEAD,
      }),
    ),
  );
  return out;
}

export default {
  family: 'beacon',
  palette,
  async build(kit) {
    const armour = chest(kit);
    const under = tuck(
      kit,
      (await shirt(kit, { zone: 'cloth' })).add(await sleeves(kit, { zone: 'cloth' })),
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
