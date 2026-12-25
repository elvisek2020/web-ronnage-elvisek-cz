/**
 * PLAIN (level 1): what everybody comes to the valley in, after its painted icons. A stitched leather cap, a cream quilted vest with toggles over a
 * linen shirt, a rope for a belt, wide wool trousers, work gloves, worn boots. No metal.
 */
import {
  backplate,
  cos,
  emblem,
  flank,
  glove,
  HEAD,
  hipChart,
  legCloth,
  lerp,
  limbStrap,
  neckCloth,
  onChart,
  paintedBreast,
  plate,
  seat,
  shape,
  SHORT_SKIRT,
  sleeves,
  smooth,
  Soup,
  tent,
  tube,
  tuck,
  VEST,
} from './helpers.js';

const palette = {
  quilt: '#a8977a',
  linen: '#8a8070',
  wool: '#59452f',
  cloth: '#59452f',
  cloth2: '#6b573d',
  leather: '#6b4429',
  cap: '#6e4629',
  capDark: '#4b2f1d',
  edge: '#553522',
  strap: '#553522',
  rope: '#a5834f',
  lining: '#4a3a2b',
  metal: '#8a7a5c',
  trim: '#8a7a5c',
  horn: '#8a6b45',
  glove: '#7c5736',
  steel: '#8a7a5c',
};

/** Linen shirt: tight on the trunk, long sleeves of the pack, gathered under the glove. `over` hides what it covers. */
export async function shirtOf(kit, over, { zone = 'linen', cowl = true } = {}) {
  const trunk = (await kit.skinTight((j) => /^(spine|clavicle|pelvis)/.test(j), 0.002, 420)).paint({
    zone,
  });
  if (!cowl)
    return tuck(kit, trunk.stay(flank(kit)), over).add(
      tuck(kit, await sleeves(kit, { zone, triangles: 340 }), over, 0.01),
    );
  // A folded linen band ends the shirt at the neck.
  const band = neckCloth(kit, {
    zone,
    cell: 'cloth',
    repeat: [1, 1],
    h: [kit.y.neck - 0.05, (u) => kit.y.neck + 0.034 - 0.03 * Math.max(0, cos(u * 360)) ** 2],
    gap: 0.012,
    thick: 0.008,
    relief: (u, v) => 0.004 * Math.sin(v * Math.PI),
  });
  return tuck(
    kit,
    trunk.filter(([, cy]) => cy < kit.y.neck + 0.005),
    over,
  )
    .add(tuck(kit, await sleeves(kit, { zone, triangles: 340 }), over, 0.01))
    .add(band);
}

async function chest(kit) {
  const { y } = kit;
  const out = new Soup();
  const quilt = {
    zone: 'quilt',
    cell: 'quilt',
    repeat: [1, 1],
    crease: 60,
    skin: { near: true, stiff: 0.25 },
    thick: 0.012,
    wall: ['left', 'right'],
  };
  const seam = { w: 0.012, h: 0.004, zone: 'edge' };
  // The vest with its three toggles is the painting of the item; back and skirt are quilted to match.
  out.add(
    paintedBreast(kit, 'plain', {
      side: VEST,
      ends: 0.035,
      keel: 0,
      swell: 0.012,
      drop: 0,
      low: y.waist - 0.06,
      neckDrop: 0.045,
      top: y.shoulder + 0.045,
      gap: 0.022,
      crease: 60,
      skin: { near: true, stiff: 0.25 },
      thick: 0.012,
      edge: seam,
    }),
  );
  out.add(
    backplate(kit, { ...quilt, side: VEST, keel: 0, low: y.waist - 0.05, gap: 0.02, edge: seam }),
  );
  const hang = legCloth(kit, { ...SHORT_SKIRT, follow: 0.9, calf: 0, blend: 0.13 });
  // The skirt of the vest: one side over the other, a straight hem.
  const low = y.hip - 0.19;
  const flare = (h) => 0.045 * (1 - (h - low) / (y.waist - 0.03 - low));
  out.add(
    plate(kit, {
      chart: seat(kit),
      closed: true,
      a: [0, 360],
      h: [low, y.waist - 0.03],
      nu: 18,
      nv: 3,
      gap: 0.02,
      flare: (u, v, a, h) => flare(h) + 0.005 * (1 - v) * cos(u * 360 * 7),
      zone: 'quilt',
      cell: 'quilt',
      repeat: [3, 1],
      skin: hang,
      thick: 0.01,
      crease: 60,
      edge: { bottom: { w: 0.014, h: 0.004, zone: 'edge' } },
      wall: ['bottom'],
      lining: 'lining',
    }),
  );
  out.add(
    plate(kit, {
      chart: shape(seat(kit), (r, a, h) => r + 0.022 + flare(h)),
      a: [(v) => lerp(-3.4, -4.5, v), (v) => lerp(1.6, 1.5, v)],
      h: [low, y.waist - 0.05],
      nu: 1,
      nv: 3,
      gap: 0.004,
      zone: 'edge',
      cell: 'leather',
      skin: hang,
      wall: ['left', 'right'],
      thick: 0.006,
    }),
  );
  // Rope around the waist, knotted, and a pouch.
  const hip = hipChart(kit);
  const ring = Array.from({ length: 17 }, (_, i) => [
    i * 22.5,
    y.waist - 0.05 - 0.01 * cos(i * 22.5),
    0.034,
  ]);
  const rope = (path, segs, r, skin) =>
    tube(kit, { path, r: () => r, sides: 5, segs, zone: 'rope', cell: 'rope', tile: segs, skin });
  const waist = { pelvis: 0.7, spine_01: 0.3 };
  out.add(rope(onChart(hip, ring), 20, 0.0105, waist));
  const swing = { pelvis: 0.55, thigh_l: 0.25, thigh_r: 0.2 };
  out.add(
    rope(
      onChart(hip, [
        [-3, y.waist - 0.05, 0.044],
        [-8, y.waist - 0.11, 0.05],
        [-9, y.waist - 0.19, 0.054],
      ]),
      4,
      0.008,
      swing,
    ),
  );
  out.add(
    rope(
      onChart(hip, [
        [3, y.waist - 0.05, 0.044],
        [7, y.waist - 0.1, 0.05],
        [6, y.waist - 0.155, 0.052],
      ]),
      3,
      0.008,
      swing,
    ),
  );
  out.add(
    rope(
      onChart(hip, [
        [-5, y.waist - 0.066, 0.045],
        [0, y.waist - 0.05, 0.054],
        [5, y.waist - 0.04, 0.045],
      ]),
      2,
      0.013,
      waist,
    ),
  );
  out.add(
    plate(kit, {
      chart: hip,
      a: [44, 78],
      h: [y.waist - 0.15, y.waist - 0.055],
      uLines: [0.25, 0.75],
      vLines: [0.3, 0.75],
      gap: 0.034,
      relief: (u, v) => 0.036 * Math.min(tent(u) * 3, 1) * Math.min(tent(v) * 2.6, 1),
      zone: 'leather',
      cell: 'leather',
      skin: { pelvis: 0.75, thigh_l: 0.25 },
      crease: 40,
      wall: false,
    }),
  );
  return (await shirtOf(kit, out)).add(out);
}

function hands(kit) {
  const L = kit.len.forearm;
  const out = new Soup();
  out.add(
    plate(kit, {
      chart: kit.charts.forearm,
      closed: true,
      a: [0, 360],
      h: [L * 0.6, L * 1.07],
      nu: 10,
      nv: 2,
      gap: 0.012,
      flare: (u, v) => 0.012 * (1 - v),
      thick: 0.006,
      zone: 'glove',
      cell: 'leather',
      edge: { bottom: { w: 0.01, h: 0.003, zone: 'edge' } },
      skin: 'near',
      lining: 'lining',
      wall: ['bottom'],
      crease: 60,
    }),
  );
  return kit.both(out);
}

async function feet(kit) {
  const boots = (await kit.simplify(kit.leftOf(await kit.vendor('Peasant_Feet')), 660)).paint({
    zone: 'leather',
  });
  const S = kit.len.shin;
  const own = new Soup();
  for (const f of [0.5, 0.72])
    own.add(
      limbStrap(kit, kit.charts.shin, S * f, [0, 360], {
        gap: 0.026,
        skin: { calf_l: 1 },
        nu: 9,
        width: 0.022,
        buckle: f > 0.6 ? undefined : 0.18,
        zone: 'capDark',
      }),
    );
  return boots.add(kit.both(own));
}

function head(kit) {
  const { headBox } = kit;
  const cz = (headBox.min[2] + headBox.max[2]) / 2 - 0.014;
  const cy = headBox.max[1] - 0.09;
  // Roomy: the short hair stays under it, long hair comes out below.
  const cap = kit.dome([0, cy, cz], {
    x: headBox.max[0] + 0.012,
    up: 0.108,
    down: 0.16,
    front: headBox.max[2] - cz - 0.004,
    back: cz - headBox.min[2] + 0.02,
  });
  const out = new Soup();
  const rim = (a) => 14 * Math.max(0, cos(a)) - 14 * Math.max(0, -cos(a)) + 2;
  // Panels sewn together: a soft bulge between the seams.
  const puff = (a) => 0.007 * Math.abs(cos(a * 2 + 90)) ** 0.6;
  const crown = plate(kit, {
    chart: cap,
    closed: true,
    a: [0, 360],
    h: [(u) => rim(u * 360), 90],
    nu: 16,
    nv: 4,
    gap: 0.016,
    relief: (u, v, a, e) =>
      puff(a) * smooth(88, 50, e) +
      0.02 * Math.sin(Math.PI * Math.min(v * 1.5, 1)) * (0.75 + 0.5 * cos(a + 150)) -
      0.012 * smooth(62, 90, e),
    zone: 'cap',
    cell: 'leather',
    scale: 0.4,
    skin: HEAD,
    wall: ['bottom'],
    thick: 0.012,
    crease: 60,
    shade: (u, v) => 0.92 + 0.12 * v,
  });
  out.add(crown);
  out.add(
    plate(kit, {
      chart: cap,
      closed: true,
      a: [0, 360],
      h: [(u) => rim(u * 360) - 3, (u) => rim(u * 360) + 10],
      nu: 16,
      nv: 1,
      gap: 0.021,
      zone: 'capDark',
      cell: 'leather',
      skin: HEAD,
      wall: ['bottom', 'top'],
      thick: 0.007,
      crease: 60,
    }),
  );
  // Peak.
  const peak = plate(kit, {
    chart: cap,
    a: [-58, 58],
    h: [(u) => rim(lerp(-58, 58, u)) + 1, (u) => rim(lerp(-58, 58, u)) + 5],
    nu: 8,
    vLines: [],
    nv: 2,
    gap: 0.02,
    zone: 'cap',
    cell: 'leather',
    skin: HEAD,
    // v = 1 at the band, v = 0 out over the brow.
    flare: (u, v) => 0.036 * (1 - v) * Math.max(0, Math.sin(Math.PI * u)) ** 0.55,
    relief: (u, v) => -0.014 * (1 - v) * tent(u),
    thick: 0.006,
    lining: 'capDark',
    edge: { bottom: { w: 0.008, h: 0.002, zone: 'capDark' } },
    wall: ['bottom'],
    crease: 60,
  });
  out.add(peak);
  // Stitches across the seam in front.
  for (let i = 0; i < 4; i += 1)
    out.add(
      emblem(kit, {
        chart: cap,
        at: [0, 30 + i * 12],
        outline: [
          [-0.017, -0.0025],
          [0.017, -0.0045],
          [0.017, 0.001],
          [-0.017, 0.003],
        ],
        gap: 0.001,
        high: 0.003,
        max: 0.1,
        zone: 'rope',
        cell: 'rope',
        on: crown,
      }),
    );
  return out;
}

export default {
  family: 'plain',
  palette,
  dye: ['linen', 'wool'],
  async build(kit) {
    return {
      head: { soup: head(kit), hair: 'cap' },
      chest: { soup: await chest(kit) },
      legs: {
        soup: (await kit.simplify(await kit.vendor('Peasant_Legs'), 860)).paint({ zone: 'wool' }),
      },
      hands: { soup: (await glove(kit, { zone: 'glove', triangles: 340 })).add(hands(kit)) },
      feet: { soup: await feet(kit) },
    };
  },
};
