/**
 * WORKDAY: what people of the land work in, never a player: a cream quilted vest with toggles over a linen shirt, a linen kerchief, a rope for a
 * belt, wide wool trousers, work gloves, worn boots. No metal, no colour of anybody. Until 29 December 2026 the first clothes of the warden looked
 * so; the drowned watch, the stokers and their like keep it (`person.simple` in content/mobs). Nothing for the head.
 */
import {
  backplate,
  bridged,
  cos,
  cuirassChart,
  drape,
  glove,
  hipChart,
  legCloth,
  lerp,
  limbStrap,
  loose,
  mantleChart,
  onChart,
  paintedBreast,
  plate,
  remap,
  seat,
  shape,
  shirtOf,
  SHORT_SKIRT,
  smooth,
  Soup,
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
  /** Boots: lighter than the pouch. */
  leather2: '#7a4f2e',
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

/** The vest under the kerchief: its corners on the shoulders come in towards the neck. */
function narrowed(kit, vest) {
  const out = vest.clone();
  const edge = kit.at('upperarm_l').x * 0.76;
  const { shoulder } = kit.y;
  for (let c = 0; c < out.zone.length; c += 1) {
    const [x, y] = [out.pos[c * 3], out.pos[c * 3 + 1]];
    const over = Math.abs(x) - edge;
    const share = smooth(shoulder - 0.09, shoulder - 0.02, y);
    if (over <= 0 || share === 0) continue;
    out.pos[c * 3] = Math.sign(x) * (edge + over * lerp(1, 0.1, share));
    out.pos[c * 3 + 1] = y - 0.03 * share * Math.min(over / 0.03, 1);
  }
  return out;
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
      chart: loose(kit, cuirassChart(kit)),
      side: VEST,
      ends: 0.035,
      nu: 13,
      nv: 8,
      keel: 0,
      swell: 0.004,
      drop: 0,
      low: y.waist - 0.06,
      neckDrop: 0.02,
      // It ends under the kerchief: nothing of it at the neck.
      top: y.shoulder + 0.004,
      gap: 0.022,
      crease: 60,
      skin: { near: true, stiff: 0.25 },
      thick: 0.012,
      edge: seam,
    }),
  );
  out.add(
    backplate(kit, {
      ...quilt,
      side: VEST,
      keel: 0,
      low: y.waist - 0.05,
      top: y.shoulder + 0.015,
      gap: 0.02,
      edge: seam,
    }),
  );
  const hang = legCloth(kit, { ...SHORT_SKIRT, follow: 0.9, calf: 0, blend: 0.13, hold: 0.13 });
  // The skirt of the vest: one side over the other, a straight hem.
  const low = y.hip - 0.19;
  const flare = (h) => 0.045 * (1 - (h - low) / (y.waist - 0.03 - low));
  out.add(
    plate(kit, {
      chart: bridged(seat(kit)),
      closed: true,
      a: [0, 360],
      h: [low, y.waist - 0.03],
      nu: 20,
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
      // On the side of the weapon: the shield hangs over the other hip.
      a: [-80, -46],
      h: [y.waist - 0.15, y.waist - 0.055],
      nu: 6,
      nv: 5,
      gap: 0.03,
      // A soft bag, fuller below, its flap a little proud.
      relief: (u, v) =>
        0.036 *
          Math.sin(Math.PI * u) ** 0.55 *
          Math.sin(Math.PI * Math.min(0.1 + v * 0.8, 1)) ** 0.6 +
        (v > 0.55 ? 0.004 : 0),
      zone: 'leather',
      cell: 'leather',
      skin: { pelvis: 0.75, thigh_r: 0.25 },
      crease: 70,
      wall: false,
    }),
  );
  const linen = kerchief(kit);
  // What lies under the kerchief is drawn in, or it would stand out of it.
  const under = tuck(kit, narrowed(kit, out), linen, 0.02, { whole: true });
  const all = under.add(linen);
  return (await shirtOf(kit, all, { drawn: true })).add(all);
}

/** A linen kerchief laid round the neck and over both shoulders, its point on the breast. */
function kerchief(kit) {
  const { y } = kit;
  const { chart: wide, skin: lie } = mantleChart(kit, { out: 0.056, rise: 0.036 });
  // It lies on the shoulders and is not sewn to the sleeves: a turned arm takes it along only a little.
  const skin = (p) => {
    const mix = lie(p);
    for (const side of ['l', 'r']) {
      const arm = mix[`upperarm_${side}`];
      if (arm === undefined) continue;
      mix[`upperarm_${side}`] = arm * 0.32;
      mix[`clavicle_${side}`] = (mix[`clavicle_${side}`] ?? 0) + arm * 0.36;
      mix.spine_03 = (mix.spine_03 ?? 0) + arm * 0.32;
    }
    return mix;
  };
  const side = (a) => Math.abs(Math.sin((a * Math.PI) / 180));
  const front = (a) => Math.max(0, cos(a));
  const low = (a) =>
    y.neck - 0.066 - 0.056 * side(a) ** 3 - 0.062 * front(a) ** 5 - 0.03 * front(a + 180) ** 3;
  const laid = drape(kit, {
    top: (a) => y.neck + 0.04 - 0.034 * front(a) ** 2,
    low,
    // Close round the neck above, or one would look into it.
    inner: (a, h) => kit.charts.neck.r(a, h) + 0.013,
    outer: (a, h) => wide.r(a, h) + 0.02,
    clear: 0.024,
  });
  // Folds run round the neck and die out towards the hem, where it falls in a few soft waves.
  const folds = (u, v, a) =>
    0.0052 *
      Math.sin(v * 11 + 1.7 * Math.sin(u * 2 * Math.PI) + 0.6 * cos(a * 3)) *
      smooth(0.25, 0.7, v) +
    0.0045 * cos(a * 9 + 40) * (1 - v) ** 1.5;
  return plate(kit, {
    ...laid,
    closed: true,
    nu: 30,
    nv: 6,
    gap: 0,
    relief: folds,
    zone: 'linen',
    cell: 'cloth',
    repeat: [3, 1],
    skin,
    thick: 0.008,
    lining: 'linen',
    edge: { bottom: { w: 0.009, h: 0.0025, zone: 'cloth2' } },
    wall: ['bottom', 'top'],
    crease: 80,
  });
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
      gap: 0.019,
      flare: (u, v) => 0.01 * (1 - v),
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

/** Cloth or leather round the legs, both alike: one width of the cell round each, there and back again on the way down. */
function wrapped(kit, soup, cell) {
  const { thigh, shin } = kit.charts;
  const [top, low] = [thigh.frame.o, shin.frame.o];
  const at = (p) => {
    const x = Math.abs(p.x) - lerp(low.x, top.x, smooth(low.y, top.y, p.y));
    const z = p.z - low.z;
    // On the foot the way goes on along the instep.
    const way = (kit.y.hip - p.y + Math.hypot(x, z) * smooth(kit.y.ankle + 0.05, 0, p.y)) * 1.9;
    return [Math.atan2(x, -z) / (2 * Math.PI) + 0.5, Math.abs((((way % 2) + 2) % 2) - 1)];
  };
  at.wrap = 1;
  return remap(kit, soup, cell, at);
}

async function feet(kit) {
  const form = await kit.simplify(
    kit.leftOf(await kit.vendor('Peasant_Feet', { bare: true })),
    600,
  );
  const boots = wrapped(kit, form.paint({ zone: 'leather2' }), 'leather');
  const S = kit.len.shin;
  const own = new Soup();
  for (const f of [0.5, 0.72])
    own.add(
      limbStrap(kit, kit.charts.shin, S * f, [0, 360], {
        gap: 0.017,
        skin: { calf_l: 1 },
        nu: 12,
        width: 0.022,
        buckle: f > 0.6 ? undefined : 0.18,
        zone: 'capDark',
      }),
    );
  return boots.add(kit.both(own));
}

async function legs(kit) {
  const form = await kit.simplify(await kit.vendor('Peasant_Legs', { bare: true }), 780);
  return wrapped(kit, form.paint({ zone: 'wool' }), 'cloth');
}

export default {
  family: 'workday',
  palette,
  async build(kit) {
    return {
      chest: { soup: await chest(kit) },
      legs: { soup: await legs(kit) },
      hands: { soup: (await glove(kit, { zone: 'glove', triangles: 300 })).add(hands(kit)) },
      feet: { soup: await feet(kit) },
    };
  },
};
