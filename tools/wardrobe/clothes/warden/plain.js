/**
 * PLAIN (level 1): what everybody comes to the valley in, a hero out of a ballad. A doublet cut to the figure in the player's colour, its seams and
 * its woven rhombs painted (cell `tailor`), piped with brass; a broad belt at the waist, a linen shirt rolled up over the elbows, a short cape over the
 * left shoulder, close trousers, boots with a turned top. The stitched leather cap is the one of its painted icon.
 */
import {
  ball,
  booted,
  bridged,
  brightSleeve,
  clamp,
  cos,
  curve,
  cutFingers,
  emblem,
  fitted,
  girded,
  glove,
  HEAD,
  hipChart,
  inSleeve,
  legCloth,
  lerp,
  limbStrap,
  neckCharts,
  neckCloth,
  plate,
  pointOn,
  remap,
  ringOf,
  seat,
  shape,
  shoe,
  SHORT_SKIRT,
  sin,
  slimArm,
  smooth,
  softFold,
  Soup,
  strap,
  tent,
  tuck,
} from './helpers.js';
import { backCloth } from '../../lib/cloth.js';
import { collarTo, mageCharts, mantleSkin } from '../mage/helpers.js';

const palette = {
  doublet: '#aca89e',
  cape: '#7f7b74',
  capeLining: '#a08a63',
  shirt: '#b3a283',
  trousers: '#5d5852',
  booted: '#2c2019',
  cap: '#6e4629',
  capDark: '#4b2f1d',
  leather: '#6f4327',
  leather2: '#8a5a36',
  strap: '#4a2d1c',
  glove: '#6a4128',
  dark: '#3a2417',
  gold: '#c09a4e',
  trim: '#c09a4e',
  jewel: '#7d2230',
  rope: '#a5834f',
  lining: '#3b2c20',
  bare: '#949494',
};
const PIPE = { w: 0.0075, h: 0.0035, zone: 'gold' };
const GOLD = { w: 0.012, h: 0.004, zone: 'gold' };
/** Weights of what is girded round the waist. */
const GIRDLE = { spine_01: 0.6, pelvis: 0.25, spine_02: 0.15 };
/** How much slimmer the upper arm is in its sleeve than in the files: strong, not swollen. */
const slimOf = (kit) => (kit.sturdy ? 0.14 : 0.05);
/** The narrowest place of both bodies: there sits the belt, so the legs are long. */
const waistOf = (kit) => kit.y.waist + 0.068;

/** Coordinates of the cell `tailor` for a soup of the trunk, both halves alike; the sleeves take a piece of it without seams. */
function tailored(kit, soup) {
  const { y } = kit;
  const { o } = kit.charts.torso.frame;
  const [low, high] = [y.hip - 0.1, y.neck - 0.005];
  const arm = kit.frames.upperarm;
  const names = kit.rig.joints;
  const isArm = (t) => {
    let sum = 0;
    for (let k = t * 12; k < t * 12 + 12; k += 1)
      if (/^(upper|lower)arm/.test(names[soup.joint[k]])) sum += soup.weight[k];
    return sum > 1.5;
  };
  const trunk = remap(
    kit,
    soup.filter((_, t) => !isArm(t)),
    'tailor',
    (p) => [
      Math.min(Math.abs(Math.atan2(p.x - o.x, p.z - o.z)) / Math.PI, 0.9999),
      Math.min(Math.max((p.y - low) / (high - low), 0), 0.9999),
    ],
  );
  const sleeves = remap(
    kit,
    soup.filter((_, t) => isArm(t)),
    'tailor',
    (p) => {
      const d = p.clone().sub(arm.o);
      const h = d.dot(arm.up);
      d.addScaledVector(arm.up, -h);
      return [
        0.13 + (0.055 * d.dot(arm.fwd)) / Math.max(d.length(), 1e-6),
        clamp(0.72 - 1.3 * h, 0.45, 0.8),
      ];
    },
  );
  return trunk.add(sleeves);
}

async function chest(kit) {
  const { y } = kit;
  const waist = waistOf(kit);
  const out = new Soup();
  const mantle = cape(kit);
  // One layer to the short sleeves; under the cape it lies deeper, so that no shoulder comes through.
  const body = tailored(
    kit,
    tuck(
      kit,
      softFold(
        kit,
        slimArm(
          kit,
          await fitted(kit, {
            zone: 'doublet',
            low: waist - 0.03,
            notch: 0.05,
            armTo: 0.165,
            triangles: 960,
          }),
          slimOf(kit),
        ),
      ),
      mantle,
      0.014,
      { whole: true },
    ),
  );
  // Its short lap below the belt, open in front, longer behind.
  const hang = legCloth(kit, { ...SHORT_SKIRT, follow: 0.9, calf: 0, blend: 0.13, hold: 0.13 });
  const hem = (a) => y.hip - 0.09 + 0.02 * Math.max(0, cos(a)) ** 2 - 0.03 * Math.max(0, -cos(a));
  const open = (v) => lerp(10, 1.5, v);
  const lap = plate(kit, {
    chart: bridged(seat(kit, 0.016)),
    a: [open, (v) => 360 - open(v)],
    h: [(u) => hem(lerp(12, 348, u)), waist - 0.005],
    nu: 24,
    nv: 4,
    gap: 0.015,
    // Closer under the belt, or its leather shows specks of cloth.
    flare: (u, v) =>
      0.03 * (1 - v) ** 1.3 +
      0.005 * (1 - v) * cos(u * 360 * 7) -
      (0.006 + 0.01 * smooth(0.18, 0.28, u) * smooth(0.82, 0.72, u)) * smooth(0.68, 0.86, v),
    zone: 'doublet',
    cell: 'cloth',
    skin: hang,
    thick: 0.008,
    crease: 60,
    edge: { bottom: GOLD, left: PIPE, right: PIPE },
    wall: ['bottom', 'left', 'right'],
    lining: 'lining',
  });
  const inner = (await arms(kit)).add(throat(kit));
  const doublet = girded(kit, body, waist + 0.032);
  out
    .add(doublet)
    .add(lapped(kit, lap))
    // Both halves: a toggle that finds no cloth under its right end stands off the chest.
    .add(clasps(kit, kit.expand(doublet)))
    .add(collar(kit))
    .add(kit.both(slimArm(kit, sleeveHem(kit), slimOf(kit))))
    .add(belts(kit))
    .add(mantle);
  return inner.add(out);
}
/** The lap keeps the pattern of the doublet; edges stay brass. */
function lapped(kit, lap) {
  const cloth = lap.only((t) => lap.group[t] === 0);
  return tailored(kit, cloth).add(lap.only((t) => lap.group[t] !== 0));
}

/** Small brass bars down the front. */
function clasps(kit, body) {
  const { y } = kit;
  const out = new Soup();
  const [low, high] = [waistOf(kit) + 0.055, y.neck - 0.075];
  for (let i = 0; i < 5; i += 1)
    out.add(
      emblem(kit, {
        chart: kit.charts.torso,
        at: [0, lerp(low, high, i / 4)],
        outline: [
          [-0.03, 0],
          [-0.02, -0.0065],
          [0.02, -0.0065],
          [0.03, 0],
          [0.02, 0.0065],
          [-0.02, 0.0065],
        ],
        gap: 0.001,
        high: 0.006,
        max: 0.03,
        zone: 'gold',
        cell: 'trim',
        on: body,
      }),
    );
  return out;
}

/** Low standing collar, open at the throat: it comes out of the doublet round the neck. */
function collar(kit) {
  const { neck } = kit.y;
  const chart = shape(kit.charts.neck, (r, a, h) => {
    // The neck gets wide below; the collar stands.
    const at = Math.max(h, neck);
    // In front its foot lies on the collar bones. At the sides and behind it goes down into the slope of the shoulders: half in, half out, it had teeth.
    const behind = smooth(75, 105, Math.abs(((((a + 180) % 360) + 360) % 360) - 180));
    return (
      kit.charts.neck.r(a, at) +
      0.012 * (1 - behind) * smooth(neck + 0.02, neck - 0.03, h) +
      0.004 * behind * smooth(neck + 0.03, neck + 0.01, h) -
      0.022 * behind * smooth(neck - 0.004, neck - 0.036, h)
    );
  });
  return plate(kit, {
    chart,
    a: [16, 344],
    h: [
      (u) => kit.y.neck - 0.045 + 0.012 * tent(u),
      (u) => kit.y.neck + 0.024 + 0.016 * tent(u) + (kit.sturdy ? 0.012 * tent(u) : 0),
    ],
    nu: 18,
    nv: 3,
    gap: 0.013,
    flare: (u, v) => 0.006 * v ** 2,
    zone: 'doublet',
    cell: 'cloth',
    scale: 0.5,
    thick: 0.007,
    skin: 'near',
    crease: 60,
    edge: { top: PIPE, left: PIPE, right: PIPE },
    lining: 'capeLining',
    wall: ['top', 'bottom', 'left', 'right'],
  });
}

/** The linen of the shirt in the open collar. */
const throat = (kit) =>
  neckCloth(kit, {
    // On the collar bones in front only: beside the neck it would come out on the slope of the shoulders.
    chart: shape(neckCharts(kit).close, (r, a, h) => {
      const tight = kit.charts.neck.r(a, h) + 0.002;
      const share = Math.max(0, cos(a)) ** 4 * smooth(kit.y.neck + 0.045, kit.y.neck, h);
      return lerp(tight, Math.max(r, tight), share);
    }),
    zone: 'shirt',
    cell: 'cloth',
    repeat: [1, 1],
    // Below the collar only in front: elsewhere the doublet lies closer than the linen would.
    h: [
      (u) => kit.y.neck + 0.012 - 0.07 * Math.max(0, cos(u * 360)) ** 14,
      (u) => kit.y.neck + 0.034 - 0.056 * Math.max(0, cos(u * 360)) ** 3,
    ],
    gap: 0.004,
    thick: 0.005,
    relief: (u, v) => 0.003 * Math.sin(v * Math.PI),
  });

/** The end of the short sleeve: one whole ring round the arm with a brass edge, so a turned arm never shows a torn cap. */
const sleeveHem = (kit) =>
  plate(kit, {
    chart: mageCharts(kit).arm,
    closed: true,
    a: [0, 360],
    h: [0.128, (u) => 0.18 + 0.008 * sin(u * 360)],
    nu: 14,
    nv: 2,
    gap: 0.0145,
    flare: (u, v) => 0.007 * v - 0.008 * smooth(0.3, 0, v),
    zone: 'doublet',
    cell: 'cloth',
    scale: 0.4,
    thick: 0.012,
    crease: 60,
    skin: 'near',
    edge: { top: GOLD },
    wall: ['top'],
  });

/** Shirt sleeves rolled up over the elbow, and the bare forearms that come out of them. */
async function arms(kit) {
  const { arm } = mageCharts(kit);
  const L = arm.length;
  const own = plate(kit, {
    chart: arm,
    closed: true,
    a: [0, 360],
    h: [0.158, L * 0.43],
    nu: 13,
    nv: 4,
    gap: 0.006,
    // It comes out from under the short sleeve, gathered, a little full above the elbow.
    flare: (u, v) =>
      0.011 * Math.sin(Math.PI * clamp(v * 1.02)) * (0.85 + 0.35 * cos(u * 360 * 3 + 60 * v)),
    shade: (u, v) => 0.98 + 0.16 * cos(u * 360 * 3 + 60 * v) * smooth(0, 0.3, v),
    zone: 'shirt',
    cell: 'cloth',
    scale: 0.5,
    skin: 'near',
    crease: 70,
    wall: false,
  });
  own.add(
    plate(kit, {
      chart: arm,
      closed: true,
      a: [0, 360],
      h: [(u) => L * (0.385 - 0.012 * cos(u * 360)), (u) => L * (0.468 - 0.012 * cos(u * 360))],
      nu: 12,
      nv: 4,
      gap: 0.013,
      relief: (u, v) => 0.011 * Math.sin(Math.PI * v) ** 0.6 + 0.003 * Math.sin(v * 9 + u * 12),
      zone: 'shirt',
      cell: 'cloth',
      scale: 0.4,
      skin: 'near',
      wall: ['top'],
      thick: 0.012,
      crease: 60,
      shade: (u, v) => lerp(0.92, 1.1, v),
    }),
  );
  const { o, up } = arm.frame;
  const skin = (await kit.skinTight((j) => /^(upperarm|lowerarm)/.test(j), 0.0008, 320))
    .filter(([a, b, c]) => (a - o.x) * up.x + (b - o.y) * up.y + (c - o.z) * up.z > L * 0.435)
    .paint({ zone: 'bare' })
    .stay();
  // It begins in one line just inside of the cuff: a point further up would stay behind when the elbow bends and come out through the linen.
  for (let c = 0; c < skin.zone.length; c += 1) {
    const h = [o.x, o.y, o.z].reduce(
      (sum, v, k) => sum + (skin.pos[c * 3 + k] - v) * up.getComponent(k),
      0,
    );
    for (let k = 0; k < 3; k += 1)
      skin.pos[c * 3 + k] += Math.max(0, L * 0.444 - h) * up.getComponent(k);
  }
  // Inside of the cuff the arm is thinner than its linen.
  return inSleeve(arm, skin, 0.014, [0.5, 0.455]).add(kit.both(slimArm(kit, own, slimOf(kit))));
}

/** A broad belt at the waist with a brass buckle, a narrow one that hangs across the hips with a pouch on the side of the weapon. */
function belts(kit) {
  const { y } = kit;
  const waist = waistOf(kit);
  const out = new Soup();
  const round = shape(kit.charts.torso, (r, a, h) => {
    // The belt spans the hollow of the back.
    let far = r;
    for (const d of [12, 24])
      far = Math.max(
        far,
        ((kit.charts.torso.r(a - d, h) + kit.charts.torso.r(a + d, h)) / 2) * cos(d),
      );
    return far;
  });
  out.add(
    plate(kit, {
      chart: round,
      closed: true,
      a: [0, 360],
      h: [waist - 0.036, waist + 0.032],
      nu: 24,
      nv: 2,
      gap: 0.021,
      thick: 0.012,
      zone: 'leather',
      cell: 'leather',
      scale: 0.5,
      edge: {
        top: { w: 0.008, h: 0.003, zone: 'strap' },
        bottom: { w: 0.008, h: 0.003, zone: 'strap' },
      },
      skin: GIRDLE,
      wall: ['top', 'bottom'],
    }),
  );
  const frame = (w, h) => [
    [-w, -h],
    [w, -h],
    [w, h],
    [-w, h],
  ];
  out.add(
    emblem(kit, {
      chart: round,
      at: [0, waist - 0.002],
      outline: frame(0.043, 0.041),
      holes: [frame(0.026, 0.024)],
      gap: 0.026,
      high: 0.008,
      max: 0.045,
      zone: 'gold',
      cell: 'trim',
      skin: GIRDLE,
    }),
  );
  out.add(
    emblem(kit, {
      chart: round,
      at: [0, waist - 0.002],
      outline: frame(0.034, 0.005),
      gap: 0.03,
      high: 0.006,
      max: 0.045,
      zone: 'gold',
      cell: 'trim',
      skin: GIRDLE,
    }),
  );
  const hip = hipChart(kit, 0.02);
  const sling = (a) => y.waist - 0.012 + 0.042 * sin(a);
  const swing = { pelvis: 0.85, spine_01: 0.15 };
  out.add(
    strap(kit, {
      chart: hip,
      path: Array.from({ length: 13 }, (_, i) => [-180 + i * 30, sling(-180 + i * 30)]),
      width: 0.026,
      zone: 'strap',
      nu: 22,
      gap: 0.034,
      bevel: 0,
      skin: swing,
      wall: ['top', 'bottom'],
    }),
  );
  out.add(
    plate(kit, {
      chart: hip,
      a: [-104, -70],
      h: [y.waist - 0.15, y.waist - 0.04],
      nu: 6,
      nv: 5,
      gap: 0.03,
      relief: (u, v) =>
        0.03 *
          Math.sin(Math.PI * u) ** 0.5 *
          Math.sin(Math.PI * Math.min(0.1 + v * 0.8, 1)) ** 0.55 +
        (v > 0.52 - 0.12 * tent(u) ? 0.004 : 0),
      zone: 'leather2',
      cell: 'leather',
      scale: 0.3,
      skin: { pelvis: 0.8, thigh_r: 0.2 },
      crease: 60,
      wall: false,
    }),
  );
  out.add(
    ball(kit, pointOn(hip, -87, y.waist - 0.106, 0.064), 0.007, {
      zone: 'gold',
      skin: { pelvis: 0.8, thigh_r: 0.2 },
    }),
  );
  return out;
}

/** A short cape over the left shoulder: a narrow fold round the shoulder, the long part to the hips, a brooch on the collar bone. */
function cape(kit) {
  const { y, charts } = kit;
  // It hangs free, in one line from the shoulder blades over the hips and clear of the lap of the doublet.
  const most = (at, from, to) => {
    let far = 0.1;
    for (let h = from; h <= to; h += 0.025) far = Math.max(far, charts.torso.r(at, h));
    return far;
  };
  const back = shape(charts.torso, (_, a, h) => {
    const near = (from, to) =>
      (most(a - 12, from, to) + most(a, from, to) + most(a + 12, from, to)) / 3;
    const [above, below] = [near(y.chest, y.chest + 0.08), near(y.hip - 0.12, y.hip + 0.05) + 0.02];
    const line = lerp(
      above,
      Math.max(above, below),
      clamp((y.chest - h) / (y.chest - y.hip + 0.05)),
    );
    return line;
  });
  // The upper end: from the brooch between neck and shoulder to the back, clear of the arm.
  const { shoulders: chart } = mageCharts(kit);
  const out = new Soup();
  const low = curve([
    [24, 27],
    [38, 25],
    [64, 40],
    [92, 53],
    [118, 44],
    [145, 20],
    [190, 14],
    [214, 26],
  ]);
  const [from, to] = [24, 214];
  const high = collarTo(kit, 0.02);
  const drapes = (u, v) => 0.005 * Math.cos(v * 13 + 3 * u);
  out.add(
    plate(kit, {
      chart,
      a: [from, to],
      h: [(u) => low(lerp(from, to, u)), (u) => high(lerp(from, to, u)) - 1],
      nu: 18,
      nv: 5,
      gap: 0.02,
      relief: (u, v) => drapes(u, v) * smooth(0, 0.25, v) + 0.022 * (1 - v) * smooth(0.5, 0.7, u),
      shade: (u, v) => 1.08 + 26 * drapes(u, v),
      thick: 0.007,
      crease: 60,
      zone: 'cape',
      cell: 'cloth',
      scale: 0.7,
      edge: { bottom: PIPE, left: PIPE, right: PIPE },
      skin: mantleSkin(kit, { arm: 0.12 }),
      lining: 'capeLining',
      wall: ['bottom', 'left', 'right', 'top'],
    }),
  );
  const folds = (u) => -Math.cos(u * 8 * Math.PI);
  out.add(
    plate(kit, {
      chart: back,
      a: [(v) => lerp(100, 112, v), (v) => lerp(222, 214, v)],
      h: [(u) => y.hip - 0.15 - 0.05 * tent(u, 0.35), y.shoulder - 0.02],
      nu: 16,
      nv: 6,
      gap: 0.03,
      flare: (u, v) =>
        0.06 * (1 - v) ** 1.4 +
        0.016 * (1 - v) ** 0.7 * folds(u) -
        0.032 * smooth(0.5, 0.8, v) * smooth(0.08, 0.4, u),
      thick: 0.007,
      crease: 60,
      zone: 'cape',
      cell: 'drape',
      fit: true,
      edge: { bottom: { ...GOLD, w: 0.016 }, left: PIPE, right: PIPE },
      skin: backCloth(kit, { sway: 0.35 }),
      lining: 'capeLining',
      wall: ['bottom', 'left', 'right'],
      shade: (u, v) => 0.98 + 0.17 * folds(u) * (1 - v) ** 0.6,
    }),
  );
  const at = [30, 33];
  const pin = { spine_03: 0.8, clavicle_l: 0.2 };
  out.add(
    emblem(kit, {
      chart,
      at,
      outline: ringOf(10, 0.027),
      gap: 0.028,
      high: 0.009,
      max: 0.06,
      zone: 'gold',
      cell: 'trim',
      skin: pin,
    }),
  );
  out.add(ball(kit, pointOn(chart, ...at, 0.035), 0.013, { zone: 'jewel', skin: pin }));
  return out;
}

/** Leather guards laced round the forearms and gloves that leave the fingers free. */
async function hands(kit) {
  const L = kit.len.forearm;
  const { forearm } = kit.charts;
  const own = new Soup();
  own.add(
    plate(kit, {
      chart: forearm,
      closed: true,
      a: [0, 360],
      h: [(u) => L * 0.5 - 0.012 * Math.max(0, sin(u * 360)), L * 1.05],
      nu: 12,
      nv: 3,
      gap: 0.015,
      flare: (u, v) => 0.006 * (1 - v) ** 2,
      thick: 0.007,
      zone: 'leather',
      cell: 'leather',
      scale: 0.4,
      edge: {
        bottom: { w: 0.009, h: 0.0035, zone: 'gold' },
        top: { w: 0.008, h: 0.003, zone: 'strap' },
      },
      skin: { near: true, stiff: 0.35 },
      lining: 'lining',
      wall: ['bottom', 'top'],
      crease: 60,
    }),
  );
  for (const f of [0.68, 0.86])
    own.add(
      limbStrap(kit, forearm, L * f, [0, 360], {
        gap: 0.0235,
        width: 0.016,
        nu: 9,
        zone: 'strap',
        skin: { lowerarm_l: 1 },
      }),
    );
  const bare = cutFingers(kit, await glove(kit, { zone: 'glove', triangles: 320 }), {
    at: 0.36,
    hem: 'dark',
  });
  return bare.add(kit.both(own));
}

/** Close wool trousers; what is inside of the boots shows through the leather a little, so it never takes the dye. */
async function legs(kit) {
  return booted(
    kit,
    (await kit.skinTight((j) => /^(pelvis|thigh|calf)/.test(j), 0.0085, 760, true)).paint({
      zone: 'trousers',
    }),
  );
}

/** High boots with a turned top. */
async function feet(kit) {
  const S = kit.len.shin;
  const { shin } = kit.charts;
  const own = new Soup();
  own.add(
    plate(kit, {
      chart: shin,
      closed: true,
      a: [0, 360],
      // Shorter in front of a strong foot: there the instep comes out of it.
      h: [
        S * 0.1,
        (u) =>
          S *
          ((kit.sturdy ? 0.885 : 0.93) -
            (kit.sturdy ? 0.07 : 0.02) * Math.max(0, cos(u * 360)) ** 2),
      ],
      nu: 15,
      nv: 6,
      gap: 0.017,
      // Soft leather: it falls in folds over the ankle.
      flare: (u, v) =>
        0.004 * smooth(0.5, 0.85, v) * Math.sin(v * 34 + 2 * cos(u * 360)) +
        0.008 * smooth(0.7, 1, v),
      zone: 'leather',
      cell: 'leather',
      scale: 0.42,
      skin: { calf_l: 1 },
      crease: 60,
      wall: false,
      shade: (u) => 0.98 + 0.06 * cos(u * 360),
    }),
  );
  own.add(
    plate(kit, {
      chart: shin,
      closed: true,
      a: [0, 360],
      h: [(u) => S * 0.035 - 0.022 * Math.max(0, cos(u * 360)) ** 2, S * 0.24],
      nu: 15,
      nv: 2,
      gap: 0.021,
      flare: (u, v) => 0.004 + 0.017 * v,
      zone: 'leather2',
      cell: 'leather',
      scale: 0.42,
      skin: { calf_l: 1 },
      crease: 60,
      thick: 0.01,
      edge: { top: { w: 0.01, h: 0.003, zone: 'strap' } },
      lining: 'lining',
      wall: ['top', 'bottom'],
    }),
  );
  own.add(
    limbStrap(kit, shin, S * (kit.sturdy ? 0.765 : 0.81), [0, 360], {
      gap: 0.0315,
      skin: { calf_l: 1 },
      nu: 12,
      width: 0.022,
      buckle: 0.22,
      zone: 'strap',
    }),
  );
  const foot = (await shoe(kit, { zone: 'leather', triangles: 320 })).filter(
    ([, cy]) => cy < kit.y.ankle + 0.118,
  );
  // Nothing of it is left out inside of the shaft: a bent ankle shows it.
  return foot.stay().add(kit.both(own));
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
  dye: ['doublet', 'cape', 'trousers'],
  /** Seen from near and in a warm light: softer shade in the corners than on armour. */
  ao: { strength: 0.62, least: brightSleeve },
  async build(kit) {
    return {
      head: { soup: head(kit), hair: 'cap' },
      chest: { soup: await chest(kit) },
      legs: { soup: await legs(kit) },
      hands: { soup: await hands(kit) },
      feet: { soup: await feet(kit) },
    };
  },
};
