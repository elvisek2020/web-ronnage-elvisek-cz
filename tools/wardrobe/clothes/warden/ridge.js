/**
 * RIDGE (level 12, rare): the armour of the watch on the mountain ridge, after its painted icons. Grey worn steel with a
 * sharp keel, a range of peaks forged across the chest and the brow, plates laid like slabs of rock, slate inlays on the
 * forearms and shins, short fur at the boots, ring mail and dark leather underneath.
 */
import { calfPlate, flank, neckCloth, paintedBreast, tuck } from './helpers.js';
import { legCloth } from '../../lib/cloth.js';
import { Soup } from '../../lib/geo.js';
import { curve, furBand, lerp, plate, shape, smooth, strap, tent } from '../../lib/plate.js';

const palette = {
  steel: '#696e74',
  dome: '#595e64',
  peak: '#7a8086',
  snow: '#9ca2a7',
  dark: '#494e54',
  trim: '#8a9095',
  stone: '#4b5666',
  mail: '#60676f',
  leather: '#41332a',
  strap: '#5d4534',
  cloth: '#3c4047',
  lining: '#4a4340',
  fur: '#c2bbb1',
  metal: '#6d757e',
};

/** The mountain range of the family: top edge over u 0..1 (0..1 high). */
const RANGE = curve([
  [0, 0.34],
  [0.1, 0.52],
  [0.18, 0.4],
  [0.32, 0.78],
  [0.4, 0.62],
  [0.5, 1],
  [0.6, 0.62],
  [0.68, 0.78],
  [0.82, 0.4],
  [0.9, 0.52],
  [1, 0.34],
]);
const RANGE_U = [
  0.05, 0.1, 0.14, 0.18, 0.25, 0.32, 0.36, 0.4, 0.45, 0.5, 0.55, 0.6, 0.64, 0.68, 0.75, 0.82, 0.86,
  0.9, 0.95,
];

function chest(kit) {
  const { charts, y, len, both } = kit;
  const out = new Soup();
  const torso = shape(charts.torso, (r, a, h) => r + 0.004 * smooth(y.waist, y.chest, h));
  const top = y.shoulder + 0.03;

  const side = curve([
    [0, 84],
    [0.35, 86],
    [0.62, 70],
    [1, 50],
  ]);
  const keel = (depth) => (u) => depth * (1 - Math.abs(2 * u - 1)) ** 1.6;
  // Breastplate: the painted range of peaks over the chest, its chevrons over the belly; the keel gives it depth.
  const front = paintedBreast(kit, 'ridge', {
    keel: 0.03,
    power: 1.4,
    drop: 0.04,
    edge: { w: 0.01, h: 0.005 },
    rivets: [
      [0.07, 0.93],
      [0.93, 0.93],
      [0.045, 0.5],
      [0.955, 0.5],
    ],
    rivet: { r: 0.0065 },
  });
  out.add(front);
  // Back plate with a spine and two lames.
  out.add(
    plate(kit, {
      chart: torso,
      a: [(v) => 180 - side(v), (v) => 180 + side(v)],
      h: [y.belly - 0.06, (u) => top + 0.012 - 0.02 * tent(u)],
      nu: 8,
      nv: 4,
      gap: 0.016,
      relief: (u, v) => keel(0.012)(u) * smooth(0, 0.4, v),
      thick: 0.009,
      crease: 34,
      zone: 'steel',
      cell: 'steel',
      scale: 0.42,
      edge: { left: { w: 0.01, h: 0.004 }, right: { w: 0.01, h: 0.004 } },
      wall: ['left', 'right'],
      skin: { near: true, stiff: 0.5 },
    }),
  );
  for (let k = 0; k < 2; k += 1) {
    const at = y.belly - 0.035 - k * 0.055;
    out.add(
      plate(kit, {
        chart: torso,
        a: [98, 262],
        h: [at - 0.05, at + 0.018],
        nu: 8,
        nv: 1,
        gap: 0.013 - k * 0.003,
        relief: (u, v) => keel(0.01)(u) + 0.007 * (1 - v),
        thick: 0.008,
        zone: 'steel',
        cell: 'steel',
        scale: 0.4,
        skin: { near: true, stiff: 0.3 },
        wall: ['bottom'],
      }),
    );
  }

  // Gorget: two rings around the neck, the lower one lies on the plates.
  const collar = charts.neck;
  // The lower ring follows whatever is wider: a cone from the neck or the collar bones and shoulders under it.
  const bones = kit.field(kit.trees.torso, kit.frames.neck, {
    h: [y.neck - 0.13, y.neck + 0.01],
    reach: 0.24,
    nh: 20,
    rounds: 5,
  });
  const yoke = shape(collar, (r, a, h) => {
    const front = Math.max(0, Math.cos((a * Math.PI) / 180));
    return Math.max(
      r + 0.036 + 0.8 * Math.max(0, y.neck - 0.02 - h),
      Math.min(bones.r(a, h), lerp(0.165, 0.21, front)) + lerp(0.014, 0.03, front),
    );
  });
  out.add(
    plate(kit, {
      chart: collar,
      closed: true,
      a: [0, 360],
      h: [y.neck - 0.035, (u) => y.neck + 0.022 + 0.014 * Math.cos((u - 0.5) * 2 * Math.PI)],
      nu: 14,
      nv: 1,
      gap: 0.012,
      flare: (u, v) => 0.03 * (1 - v) ** 2 + 0.006 * v,
      thick: 0.007,
      zone: 'steel',
      cell: 'steel',
      edge: { top: { w: 0.009, h: 0.0035 } },
      skin: { spine_03: 0.55, neck_01: 0.45 },
      lining: 'lining',
      wall: ['top'],
    }),
  );
  out.add(
    plate(kit, {
      chart: yoke,
      closed: true,
      a: [0, 360],
      h: [
        (u) => y.neck - 0.042 - 0.046 * Math.abs(Math.cos(u * 2 * Math.PI)) ** 1.3,
        y.neck - 0.002,
      ],
      nu: 18,
      nv: 3,
      gap: 0.004,
      thick: 0.007,
      zone: 'steel',
      cell: 'steel',
      edge: { bottom: { w: 0.013, h: 0.006, step: true } },
      skin: { spine_03: 0.9, neck_01: 0.1 },
      wall: ['bottom', 'top'],
    }),
  );

  out.add(neckCloth(kit));

  // Pauldrons: four slabs with a ridge that points outwards, big on the shoulder, shorter down the arm.
  const s = kit.at('upperarm_l');
  const b = kit.big;
  const ball = kit.dome([s.x + 0.012 * b, s.y - 0.03, s.z + 0.006], {
    x: 0.098 * b,
    up: 0.1 * b,
    down: 0.16 * b,
    front: 0.112 * b,
    back: 0.105 * b,
  });
  const ridge = (u) => (1 - Math.abs(2 * u - 1)) ** 1.25;
  const slabs = [
    { e: [22, 90], a: [-38, 218], gap: 0.03, out: 0.016, arm: 0.5 },
    { e: [-6, 34], a: [-24, 204], gap: 0.021, out: 0.02, arm: 0.66 },
    { e: [-32, 6], a: [-14, 194], gap: 0.013, out: 0.02, arm: 0.8 },
    { e: [-54, -20], a: [-6, 186], gap: 0.006, out: 0.018, arm: 0.92 },
  ];
  const pauldron = new Soup();
  slabs.forEach(({ e, a, gap, out: lift, arm }, k) => {
    pauldron.add(
      plate(kit, {
        chart: ball,
        a,
        h: [
          (u) => e[0] - 11 * ridge(u) + 9 * (1 - tent(u)),
          (u) => e[1] - (k === 0 ? 0 : 6 * ridge(u)),
        ],
        uLines: k === 0 ? [0.12, 0.25, 0.4, 0.5, 0.6, 0.75, 0.88] : [0.16, 0.36, 0.5, 0.64, 0.84],
        nv: k === 0 ? 3 : 1,
        gap,
        relief: (u, v) =>
          0.017 * ridge(u) * (1 - 0.6 * v) +
          lift * (1 - v) ** 1.5 -
          (k === 0 ? 0.014 * smooth(0.6, 1, v) : 0),
        thick: 0.009,
        crease: 30,
        zone: 'steel',
        cell: 'steel',
        scale: 0.32,
        shade: (u, v) => lerp(1.1, 0.88, v),
        edge: { bottom: { w: 0.011, h: 0.004, zone: 'trim' } },
        skin: { clavicle_l: (1 - arm) * 0.8, spine_03: (1 - arm) * 0.2, upperarm_l: arm },
        lining: k === 0 || k === 3 ? 'lining' : undefined,
        wall: ['bottom', 'left', 'right'],
        rivets:
          k === 0
            ? [
                [0.2, 0.42],
                [0.8, 0.42],
              ]
            : [
                [0.1, 0.45],
                [0.9, 0.45],
              ],
        rivet: { r: 0.0065 },
      }),
    );
  });
  // Mail sleeve down to the elbow and the elbow cop.
  pauldron.add(
    plate(kit, {
      chart: charts.upperarm,
      closed: true,
      a: [0, 360],
      h: [0.035, len.upperarm + 0.012],
      nu: 10,
      nv: 3,
      gap: 0.011,
      flare: (u, v) => 0.004 * v,
      repeat: [2, 1],
      thick: 0.007,
      zone: 'mail',
      cell: 'mail',
      skin: 'near',
      wall: ['top'],
    }),
  );
  const elbow = kit.at('lowerarm_l');
  const cop = kit.dome([elbow.x, elbow.y, elbow.z], {
    x: 0.05,
    up: 0.056,
    down: 0.056,
    front: 0.05,
    back: 0.056,
  });
  pauldron.add(
    plate(kit, {
      chart: cop,
      a: [60, 235],
      h: [-50, 50],
      uLines: [0.25, 0.5, 0.75],
      nv: 2,
      gap: 0.003,
      relief: (u, v) => 0.018 * tent(u) * tent(v),
      thick: 0.007,
      crease: 28,
      zone: 'steel',
      cell: 'steel',
      edge: { top: { w: 0.008, h: 0.003 }, bottom: { w: 0.008, h: 0.003 } },
      skin: { upperarm_l: 0.5, lowerarm_l: 0.5 },
      wall: false,
    }),
  );
  out.add(both(pauldron));

  // Mail skirt, belt, and two slabs over the hips.
  const hang = legCloth(kit, { follow: 0.78, calf: 0, blend: 0.05, lag: 0 });
  out.add(
    plate(kit, {
      chart: charts.torso,
      closed: true,
      a: [0, 360],
      h: [(u) => y.hip - 0.1 - 0.012 * Math.cos(u * 4 * Math.PI), y.waist + 0.0],
      nu: 16,
      nv: 3,
      gap: 0.012,
      flare: (u, v) => 0.03 * (1 - v),
      repeat: [4, 1],
      thick: 0.008,
      zone: 'mail',
      cell: 'mail',
      skin: hang,
      wall: ['bottom'],
    }),
  );
  const hipChart = shape(charts.torso, (r, a, h) => r + 0.03 * smooth(y.waist, y.hip - 0.08, h));
  const tasset = plate(kit, {
    chart: hipChart,
    a: [(v) => lerp(28, 22, v), (v) => lerp(86, 82, v)],
    h: [(u) => y.hip - 0.115 - 0.04 * tent(u), y.waist - 0.048],
    uLines: [0.25, 0.5, 0.75],
    nv: 2,
    gap: 0.024,
    relief: (u, v) => 0.013 * tent(u) ** 1.2 * (1 - smooth(0.6, 1, v)),
    thick: 0.009,
    crease: 28,
    zone: 'steel',
    cell: 'steel',
    scale: 0.3,
    edge: {
      bottom: { w: 0.012, h: 0.0045 },
      left: { w: 0.009, h: 0.0035 },
      right: { w: 0.009, h: 0.0035 },
    },
    lining: 'lining',
    skin: hang,
    rivets: [
      [0.2, 0.88],
      [0.8, 0.88],
    ],
    rivet: { r: 0.0065 },
  });
  out.add(both(tasset));
  out.add(
    plate(kit, {
      chart: hipChart,
      closed: true,
      a: [0, 360],
      h: [y.waist - 0.072, y.waist - 0.03],
      nu: 20,
      nv: 1,
      gap: 0.03,
      flare: (u) => 0.022 * Math.max(0, Math.cos(u * 2 * Math.PI)) ** 2,
      thick: 0.01,
      zone: 'strap',
      cell: 'leather',
      scale: 0.4,
      skin: { pelvis: 0.7, spine_01: 0.3 },
      wall: ['top', 'bottom'],
    }),
  );
  // Buckle: a slab of slate in a steel frame.
  out.add(
    plate(kit, {
      chart: hipChart,
      a: [-13, 13],
      h: [(u) => y.waist - 0.08 - 0.02 * tent(u), (u) => y.waist - 0.022 + 0.012 * tent(u)],
      uLines: [0.5],
      nv: 2,
      gap: 0.06,
      relief: (u, v) => 0.007 * tent(u) * tent(v),
      thick: 0.012,
      crease: 15,
      zone: 'stone',
      cell: 'stone',
      scale: 0.3,
      edge: { all: { w: 0.009, h: 0.005 } },
      skin: { pelvis: 0.7, spine_01: 0.3 },
    }),
  );
  return out;
}

function hands(kit) {
  const { charts, len, both } = kit;
  const L = len.forearm;
  const out = new Soup();
  // Flared cuff, slate on its back, two straps, slabs over the hand.
  out.add(
    plate(kit, {
      chart: charts.forearm,
      closed: true,
      a: [0, 360],
      h: [(u) => L * 0.24 - 0.03 * Math.max(0, Math.sin(u * 2 * Math.PI)), L * 0.98],
      nu: 10,
      nv: 2,
      gap: 0.012,
      flare: (u, v) => 0.012 * (1 - v) ** 1.5 + 0.004 * v,
      thick: 0.007,
      zone: 'dark',
      cell: 'steel',
      edge: { bottom: { w: 0.011, h: 0.004 }, top: { w: 0.009, h: 0.004 } },
      skin: { near: true, stiff: 0.6 },
      lining: 'lining',
      wall: ['bottom', 'top'],
    }),
  );
  out.add(
    plate(kit, {
      chart: charts.forearm,
      a: [(v) => 90 - lerp(56, 42, v), (v) => 90 + lerp(56, 42, v)],
      h: [(u) => L * 0.18 - 0.045 * tent(u), (u) => L * 0.86 + 0.02 * tent(u)],
      uLines: [0.5],
      nv: 2,
      gap: 0.02,
      flare: (u, v) => 0.008 * (1 - v) ** 1.5,
      relief: (u) => 0.009 * tent(u),
      thick: 0.01,
      crease: 18,
      zone: 'stone',
      cell: 'stone',
      scale: 0.34,
      edge: { all: { w: 0.011, h: 0.006 } },
      skin: { near: true, stiff: 0.6 },
      rivets: [[0.5, 0.94]],
      rivet: { r: 0.006 },
    }),
  );
  const H = len.hand;
  for (let k = 0; k < 3; k += 1) {
    out.add(
      plate(kit, {
        chart: charts.hand,
        a: [90 - 62 + k * 4, 90 + 62 - k * 4],
        h: [H * (0.05 + k * 0.3), H * (0.42 + k * 0.32) + 0.004],
        uLines: [0.25, 0.5, 0.75],
        nv: 1,
        gap: 0.013 - k * 0.003,
        relief: (u, v) => 0.006 * tent(u) + 0.004 * v,
        thick: 0.007,
        crease: 25,
        zone: k === 2 ? 'trim' : 'steel',
        cell: 'steel',
        skin: { hand_l: 1 },
        wall: ['top', 'left', 'right'],
      }),
    );
  }
  return both(out);
}

async function handsWithGlove(kit) {
  const arms = await kit.vendor('Ranger_Arms');
  const glove = await kit.simplify(
    kit
      .leftOf(kit.byJoint(arms, (joint) => /^(hand|index|middle|ring|pinky|thumb)/.test(joint)))
      .paint({ zone: 'leather' }),
    260,
  );
  return glove.add(hands(kit));
}

async function sleeves(kit) {
  const arms = await kit.vendor('Ranger_Arms');
  return kit.simplify(
    kit
      .leftOf(kit.byJoint(arms, (joint) => /^(clavicle|upperarm|lowerarm|spine)/.test(joint)))
      .paint({ zone: 'cloth' }),
    150,
  );
}

async function legs(kit) {
  const { charts, len, both } = kit;
  const base = (
    await kit.skinTight((joint) => /^(pelvis|thigh|calf)/.test(joint), 0.008, 620)
  ).paint({ zone: 'cloth' });
  const T = len.thigh;
  const own = new Soup();
  // Thigh plates: two slabs, the lower one under the knee cop.
  const front = 24;
  for (const [k, from, to, half] of [
    [0, 0.3, 0.68, 82],
    [1, 0.58, 0.9, 74],
  ]) {
    own.add(
      plate(kit, {
        chart: charts.thigh,
        a: [(v) => front - half + 6 * v, (v) => front + half - 6 * v],
        h: [(u) => T * from + 0.012 * tent(u), (u) => T * to + 0.022 * tent(u)],
        uLines: [0.14, 0.32, 0.5, 0.68, 0.86],
        nv: k === 0 ? 2 : 1,
        gap: 0.019 - k * 0.005,
        relief: (u, v) => 0.013 * tent(u) ** 1.2 + 0.004 * v,
        thick: 0.008,
        crease: 28,
        zone: 'steel',
        cell: 'steel',
        scale: 0.36,
        edge:
          k === 0
            ? { bottom: { w: 0.01, h: 0.004 }, top: { w: 0.01, h: 0.004 } }
            : { top: { w: 0.008, h: 0.003 } },
        skin: { thigh_l: 1 },
        wall: k === 0 ? true : ['left', 'right'],
        rivets:
          k === 0
            ? [
                [0.07, 0.5],
                [0.93, 0.5],
              ]
            : [],
      }),
    );
  }
  own.add(
    plate(kit, {
      chart: charts.thigh,
      a: [120, 268],
      h: [T * 0.36, T * 0.8],
      uLines: [0.25, 0.5, 0.75],
      nv: 2,
      gap: 0.018,
      relief: (u) => 0.006 * tent(u),
      thick: 0.007,
      zone: 'dark',
      cell: 'steel',
      edge: { top: { w: 0.009, h: 0.003 }, bottom: { w: 0.009, h: 0.003 } },
      skin: { thigh_l: 1 },
      wall: false,
    }),
  );
  own.add(
    strap(kit, {
      chart: charts.thigh,
      path: [
        [95, T * 0.42],
        [180, T * 0.41],
        [265, T * 0.41],
        [312, T * 0.42],
      ],
      width: 0.028,
      zone: 'strap',
      nu: 6,
      bevel: 0,
      gap: 0.028,
      skin: { thigh_l: 1 },
      wall: false,
    }),
  );
  own.add(
    strap(kit, {
      chart: charts.thigh,
      path: [
        [95, T * 0.68],
        [180, T * 0.67],
        [265, T * 0.67],
        [312, T * 0.68],
      ],
      width: 0.026,
      zone: 'strap',
      nu: 6,
      bevel: 0,
      gap: 0.028,
      skin: { thigh_l: 1 },
      wall: false,
    }),
  );
  // Knee: a pointed cop with a lame above and below, bent half by each bone.
  const k = kit.at('calf_l');
  const cop = kit.dome([k.x + 0.004, k.y + 0.002, k.z + 0.004], {
    x: 0.074,
    up: 0.08,
    down: 0.085,
    front: 0.076,
    back: 0.07,
  });
  const half = { thigh_l: 0.5, calf_l: 0.5 };
  own.add(
    plate(kit, {
      chart: cop,
      a: [-72, 92],
      h: [18, 60],
      uLines: [0.25, 0.5, 0.75],
      nv: 1,
      gap: 0.006,
      relief: (u) => 0.012 * tent(u),
      thick: 0.007,
      crease: 28,
      zone: 'steel',
      cell: 'steel',
      skin: { thigh_l: 0.75, calf_l: 0.25 },
      wall: ['left', 'right', 'top'],
    }),
  );
  own.add(
    plate(kit, {
      chart: cop,
      a: [-72, 92],
      h: [-62, -18],
      uLines: [0.25, 0.5, 0.75],
      nv: 1,
      gap: 0.006,
      relief: (u) => 0.012 * tent(u),
      thick: 0.007,
      crease: 28,
      zone: 'steel',
      cell: 'steel',
      skin: { thigh_l: 0.25, calf_l: 0.75 },
      wall: ['left', 'right', 'bottom'],
    }),
  );
  own.add(
    plate(kit, {
      chart: cop,
      a: [(v) => -84 + 22 * Math.abs(2 * v - 1), (v) => 112 - 26 * Math.abs(2 * v - 1)],
      h: [(u) => -26 - 12 * tent(u), (u) => 26 + 16 * tent(u)],
      uLines: [0.25, 0.5, 0.75],
      nv: 2,
      gap: 0.014,
      relief: (u, v) => 0.024 * tent(u) ** 1.3 * tent(v),
      thick: 0.009,
      crease: 24,
      zone: 'peak',
      cell: 'steel',
      edge: { all: { w: 0.009, h: 0.004 } },
      skin: half,
    }),
  );
  return kit.cull(base, both(own)).add(both(own));
}

async function feet(kit) {
  const { charts, len, both } = kit;
  const S = len.shin;
  // Only the shoe with its shaft (the third largest piece): the pack's gaiters, straps and buckles would stick out.
  const boots = kit.pieces(kit.leftOf(await kit.vendor('Ranger_Feet_Boots')));
  const shoe = await kit.simplify(
    boots.find((piece) => piece.bounds().min[1] < 0.02).paint({ zone: 'leather' }),
    260,
  );
  const own = new Soup();
  own.add(
    plate(kit, {
      chart: charts.shin,
      a: [(v) => 8 - lerp(78, 62, v), (v) => 8 + lerp(78, 62, v)],
      h: [(u) => S * 0.2 - 0.034 * tent(u), S * 0.9],
      uLines: [0.25, 0.5, 0.75],
      nv: 2,
      gap: 0.028,
      flare: (u, v) => 0.012 * (1 - v) ** 2,
      relief: (u) => 0.013 * tent(u) ** 1.2,
      thick: 0.01,
      crease: 24,
      zone: 'steel',
      cell: 'steel',
      scale: 0.4,
      edge: { all: { w: 0.012, h: 0.005 } },
      skin: { calf_l: 1 },
      rivets: [
        [0.1, 0.12],
        [0.9, 0.12],
        [0.12, 0.88],
        [0.88, 0.88],
      ],
      rivet: { r: 0.0065 },
    }),
  );
  own.add(
    plate(kit, {
      chart: charts.shin,
      a: [(v) => 8 - lerp(40, 28, v), (v) => 8 + lerp(40, 28, v)],
      h: [(u) => S * 0.31 - 0.02 * tent(u), (u) => S * 0.66 + 0.03 * tent(u)],
      uLines: [0.5],
      nv: 2,
      gap: 0.034,
      relief: (u) => 0.014 * tent(u),
      thick: 0.008,
      crease: 14,
      zone: 'stone',
      cell: 'stone',
      scale: 0.34,
      edge: { all: { w: 0.008, h: 0.004 } },
      skin: { calf_l: 1 },
    }),
  );
  own.add(calfPlate(kit, { zone: 'dark', from: 0.18, to: 0.86 }));
  own.add(
    furBand(kit, {
      chart: charts.shin,
      h: [S * 0.0, S * 0.19],
      teeth: 11,
      gap: 0.028,
      puff: 0.02,
      skin: { calf_l: 1 },
    }),
  );
  // Slabs over the foot, from the ankle to the toes.
  const ankle = kit.at('foot_l');
  const ball = kit.at('ball_l');
  const footTree = kit.vendorTree(kit.byJoint(shoe, (j) => /^(foot|ball)_l/.test(j)));
  const chart = kit.field(
    footTree,
    kit.boneFrame(ankle.clone().setY(0.03), ball.clone().setY(0.03), [0, 1, 0]),
    { h: [-0.02, 0.24], reach: 0.2 },
  );
  const R = ball.z - ankle.z;
  for (let k = 0; k < 4; k += 1) {
    const toe = k >= 2;
    own.add(
      plate(kit, {
        chart,
        map: (u, v) => [
          lerp(-74, 74, u),
          lerp(R * (0.18 + k * 0.3), R * (0.52 + k * 0.31), v) + 0.018 * tent(u),
        ],
        uLines: [0.25, 0.5, 0.75],
        nv: 1,
        gap: 0.012 - k * 0.0018,
        relief: (u, v) => 0.007 * tent(u) + 0.005 * v,
        thick: 0.008,
        crease: 25,
        zone: k === 3 ? 'peak' : 'steel',
        cell: 'steel',
        skin: toe ? { ball_l: 0.8, foot_l: 0.2 } : { foot_l: 1 },
        wall: ['top', 'left', 'right'],
      }),
    );
  }
  return kit.cull(shoe, both(own)).add(both(own));
}

function head(kit) {
  const { headBox } = kit;
  const cz = (headBox.min[2] + headBox.max[2]) / 2 - 0.012;
  const crown = headBox.max[1];
  // The ellipsoid leaves the nose out: the rim runs over the forehead, the face stays free.
  const skull = kit.dome([0, crown - 0.105, cz], {
    x: headBox.max[0] + 0.004,
    up: 0.122,
    down: 0.2,
    front: headBox.max[2] - cz - 0.016,
    back: cz - headBox.min[2] + 0.006,
  });
  const skin = { Head: 1 };
  const out = new Soup();
  const cos = (a) => Math.cos((a * Math.PI) / 180);
  const keel = (a) => Math.max(0, cos(a)) ** 8 + 0.6 * Math.max(0, -cos(a)) ** 8;
  /** Lower rim (elevation): above the brows in front, over the ears, down at the nape. */
  const rim = (a) => -8 + 26 * smooth(0.25, 0.95, cos(a));
  // Dome drawn up to a blunt point, a keel from the brow over the crown.
  out.add(
    plate(kit, {
      chart: skull,
      closed: true,
      a: [0, 360],
      h: [(u) => rim(u * 360) + 16, 90],
      nu: 16,
      nv: 4,
      gap: 0.016,
      relief: (u, v, a, e) => 0.013 * keel(a) * smooth(90, 60, e) + 0.034 * smooth(50, 90, e) ** 2,
      thick: 0.008,
      crease: 30,
      zone: 'dome',
      cell: 'steel',
      scale: 0.5,
      skin,
      wall: false,
      bevel: 0,
    }),
  );
  // The range of peaks as a brow plate, highest over the nose, all around the head.
  const range = (u) => RANGE((u + 0.5) % 1);
  const lines = [...new Set(RANGE_U.map((u) => Math.round(((u + 0.5) % 1) * 1000) / 1000))]
    .filter((u) => u > 0.01 && u < 0.99)
    .sort((p, q) => p - q);
  out.add(
    plate(kit, {
      chart: skull,
      closed: true,
      a: [0, 360],
      h: [
        (u) => rim(u * 360),
        (u) => rim(u * 360) + lerp(8, 47 - 10 * Math.max(0, cos(u * 360)), range(u)),
      ],
      uLines: lines,
      nv: 2,
      gap: 0.021,
      relief: (u, v, a) =>
        0.013 * keel(a) + 0.006 * Math.max(0, -cos(a)) ** 4 + 0.009 * v * (range(u) - 0.3),
      thick: 0.008,
      crease: 13,
      zone: 'peak',
      cell: 'steel',
      scale: 0.5,
      shade: (u, v) => lerp(0.62, 1.12, v ** 1.2),
      edge: { bottom: { w: 0.012, h: 0.006 }, top: { w: 0.006, h: 0.003, zone: 'snow' } },
      skin,
      wall: ['top', 'bottom'],
    }),
  );
  // Cheek guards: down to the jaw, pointed forward; nothing crosses the face.
  const jaw = shape(skull, (r, a, e) => r - 0.02 * smooth(-10, -50, e));
  const cheek = plate(kit, {
    chart: jaw,
    a: [
      (v) => lerp(42, 62, smooth(0.2, 0.95, v)) - 6 * smooth(0.3, 0, v),
      (v) => lerp(74, 114, smooth(0, 0.6, v)),
    ],
    h: [(u) => -58 + 14 * u, (u) => rim(lerp(62, 114, u)) + 3],
    nu: 3,
    nv: 4,
    gap: 0.019,
    relief: (u) => 0.007 * tent(u, 0.35),
    thick: 0.008,
    crease: 22,
    zone: 'steel',
    cell: 'steel',
    scale: 0.4,
    edge: { left: { w: 0.009, h: 0.004 }, bottom: { w: 0.009, h: 0.004 } },
    skin,
    lining: 'lining',
    wall: ['left', 'bottom'],
    rivets: [[0.55, 0.86]],
    rivet: { r: 0.007 },
  });
  out.add(kit.both(cheek));
  // Neck guard of two lames.
  for (let k = 0; k < 2; k += 1) {
    out.add(
      plate(kit, {
        chart: skull,
        a: [102 - k * 4, 258 + k * 4],
        h: [(u) => -36 - k * 14 - 5 * tent(u), -4 - k * 24],
        nu: 7,
        nv: 1,
        gap: 0.02 - k * 0.004,
        relief: (u, v) => (0.012 + k * 0.014) * (1 - v) ** 1.5,
        thick: 0.007,
        zone: 'steel',
        cell: 'steel',
        scale: 0.4,
        edge: { bottom: { w: 0.009, h: 0.0035 } },
        skin,
        lining: 'lining',
        wall: ['bottom', 'left', 'right'],
      }),
    );
  }
  return out;
}

export default {
  family: 'ridge',
  palette,
  async build(kit) {
    const armour = chest(kit);
    const shirt = (
      await kit.skinTight((joint) => /^(spine|clavicle|pelvis)/.test(joint), 0.006, 420)
    )
      .paint({ zone: 'leather' })
      .stay(flank(kit));
    const under = tuck(kit, shirt.add(await sleeves(kit)), armour);
    return {
      head: { soup: head(kit), hair: 'none' },
      chest: { soup: under.add(armour) },
      legs: { soup: await legs(kit) },
      hands: { soup: await handsWithGlove(kit) },
      feet: { soup: await feet(kit) },
    };
  },
};
