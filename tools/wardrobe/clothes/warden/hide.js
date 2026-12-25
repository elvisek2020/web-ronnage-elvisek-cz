/**
 * HIDE (level 3): what a hunter makes of his first furs, after its painted icons. The hood of a grey wolf with its ears, a shaggy boar
 * jerkin closed with straps, a fur over the shoulders, patched leather trousers, white boots laced with thongs.
 */
import {
  backplate,
  brow,
  faceOn,
  mantleChart,
  paintedBreast,
  cuff,
  furRoll,
  glove,
  grow,
  HEAD,
  hipChart,
  knee,
  legCloth,
  lerp,
  limbStrap,
  castDome,
  sheet,
  plate,
  pointOn,
  remap,
  seat,
  shape,
  shoe,
  sin,
  smooth,
  Soup,
  strap,
  tent,
  trouserChart,
  tucked,
  Vector3,
  VEST,
} from './helpers.js';
import { shirtOf } from './plain.js';

const palette = {
  boar: '#634630',
  boar2: '#4a3425',
  wolf: '#75726e',
  wolf2: '#5f5d5a',
  wolf3: '#8f8b86',
  white: '#c6c0b6',
  white2: '#a19b91',
  nose: '#26211f',
  leather: '#704a2d',
  patch: '#8a6340',
  strap: '#4b3020',
  trim: '#8c8778',
  linen: '#a8977a',
  lining: '#4a372a',
  pink: '#8d8179',
  metal: '#8c8778',
  cloth: '#a8977a',
  steel: '#8c8778',
};

async function chest(kit) {
  const { y } = kit;
  const out = new Soup();
  const fur = {
    zone: 'boar',
    cell: 'fur',
    repeat: [3, 2],
    crease: 80,
    wall: false,
    rivets: [],
    skin: { near: true, stiff: 0.2 },
  };
  // Jerkin: fur over the whole trunk, open in front, straps with buckles across.
  const front = paintedBreast(kit, 'hide', {
    side: VEST,
    ends: 0.03,
    keel: 0,
    swell: 0.014,
    drop: 0,
    low: y.waist - 0.06,
    crease: 70,
    skin: { near: true, stiff: 0.2 },
    edge: { w: 0.01, h: 0.006, zone: 'boar2' },
  });
  out.add(front);
  out.add(
    backplate(kit, {
      ...fur,
      side: VEST,
      keel: 0,
      low: y.waist - 0.04,
      edge: { w: 0.012, h: 0.006, zone: 'boar2' },
    }),
  );
  // Skirt of the jerkin: two rows of ragged locks.
  const hang = legCloth(kit, { follow: 0.88, calf: 0, blend: 0.05, lag: 0 });
  out.add(
    furRoll(kit, {
      chart: shape(seat(kit), (r, a, h) => r + 0.03 * smooth(y.waist, y.hip - 0.1, h)),
      rows: [
        [y.waist - 0.07, y.hip - 0.13, 0.014, 'boar2'],
        [y.waist - 0.015, y.hip - 0.05, 0.016, 'boar'],
      ],
      locks: 24,
      gap: 0.018,
      ragged: 0.045,
      skin: hang,
    }),
  );
  // Belt of plain leather, a pouch on the hip.
  out.add(
    plate(kit, {
      chart: hipChart(kit),
      closed: true,
      a: [0, 360],
      h: [y.waist - 0.065, y.waist - 0.03],
      nu: 18,
      nv: 1,
      gap: 0.03,
      thick: 0.008,
      zone: 'strap',
      cell: 'leather',
      skin: { pelvis: 0.7, spine_01: 0.3 },
      wall: ['top', 'bottom'],
    }),
  );
  out.add(
    plate(kit, {
      chart: hipChart(kit),
      a: [-74, -42],
      h: [y.waist - 0.145, y.waist - 0.05],
      uLines: [0.25, 0.75],
      vLines: [0.3, 0.75],
      gap: 0.03,
      relief: (u, v) => 0.034 * Math.min(tent(u) * 3, 1) * Math.min(tent(v) * 2.6, 1),
      thick: 0.006,
      zone: 'patch',
      cell: 'leather',
      skin: { pelvis: 0.8, thigh_r: 0.2 },
      edge: { top: { w: 0.02, h: 0.03, zone: 'leather' } },
      crease: 40,
      wall: false,
    }),
  );

  // A flat pelt over the shoulders in one piece, smooth, only its border is ragged; a strap holds it.
  const { chart: mantle, skin: lies } = mantleChart(kit, { out: 0.05, rise: 0.036 });
  const reach = (a) => 0.045 * Math.abs(sin(a)) ** 3;
  out.add(
    furRoll(kit, {
      chart: mantle,
      locks: 40,
      gap: 0.01,
      ragged: 0.028,
      skin: lies,
      lines: 3,
      rows: [
        [y.neck - 0.03, (a) => y.neck - 0.1 - reach(a), 0.012, 'boar2'],
        [y.neck + 0.03, (a) => y.neck - 0.07 - reach(a) * 0.8, 0.016, 'boar'],
      ],
    }),
  );
  return (await shirtOf(kit, out)).add(out);
}

function hands(kit) {
  const { charts, len, both } = kit;
  const L = len.forearm;
  const out = new Soup();
  out.add(
    cuff(kit, {
      zone: 'patch',
      cell: 'leather',
      from: 0.3,
      flare: 0.009,
      peak: 0.01,
      edge: {
        bottom: { w: 0.01, h: 0.003, zone: 'leather' },
        top: { w: 0.009, h: 0.003, zone: 'leather' },
      },
    }),
  );
  for (const s of [1, -1])
    out.add(
      strap(kit, {
        chart: charts.forearm,
        path: [
          [90 - 95 * s, L * 0.4],
          [90, L * 0.6],
          [90 + 95 * s, L * 0.8],
        ],
        width: 0.014,
        zone: 'strap',
        nu: 6,
        bevel: 0,
        gap: 0.026,
        wall: false,
        skin: { lowerarm_l: 1 },
      }),
    );
  return both(out);
}

async function legs(kit) {
  const { len, both } = kit;
  const T = len.thigh;
  const base = tucked(
    kit,
    await kit.simplify(kit.leftOf(await kit.vendor('Ranger_Legs')).paint({ zone: 'leather' }), 460),
  );
  const cloth = trouserChart(kit, base);
  const own = new Soup();
  // Patches sewn on, knee pads, a strap with a buckle.
  own.add(
    plate(kit, {
      chart: cloth,
      a: [-14, 46],
      h: [() => T * 0.36, (u) => T * 0.62 + 0.012 * tent(u)],
      uLines: [0.33, 0.66],
      nv: 1,
      gap: 0.004,
      thick: 0.004,
      zone: 'patch',
      cell: 'leather',
      skin: { thigh_l: 1 },
      edge: { all: { w: 0.006, h: 0.002, zone: 'strap' } },
    }),
  );
  own.add(
    plate(kit, {
      chart: cloth,
      a: [104, 158],
      h: [T * 0.5, T * 0.78],
      uLines: [0.33, 0.66],
      nv: 1,
      gap: 0.004,
      thick: 0.004,
      zone: 'boar2',
      cell: 'leather',
      skin: { thigh_l: 1 },
      edge: { all: { w: 0.006, h: 0.002, zone: 'strap' } },
    }),
  );
  own.add(
    limbStrap(kit, cloth, T * 0.7, [0, 360], {
      gap: 0.008,
      skin: { thigh_l: 1 },
      nu: 9,
      buckle: 0.12,
    }),
  );
  own.add(
    knee(kit, {
      zone: 'patch',
      cell: 'leather',
      size: 1.13,
      point: 12,
      spike: 0.012,
      wings: null,
      edge: { all: { w: 0.009, h: 0.004, zone: 'strap' } },
    }),
  );
  return base.add(both(own));
}

async function feet(kit) {
  const S = kit.len.shin;
  const shin = kit.charts.shin;
  const boot = await shoe(kit, { zone: 'leather', triangles: 380 });
  const own = new Soup();
  const calf = { calf_l: 1 };
  // Smooth white fur, a thick turned cuff on top.
  own.add(
    furRoll(kit, {
      chart: shin,
      rows: [
        [S * 0.5, S * 0.9, 0.012, 'white2'],
        [S * 0.16, S * 0.58, 0.014, 'white2'],
      ],
      locks: 16,
      gap: 0.024,
      ragged: 0.024,
      skin: calf,
    }),
  );
  own.add(
    furRoll(kit, {
      chart: shin,
      rows: [[S * 0.0, S * 0.24, 0.026, 'white']],
      locks: 18,
      gap: 0.03,
      ragged: 0.026,
      skin: calf,
    }),
  );
  for (const s of [1, -1]) {
    own.add(
      strap(kit, {
        chart: shin,
        path: [
          [10 - 120 * s, S * 0.42],
          [10, S * 0.6],
          [10 + 120 * s, S * 0.78],
        ],
        width: 0.016,
        zone: 'strap',
        nu: 8,
        bevel: 0,
        gap: 0.044,
        wall: false,
        skin: calf,
      }),
    );
    own.add(
      strap(kit, {
        chart: shin,
        path: [
          [190 - 80 * s, S * 0.42],
          [190, S * 0.6],
          [190 + 80 * s, S * 0.78],
        ],
        width: 0.016,
        zone: 'strap',
        nu: 5,
        bevel: 0,
        gap: 0.044,
        wall: false,
        skin: calf,
      }),
    );
  }
  return kit.cull(boot, kit.both(own)).add(kit.both(own));
}

async function head(kit) {
  // The hood of the pack grown a little and covered with grey hair that runs back from the brow.
  const raw = brow(kit, grow(await kit.simplify(await kit.vendor('Ranger_Head_Hood'), 700), 0.009));
  const box = raw.bounds();
  const cz = (box.min[2] + box.max[2]) / 2 - 0.01;
  const cy = box.max[1] - 0.13;
  const at = (p) => {
    const a = Math.atan2(p.x, p.z - cz) / (2 * Math.PI) + 0.5;
    return [a * 5, 1.98 - ((p.y - box.min[1]) / (box.max[1] - box.min[1])) * 1.98];
  };
  at.wrap = 5;
  const out = faceOn(kit, remap(kit, raw, 'fur', at).paint({ zone: 'wolf2' }), 'head_hide');
  const skull = castDome(kit, raw, [0, cy, cz]);
  const grip = { Head: 0.85, neck_01: 0.15 };
  // The pelt in three layers from the crown down to the nape.
  out.add(
    furRoll(kit, {
      chart: skull,
      a: [58, 302],
      locks: 18,
      gap: 0.004,
      ragged: 17,
      skin: grip,
      rows: [
        [-6, -46, 0.02, 'wolf2'],
        [30, -14, 0.022, 'wolf'],
        [78, 20, 0.02, 'wolf'],
      ],
    }),
  );
  // The pelt hangs over the brow in two rows of locks.
  out.add(
    furRoll(kit, {
      chart: skull,
      a: [-66, 66],
      locks: 13,
      gap: 0.004,
      ragged: 11,
      skin: HEAD,
      rows: [
        [70, 42, 0.014, 'wolf'],
        [56, 33, 0.018, 'wolf3'],
      ],
    }),
  );
  const half = new Soup();
  // Ears: a fur shell with a dark inside.
  const base = pointOn(skull, 50, 50, 0.0);
  const up = new Vector3(0.42, 1, -0.08).normalize();
  const wide = new Vector3(0.8, -0.3, -0.45).normalize();
  const front = new Vector3().crossVectors(wide, up).normalize();
  if (front.z < 0) front.negate();
  const ear = (w, h, z, zone, bulge, s) => {
    const row = [
      [0, 1],
      [0.35, 1.0],
      [0.7, 0.55],
      [1, 0],
    ];
    const pts = (u, v) => {
      const width = (row.find(([k]) => k === v)?.[1] ?? 0) * w * 0.5;
      const x = (u - 0.5) * 2;
      return base
        .clone()
        .addScaledVector(up, v * h)
        .addScaledVector(wide, x * width)
        .addScaledVector(front, z + bulge * (1 - x * x) * (1 - v * 0.6));
    };
    return { pts, row, zone, s };
  };
  const shell = ear(0.088, 0.115, -0.012, 'wolf2', -0.022, 1);
  half.add(
    sheet(kit, {
      uLines: [0, 0.25, 0.5, 0.75, 1],
      vLines: shell.row.map(([k]) => k),
      at: shell.pts,
      zone: 'wolf2',
      cell: 'fur',
      uv: (u, v) => [u * 0.3, v * 0.8],
      skin: HEAD,
      crease: 70,
      out: () => front.clone().negate(),
    }),
  );
  const inner = ear(0.088, 0.115, -0.012, 'pink', 0.004, 1);
  half.add(
    sheet(kit, {
      uLines: [0, 0.25, 0.5, 0.75, 1],
      vLines: inner.row.map(([k]) => k),
      at: (u, v) =>
        u === 0 || u === 1 ? shell.pts(u, v) : inner.pts(u, v).addScaledVector(front, -0.008),
      zone: 'pink',
      cell: 'fur',
      uv: (u, v) => [u * 0.3, v * 0.8],
      skin: HEAD,
      crease: 70,
      out: () => front,
      shade: (u) => lerp(1.4, 0.6, Math.sin(u * Math.PI)),
    }),
  );
  out.add(kit.both(half));
  return out;
}

export default {
  family: 'hide',
  palette,
  async build(kit) {
    return {
      head: { soup: await head(kit), hair: 'hood' },
      chest: { soup: await chest(kit) },
      legs: { soup: await legs(kit) },
      hands: { soup: (await glove(kit, { zone: 'leather' })).add(hands(kit)) },
      feet: { soup: await feet(kit) },
    };
  },
};
