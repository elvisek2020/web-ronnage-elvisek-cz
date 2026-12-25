/**
 * HIDE (level 3): the hunt instead of the school. Head of a grey wolf as a hood (brow, muzzle and ears over the face), its short mane on
 * the shoulders, a smooth boar pelt with shaggy edges and three buckled straps, patched leather leggings, white wolf fur on the boots.
 */
import {
  bodice,
  pelt,
  belt,
  clamp,
  cord,
  cosd,
  cowl,
  hood,
  legCloth,
  lerp,
  mageCharts,
  plate,
  sind,
  smooth,
  Soup,
  spike,
  spot,
  tent,
  Vector3,
  mesh,
} from './helpers.js';
import { boots, gloves, laces, shirtSleeve, trousers } from './parts.js';
import { strap } from '../../lib/plate.js';

const palette = {
  inside: '#594437',
  fur: '#6b4a32',
  boar: '#6b4a32',
  boarTip: '#765238',
  shirt: '#8a7d66',
  lining: '#2c211a',
  leather: '#5d4230',
  glove: '#7a5d40',
  dark: '#3b2a1f',
  strap: '#4c3526',
  trousers: '#5a4231',
  wolf: '#74736f',
  wolfLight: '#918d86',
  ear: '#6a5c55',
  snow: '#aaa498',
  trim: '#6d5136',
  rope: '#5d4732',
  metal: '#8f8a80',
  tooth: '#c9bfa5',
  nose: '#2b2523',
  paint: '#c4c4c4',
};
async function chest(kit) {
  const { y, both, charts } = kit;
  const { cape, skirt: around } = mageCharts(kit);
  const { tight } = await bodice(kit, { zone: 'shirt' });
  const out = new Soup();
  // One pelt, short-haired: closed over the body, only its edges are shaggy.
  const side = (ang) => Math.abs(sind(ang)) ** 3;
  const low = legCloth(kit, { follow: 0.85, calf: 0 });
  out.add(
    plate(kit, {
      chart: charts.torso,
      closed: true,
      a: [0, 360],
      h: [y.waist - 0.03, (u) => y.shoulder + 0.015 - 0.11 * side(u * 360)],
      nu: 18,
      nv: 4,
      gap: 0.024,
      zone: 'boar',
      cell: 'down',
      repeat: [2, 1],
      crease: 75,
      skin: 'near',
      wall: false,
      relief: (u, v) => 0.003 * Math.sin(v * 17 + u * 25),
      shade: (u, v) => 0.94 + 0.1 * Math.sin(v * 9),
    }),
  );
  // The slit in front, dark, under the straps.
  out.add(
    plate(kit, {
      chart: charts.torso,
      a: [(v) => -2 - 7 * v ** 3, (v) => 2 + 7 * v ** 3],
      h: [y.waist - 0.02, y.shoulder],
      nu: 2,
      nv: 4,
      gap: 0.0265,
      zone: 'dark',
      cell: 'leather',
      scale: 0.4,
      wall: false,
      skin: 'near',
    }),
  );
  out.add(
    pelt(kit, {
      chart: around,
      h: [y.waist + 0.0, y.hip - 0.14],
      teeth: 30,
      rings: 2,
      gap: 0.026,
      puff: 0.018,
      ragged: 0.05,
      skin: low,
      zone: 'boar',
    }),
  );
  // The pelt lies over the shoulders and ends in locks on the upper arm: no puffed sleeves.
  out.add(
    pelt(kit, {
      chart: cape,
      h: [66, 20],
      teeth: 42,
      rings: 1,
      gap: 0.026,
      puff: 0.012,
      ragged: 11,
      nv: 3,
      zone: 'boarTip',
      skin: (p) => {
        const w = smooth(0.1, 0.24, Math.abs(p.x)) * 0.6;
        return { [`upperarm_${p.x > 0 ? 'l' : 'r'}`]: w, spine_03: 1 - w };
      },
    }),
  );
  // Three straps with buckles across the chest.
  for (const h of [y.chest + 0.045, y.belly + 0.05, y.waist + 0.035]) {
    const skin = h > y.chest ? { spine_03: 1 } : h > y.belly ? { spine_02: 1 } : { spine_01: 1 };
    out.add(
      strap(kit, {
        chart: mageCharts(kit).skirt.r ? charts.torso : charts.torso,
        path: [
          [-40, h],
          [-20, h],
          [0, h],
          [20, h],
          [40, h],
        ],
        width: 0.028,
        zone: 'strap',
        gap: 0.046,
        nu: 8,
        thick: 0.014,
        buckle: 0.5,
        skin,
      }),
    );
  }
  out.add(belt(kit, { width: 0.044, gap: 0.056, zone: 'strap' }));
  // A string of teeth.
  const P = (a) => spot(cape, a, 20 - 14 * cosd(a) ** 2, 0.05).p;
  const skin = { spine_03: 1 };
  out.add(cord(kit, { points: [-62, -40, -20, 0, 20, 40, 62].map(P), r: 0.0035, sides: 3, skin }));
  for (const [a, l] of [
    [-30, 0.034],
    [-15, 0.042],
    [0, 0.055],
    [15, 0.042],
    [30, 0.034],
  ])
    out.add(
      spike(kit, {
        p: P(a),
        d: new Vector3(0, -1, 0.12),
        long: l,
        r: 0.008,
        bend: new Vector3(0, 0, 0.008),
        zone: 'tooth',
        cell: 'metal',
        skin,
        levels: 2,
      }),
    );
  out.add(both(shirtSleeve(kit, { puff: 0.007, cuff: { w: 0.016, h: 0.003, zone: 'trim' } })));
  return kit.cull(tight, out).add(out);
}
function head(kit) {
  const { cape } = mageCharts(kit);
  const out = new Soup();
  const cap = hood(kit, {
    zone: 'wolf',
    cell: 'down',
    repeat: [2, 2],
    peak: 0.004,
    lean: 0.045,
    tail: 0.05,
    brow: 0.004,
    edge: null,
    waves: 0.003,
    shade: (u, v) => lerp(1.2, 0.85, v),
  });
  out.add(cap);
  const headSkin = { Head: 1 };
  // Short fur around the face: tufts that point outwards and back.
  const line = Array.from(
    { length: 31 },
    (_, i) => lerp(-142, 142, i / 30) + (i % 30 ? 5 * (kit.random() - 0.5) : 0),
  );
  const tris = [];
  const shades = new Map();
  for (const [layer, back, out0, long] of [
    [0, 0.0, 0.0, 0.034],
    [1, 0.022, 0.002, 0.036],
  ]) {
    for (let i = 0; i + 1 < line.length; i += 1) {
      const [a0, a1] = [line[i] + layer * 4, line[i + 1] + layer * 4];
      const am = (a0 + a1) / 2;
      const front = cap.map((am / 146 + 1) / 2, 0)[1] - back;
      const root = (a, g, dh) => spot(cap.chart, a, front + dh, g).p;
      const [l, r] = [root(a0 - 2, 0.002 + out0, 0.006), root(a1 + 2, 0.002 + out0, 0.006)];
      const top = root(am, 0.008 + out0, -0.006);
      const tip = root(
        am + 7 * (kit.random() - 0.5),
        0.003 + 0.006 * kit.random(),
        -long * (0.6 + 0.9 * kit.random()),
      );
      for (const t of [
        [l, top, tip],
        [top, r, tip],
      ])
        tris.push(t);
      for (const [p, k] of [
        [l, 0.86],
        [r, 0.86],
        [top, 1.0],
        [tip, 1.12],
      ])
        shades.set(p, k * (layer ? 0.9 : 1));
    }
  }
  const mane = mesh(kit, tris, {
    zone: 'wolfLight',
    cell: 'down',
    skin: (p) => {
      const w = smooth(kit.y.neck + 0.035, kit.y.head + 0.05, p.y);
      return { Head: w, spine_03: 1 - w };
    },
    crease: 70,
    uv: (p, t, k) =>
      [
        [0.1, 0.05],
        [0.16, 0.05],
        [0.13, 0.7],
      ][k],
    shade: (p) => shades.get(p) ?? 1,
  });
  const flip = mane.clone();
  for (let t = 0; t < flip.triangles; t += 1)
    for (const [key, n] of [
      ['pos', 3],
      ['uv', 2],
      ['joint', 4],
      ['weight', 4],
      ['shade', 1],
    ]) {
      const i = t * 3 * n;
      for (let k = 0; k < n; k += 1)
        [flip[key][i + n + k], flip[key][i + 2 * n + k]] = [
          flip[key][i + 2 * n + k],
          flip[key][i + n + k],
        ];
    }
  flip.nrm = mane.nrm.slice();
  out.add(mane).add(kit.computeNormals(flip, 70));
  // The face of the wolf over the brow: a broad short muzzle that ends in a nose, dark slits of eyes, two fangs beside the forehead.
  const [, lip] = cap.map(0.5, 0);
  const snout = plate(kit, {
    chart: cap.chart,
    nu: 6,
    nv: 4,
    gap: 0.004,
    thick: 0.012,
    crease: 45,
    zone: 'wolfLight',
    cell: 'down',
    repeat: [1, 1],
    skin: headSkin,
    wall: ['bottom', 'left', 'right'],
    map: (u, v) => [lerp(-1, 1, u) * lerp(17, 33, v), lerp(lip + 0.026, lip - 0.066, v)],
    relief: (u, v) =>
      0.03 * Math.sin(Math.PI * clamp(0.1 + u * 0.8)) ** 0.8 * (1 - v) ** 0.7 +
      0.008 * tent(u) * (1 - v),
    shade: (u, v) => lerp(1.08, 0.88, v) * (0.9 + 0.16 * tent(u)),
  });
  out.add(snout);
  const nose = spot(cap.chart, 0, lip + 0.022, 0.032).p;
  out.add(
    mesh(
      kit,
      [
        [
          new Vector3(-0.014, 0.006, 0),
          new Vector3(0, -0.008, 0.008),
          new Vector3(0.014, 0.006, 0),
        ],
        [
          new Vector3(-0.014, 0.006, 0),
          new Vector3(0.014, 0.006, 0),
          new Vector3(0, 0.012, -0.008),
        ],
        [
          new Vector3(-0.014, 0.006, 0),
          new Vector3(0, -0.012, -0.004),
          new Vector3(0, -0.008, 0.008),
        ],
        [
          new Vector3(0.014, 0.006, 0),
          new Vector3(0, -0.008, 0.008),
          new Vector3(0, -0.012, -0.004),
        ],
      ].map((tri) => tri.map((q) => q.add(nose))),
      { zone: 'nose', cell: 'leather', skin: headSkin, crease: 60 },
    ),
  );
  for (const s of [1, -1]) {
    out.add(
      plate(kit, {
        chart: cap.chart,
        nu: 2,
        nv: 1,
        gap: 0.0145,
        thick: 0.002,
        zone: 'nose',
        cell: 'leather',
        scale: 0.1,
        skin: headSkin,
        wall: false,
        map: (u, v) => [
          s * lerp(20, 37, u),
          lip - 0.052 - 0.006 * u + (v - 0.5) * 0.013 * (1 - (2 * u - 1) ** 2 * 0.8),
        ],
      }),
    );
    const f = spot(cap.chart, s * 15, lip + 0.02, 0.006).p;
    out.add(
      spike(kit, {
        p: f,
        d: new Vector3(0, -1, 0.1),
        long: 0.026,
        r: 0.0055,
        sides: 4,
        levels: 1,
        zone: 'tooth',
        cell: 'metal',
        skin: headSkin,
      }),
    );
  }
  // Ears: a dark cup in a light shell. Muzzle: a short snout over the brow with a nose and two teeth.
  const ear = new Soup();
  const base = spot(cap.chart, 40, 0.012, -0.004).p;
  const tip = base.clone().add(new Vector3(0.026, 0.078, -0.012));
  const w = 0.04;
  const at = (dx, dy, dz) => base.clone().add(new Vector3(dx, dy, dz));
  // Light fur in front, a dark hollow in it, grey shell behind.
  const [inn, outer, back, low] = [
    at(-w, 0.012, 0.004),
    at(w * 0.8, -0.034, 0.002),
    at(0.004, -0.012, -0.04),
    at(-0.002, -0.014, 0.026),
  ];
  const furUv = (p, t, k) =>
    [
      [0.1, 0.05],
      [0.3, 0.05],
      [0.2, 0.9],
    ][k];
  ear.add(
    mesh(
      kit,
      [
        [inn, low, tip],
        [low, outer, tip],
      ],
      { zone: 'wolfLight', cell: 'fur', skin: headSkin, crease: 60, uv: furUv },
    ),
  );
  ear.add(
    mesh(
      kit,
      [
        [outer, back, tip],
        [back, inn, tip],
      ],
      { zone: 'wolf', cell: 'fur', skin: headSkin, crease: 60, uv: furUv },
    ),
  );
  const inside = (q, k) =>
    q
      .clone()
      .lerp(low.clone().lerp(tip, 0.36), k)
      .add(new Vector3(0, 0, 0.004));
  ear.add(
    mesh(
      kit,
      [
        [inside(inn, 0.42), inside(low, 0.35), inside(tip, 0.3)],
        [inside(low, 0.35), inside(outer, 0.42), inside(tip, 0.3)],
      ],
      { zone: 'ear', cell: 'fur', skin: headSkin, crease: 60, uv: furUv },
    ),
  );
  out.add(kit.both(ear));
  // Mane on the shoulders.
  const skin = (p) => {
    const k = smooth(0.12, 0.26, Math.abs(p.x)) * 0.5;
    return { [`upperarm_${p.x > 0 ? 'l' : 'r'}`]: k, spine_03: 1 - k };
  };
  out.add(
    cowl(kit, {
      zone: 'wolf',
      cell: 'down',
      low: () => 48,
      repeat: [2, 1],
      nu: 12,
      nv: 2,
      gap: 0.03,
      wall: false,
    }),
  );
  out.add(
    pelt(kit, {
      chart: cape,
      h: [62, 14],
      teeth: 36,
      rings: 2,
      gap: 0.038,
      puff: 0.018,
      ragged: 10,
      skin,
      zone: 'wolf',
    }),
  );
  out.add(
    pelt(kit, {
      chart: cape,
      h: [73, 44],
      teeth: 30,
      rings: 1,
      gap: 0.05,
      puff: 0.016,
      ragged: 8,
      skin: { spine_03: 0.8, neck_01: 0.2 },
      zone: 'wolfLight',
    }),
  );
  return out;
}
async function legs(kit) {
  const { charts, len, both } = kit;
  const base = await trousers(kit, { triangles: 480 });
  const T = len.thigh;
  const own = new Soup();
  own.add(
    plate(kit, {
      chart: charts.thigh,
      a: [-8, 62],
      h: [T * 0.34, T * 0.66],
      nu: 4,
      nv: 2,
      gap: 0.016,
      zone: 'paint',
      cell: 'patch',
      fit: true,
      skin: { thigh_l: 1 },
      thick: 0.006,
    }),
  );
  own.add(
    plate(kit, {
      chart: charts.thigh,
      a: [-52, 74],
      h: [T * 0.84, T * 1.08],
      nu: 5,
      nv: 3,
      gap: 0.018,
      relief: (u, v) => 0.012 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v),
      zone: 'dark',
      cell: 'leather',
      scale: 0.3,
      edge: { all: { w: 0.008, h: 0.002, zone: 'dark' } },
      skin: 'near',
    }),
  );
  for (const f of [0.3, 0.74])
    own.add(
      strap(kit, {
        chart: charts.thigh,
        path: [0, 90, 180, 270, 358].map((a) => [a + 20, T * f]),
        width: 0.024,
        zone: 'strap',
        gap: 0.018,
        nu: 9,
        bevel: 0,
        wall: false,
        skin: { thigh_l: 1 },
        buckle: 0.15,
      }),
    );
  return base.add(both(own));
}
const hands = (kit) =>
  gloves(kit, {
    cuff: [0.5, 1],
    flare: 0.012,
    edge: { w: 0.012, h: 0.004, zone: 'dark' },
    wrap: [0.72, 0.94],
  });
const feet = async (kit) => {
  const own = await boots(kit, {
    zone: 'leather',
    cuff: [0.18, 0.62],
    cut: 0.9,
    cuffZone: 'snow',
    cuffCell: 'down',
    repeat: [4, 1],
    flare: 0.004,
    extra: (S) =>
      laces(kit, {
        chart: kit.charts.shin,
        h: [S * 0.24, S * 0.86],
        turns: 2,
        gap: 0.056,
        r: 0.006,
        zone: 'strap',
        skin: { calf_l: 1 },
      }),
  });
  const S = kit.len.shin;
  for (const [from, to, puff] of [
    [0.02, 0.24, 0.026],
    [0.54, 0.76, 0.014],
    [0.72, 0.9, 0.01],
  ])
    own.add(
      kit.both(
        pelt(kit, {
          chart: kit.charts.shin,
          h: [S * from, S * to],
          teeth: 14,
          rings: 1,
          gap: 0.04,
          puff,
          ragged: 0.03,
          zone: 'snow',
          skin: { calf_l: 1 },
        }),
      ),
    );
  return own;
};
export default {
  family: 'hide',
  palette,
  async build(kit) {
    return {
      head: { soup: head(kit), hair: 'hood' },
      chest: { soup: await chest(kit) },
      legs: { soup: await legs(kit) },
      hands: { soup: await hands(kit) },
      feet: { soup: await feet(kit) },
    };
  },
};
