/**
 * BEACON (level 18): keeper of the fire on the coast, the end of the road. Midnight blue silk, every edge drawn in gold; a mantle cut into
 * flames, a tabard with the great flame, a cape behind, gold flames rising from the shoulders and a golden one on the brow.
 */
import { backCloth } from '../../lib/cloth.js';
import {
  bodice,
  belt,
  BELT_SKIN,
  clamp,
  collar,
  crest,
  cosd,
  cowl,
  disc,
  foreSleeve,
  gem,
  hood,
  legCloth,
  lerp,
  mageCharts,
  mantleSkin,
  mesh,
  panel,
  plate,
  skirt,
  sleeve,
  smooth,
  Soup,
  spot,
  tent,
  underside,
  Vector3,
} from './helpers.js';
import { boots, gloves, trousers } from './parts.js';

const palette = {
  inside: '#28345c',
  cloth: '#1f2a4e',
  cloth2: '#1a2342',
  light: '#273560',
  shirt: '#5b5a78',
  lining: '#222c50',
  leather: '#4c3423',
  glove: '#2a3452',
  dark: '#20263c',
  strap: '#4c3423',
  trousers: '#22283c',
  trim: '#b5873a',
  gold: '#c79540',
  metal: '#c99a44',
  gem: '#ff9a35',
  paint: '#c4c4c4',
};
const GOLD = { w: 0.014, h: 0.005, zone: 'trim' };
/** A flame cut from gold sheet: outline in its own plane (x across, y up, box 1 x 1.6), bent backwards. */
const TONGUE = [
  [0, 0],
  [0.3, 0.1],
  [0.44, 0.36],
  [0.4, 0.62],
  [0.5, 0.86],
  [0.27, 0.74],
  [0.2, 0.98],
  [0.26, 1.26],
  [0.06, 1.62],
  [-0.02, 1.2],
  [-0.2, 0.98],
  [-0.2, 0.72],
  [-0.36, 0.92],
  [-0.46, 0.58],
  [-0.42, 0.3],
  [-0.26, 0.08],
];
function flame(
  kit,
  { p, up, side, n, size, skin, lean = 0.12, zone = 'gold', thick = 0.007, cell = 'metal' },
) {
  const at = ([x, y], out) =>
    p
      .clone()
      .addScaledVector(side, x * size)
      .addScaledVector(up, y * size)
      .addScaledVector(n, out - lean * size * (y / 1.6) ** 2);
  const heart = [0.0, 0.56];
  const tris = [];
  for (let i = 0; i < TONGUE.length; i += 1) {
    const [a, b] = [TONGUE[i], TONGUE[(i + 1) % TONGUE.length]];
    tris.push(
      [at(heart, thick * 1.7), at(a, 0), at(b, 0)],
      [at(heart, -thick * 1.7), at(b, 0), at(a, 0)],
    );
  }
  const soup = mesh(kit, tris, {
    zone,
    cell,
    skin,
    crease: 12,
    uv: (q) => [
      clamp(0.5 + q.clone().sub(p).dot(side) / size),
      clamp(q.clone().sub(p).dot(up) / size / 1.6),
    ],
    shade: (q) => lerp(0.8, 1.25, clamp(q.clone().sub(p).dot(up) / size / 1.6)),
  });
  // Faces look away from the sheet whatever the handedness of side, up and n.
  const probe = new Vector3().fromArray(soup.nrm, 0);
  if (probe.dot(n) < 0) {
    for (let t = 0; t < soup.triangles; t += 1)
      for (const [key, k] of [
        ['pos', 3],
        ['uv', 2],
        ['joint', 4],
        ['weight', 4],
        ['shade', 1],
      ]) {
        const i = t * 3 * k;
        for (let c = 0; c < k; c += 1)
          [soup[key][i + k + c], soup[key][i + 2 * k + c]] = [
            soup[key][i + 2 * k + c],
            soup[key][i + k + c],
          ];
      }
    kit.computeNormals(soup, 12);
  }
  return soup;
}
/** Hem cut into flames: `n` tongues, leaning to one side. */
const tongues = (n, deep) => (ang) => {
  const x = (((((ang % 360) + 360) % 360) / 360) * n) % 1;
  return deep * (x < 0.62 ? (x / 0.62) ** 1.7 : ((1 - x) / 0.38) ** 0.8);
};
const tongueLines = (n) =>
  Array.from(
    { length: n * 4 },
    (_, i) => (Math.floor(i / 4) + [0, 0.34, 0.62, 0.8][i % 4]) / n,
  ).filter((u) => u > 0);
async function chest(kit) {
  const { y, both, charts } = kit;
  const { skirt: around, cape } = mageCharts(kit);
  const { tight, drape } = await bodice(kit, { cell: 'silk' });
  const out = new Soup().add(drape);
  const base = 0.1;
  // The robe, flames along the hem; two long gold-edged points over it on each side.
  const robe = {
    hem: (a) => base + 0.07 * Math.max(0, -cosd(a)),
    flare: 0.17,
    power: 1.35,
    count: 10,
    depth: 0.03,
    phase: 0,
  };
  out.add(underside(kit, robe));
  out.add(
    skirt(kit, {
      ...robe,
      nu: 30,
      shadeBy: 0.38,
      rows: [
        { to: 0.28, zone: 'paint', cell: 'beacon_hem', repeat: [5, 1], nv: 2 },
        { zone: 'cloth', cell: 'silk', nv: 6 },
      ],
    }),
  );
  const flow = legCloth(kit);
  out.add(
    both(
      panel(kit, {
        at: 62,
        width: (v) => lerp(0.4, 0.16, v ** 0.7),
        top: y.waist,
        hem: 0.62,
        base,
        tip: (u) => 0.2 * tent(u, 0.45),
        flare: 0.17,
        power: 1.35,
        gap: 0.05,
        nu: 6,
        nv: 5,
        zone: 'light',
        cell: 'silk',
        skin: flow,
        edge: { bottom: { ...GOLD, w: 0.018 }, left: GOLD, right: GOLD },
      }),
    ),
  );
  // Tabard with the great flame, and its shorter brother on the chest.
  out.add(
    panel(kit, {
      at: 0,
      width: (v) => lerp(0.27, 0.17, v),
      top: y.waist,
      hem: 0.26,
      base,
      tip: (u) => 0.09 * tent(u),
      flare: 0.17,
      power: 1.35,
      gap: 0.05,
      nu: 4,
      nv: 7,
      zone: 'paint',
      cell: 'beacon_tabard',
      fit: true,
      edge: { bottom: { ...GOLD, w: 0.018 } },
      skin: legCloth(kit, { blend: 0.15, spread: 0.2 }),
    }),
  );
  out.add(
    plate(kit, {
      chart: charts.torso,
      a: [(v) => -lerp(20, 27, v), (v) => lerp(20, 27, v)],
      h: [y.waist, y.shoulder],
      nu: 4,
      nv: 4,
      gap: 0.021,
      zone: 'light',
      cell: 'silk',
      edge: { left: GOLD, right: GOLD },
      wall: ['left', 'right'],
      skin: 'near',
    }),
  );
  out.add(
    crest(kit, {
      cell: 'beacon_flame',
      at: 0,
      h: [y.waist + 0.04, y.chest + 0.03],
      gap: 0.0245,
      wide: 0.8,
    }),
  );
  // Cape behind, from the shoulders to the calves, one point.
  const back = {
    ...around,
    r: (a, h) => Math.max(around.r(a, h), charts.torso.r(a, Math.min(h, y.shoulder)) + 0.004),
  };
  const sway = legCloth(kit);
  const high = backCloth(kit, { sway: 0.3 });
  const capeSkin = (p) => {
    const w = smooth(y.waist + 0.06, y.hip - 0.05, p.y);
    const o = {};
    for (const [m, k] of [
      [high(p), 1 - w],
      [sway(p), w],
    ])
      for (const [j, x] of Object.entries(m)) o[j] = (o[j] ?? 0) + x * k;
    return o;
  };
  out.add(
    plate(kit, {
      chart: back,
      a: [(v) => 180 - lerp(50, 44, v), (v) => 180 + lerp(50, 44, v)],
      h: [(u) => 0.34 - 0.13 * tent(u), y.shoulder + 0.0],
      nu: 6,
      nv: 8,
      gap: 0.03,
      flare: (u, v, a, h) =>
        0.2 * clamp((y.waist + 0.1 - h) / (y.waist - 0.1)) ** 1.2 +
        0.012 * (1 - v) * Math.cos(u * 6 * Math.PI),
      thick: 0.006,
      crease: 60,
      zone: 'paint',
      cell: 'beacon_cape',
      fit: true,
      lining: 'lining',
      skin: capeSkin,
      edge: {
        bottom: { ...GOLD, w: 0.022 },
        left: { ...GOLD, w: 0.018 },
        right: { ...GOLD, w: 0.018 },
      },
      wall: ['bottom', 'left', 'right'],
    }),
  );
  // Mantle in two tiers cut into flames, gold on every tongue.
  const over = mantleSkin(kit, { arm: 0.72 });
  const tier = (n, deep, low, high2, gap, zone, lining) =>
    plate(kit, {
      chart: cape,
      closed: true,
      a: [0, 360],
      uLines: tongueLines(n),
      h: [(u) => low(u * 360) - tongues(n, deep)(u * 360), high2],
      nv: 3,
      gap,
      relief: (u, v) => 0.016 * (1 - v) ** 1.5 + 0.03 * Math.max(0, -cosd(u * 360)) ** 2,
      thick: 0.006,
      crease: 50,
      zone,
      cell: 'silk',
      scale: 0.7,
      ...(lining ? { lining } : {}),
      edge: { bottom: { ...GOLD, w: 0.013 } },
      skin: over,
      wall: ['bottom'],
      shade: (u, v) => lerp(1.12, 0.85, v),
    });
  out.add(tier(14, 22, (a) => 13 + 6 * Math.max(0, cosd(a)) ** 2, 60, 0.024, 'cloth', 'lining'));
  out.add(tier(12, 17, (a) => 34 + 4 * Math.max(0, cosd(a)) ** 2, 68, 0.036, 'light'));
  // Gold on the shoulders: a sheet with a flame that rises from it.
  const s = kit.at('upperarm_l');
  const b = kit.big;
  const ball = kit.dome([s.x + 0.0, s.y - 0.035, s.z + 0.004], {
    x: 0.1 * b,
    up: 0.105 * b,
    down: 0.16 * b,
    front: 0.112 * b,
    back: 0.108 * b,
  });
  const hold = { clavicle_l: 0.42, spine_03: 0.12, upperarm_l: 0.46 };
  const arm = new Soup();
  arm.add(
    plate(kit, {
      chart: ball,
      a: [8, 172],
      h: [(u) => 22 - 20 * tent(u), (u) => 48 + 10 * tent(u)],
      uLines: [0.17, 0.34, 0.5, 0.66, 0.83],
      nv: 2,
      gap: 0.052,
      relief: (u, v) => 0.012 * tent(u) + 0.01 * (1 - v),
      thick: 0.009,
      crease: 26,
      zone: 'cloth2',
      cell: 'steel',
      scale: 0.4,
      edge: { all: { w: 0.012, h: 0.005, zone: 'gold' } },
      lining: 'inside',
      skin: hold,
    }),
  );
  const root = spot(ball, 88, 40, 0.062);
  arm.add(
    flame(kit, {
      p: root.p.clone().add(new Vector3(-0.004, -0.03, 0)),
      up: new Vector3(0.34, 1, 0).normalize(),
      side: new Vector3(0, 0, 1),
      n: new Vector3(1, -0.34, 0).normalize(),
      size: 0.088 * b,
      lean: 0.3,
      skin: hold,
    }),
  );
  // Wide sleeves with flames, a blue tight sleeve under them.
  arm.add(
    sleeve(kit, {
      from: 0.05,
      to: 0.86,
      bell: 0.075,
      drop: 0.12,
      start: 0.33,
      nu: 12,
      folds: 0.01,
      hem: GOLD,
      rows: [
        { to: 0.27, zone: 'paint', cell: 'beacon_hem', repeat: [2, 1], nv: 2, lining: 'lining' },
        { zone: 'cloth', cell: 'silk', nv: 6, scale: 0.6 },
      ],
    }),
  );
  arm.add(foreSleeve(kit, { from: 0.6, to: 0.97, zone: 'light', cell: 'silk', edge: GOLD }));
  out.add(both(arm));
  out.add(
    collar(kit, {
      height: 0.075,
      flare: 0.045,
      open: 70,
      zone: 'light',
      cell: 'silk',
      edge: { w: 0.011, h: 0.004, zone: 'trim' },
      back: 0.55,
    }),
  );
  // Belt of gold plates with a burning stone.
  out.add(
    belt(kit, {
      width: 0.06,
      gap: 0.054,
      zone: 'leather',
      edge: { w: 0.012, h: 0.005, zone: 'gold' },
      nu: 18,
    }),
  );
  const mid = spot(around, 0, y.waist - 0.006, 0.072);
  out.add(
    disc(kit, {
      at: mid,
      r: 0.043,
      zone: 'gold',
      cell: 'metal',
      rim: 'gold',
      sides: 10,
      skin: BELT_SKIN,
    }),
  );
  out.add(
    gem(kit, {
      at: { p: mid.p.clone().addScaledVector(mid.n, 0.005), n: mid.n },
      r: 0.021,
      long: 0.05,
      zone: 'gem',
      cell: 'ember',
      skin: BELT_SKIN,
    }),
  );
  return kit.cull(tight, out).add(out);
}
function head(kit) {
  const { cape } = mageCharts(kit);
  const cap = hood(kit, {
    cell: 'silk',
    peak: 0.03,
    tail: 0.075,
    lean: 0.038,
    edge: { w: 0.017, h: 0.006, zone: 'trim' },
  });
  const out = new Soup().add(cap);
  const skin = { Head: 1 };
  // Golden circlet over the hood, a flame on the brow, smaller ones beside it.
  out.add(
    plate(kit, {
      chart: cap.chart,
      map: (u, v) => {
        const [a, h] = cap.map(lerp(0.17, 0.83, u), 0);
        return [a, h - 0.014 - 0.021 * v - 0.012 * v * tent(u) ** 4];
      },
      nu: 12,
      nv: 1,
      gap: 0.008,
      thick: 0.008,
      zone: 'gold',
      cell: 'metal',
      skin,
      crease: 40,
    }),
  );
  for (const [u, size] of [
    [0.5, 0.05],
    [0.4, 0.034],
    [0.6, 0.034],
    [0.315, 0.026],
    [0.685, 0.026],
  ]) {
    const [a, h] = cap.map(u, 0);
    const q = spot(cap.chart, a, h - 0.03, 0.01);
    const up = q.n
      .clone()
      .multiplyScalar(0.75)
      .add(new Vector3(0, 0.45, -0.22))
      .normalize();
    const n = new Vector3(0, 0, 1).addScaledVector(up, -up.z).normalize();
    out.add(
      flame(kit, {
        p: q.p.clone().addScaledVector(up, -0.004),
        up,
        side: up.clone().cross(n).negate(),
        n,
        size,
        lean: 0.25,
        skin,
        thick: 0.004,
      }),
    );
  }
  const [a0, h0] = cap.map(0.5, 0);
  out.add(
    gem(kit, {
      at: spot(cap.chart, a0, h0 - 0.026, 0.017),
      r: 0.0125,
      long: 0.03,
      zone: 'gem',
      cell: 'ember',
      skin,
    }),
  );
  // The great flame on both sides of the hood.
  const side = plate(kit, {
    chart: cap.chart,
    map: (u, v) => {
      const [, h] = [0, lerp(-0.055, 0.03, u)];
      return [lerp(98, 36, v), h];
    },
    nu: 3,
    nv: 3,
    gap: 0.0065,
    zone: 'paint',
    cell: 'beacon_flame',
    fit: true,
    skin,
    wall: false,
  });
  void side;
  out.add(
    cowl(kit, {
      cell: 'silk',
      low: (ang) => 46 - 16 * Math.max(0, cosd(ang)) ** 2 - 5 * Math.max(0, -cosd(ang)) ** 2,
      gap: 0.05,
      edge: { ...GOLD, w: 0.016 },
      rolls: 2.6,
      depth: 0.014,
      nv: 4,
    }),
  );
  const q = spot(cape, 0, 31, 0.07);
  const hold = { spine_03: 0.9, neck_01: 0.1 };
  out.add(
    disc(kit, { at: q, r: 0.029, zone: 'gold', cell: 'metal', rim: 'gold', sides: 10, skin: hold }),
  );
  out.add(
    gem(kit, {
      at: { p: q.p.clone().addScaledVector(q.n, 0.004), n: q.n },
      r: 0.014,
      long: 0.034,
      zone: 'gem',
      cell: 'ember',
      skin: hold,
    }),
  );
  return out;
}
const legs = (kit) => trousers(kit, { triangles: 480 });
const guard = (kit, chart, h, a, half, gap, skin) =>
  plate(kit, {
    chart,
    a: [(v) => a - half + 8 * v, (v) => a + half - 8 * v],
    h: [(u) => h[0] - 0.024 * tent(u), (u) => h[1] + 0.012 * tent(u)],
    uLines: [0.25, 0.5, 0.75],
    nv: 2,
    gap,
    relief: (u) => 0.007 * tent(u),
    thick: 0.009,
    crease: 40,
    zone: 'paint',
    cell: 'beacon_flame',
    fit: true,
    edge: { all: { w: 0.01, h: 0.004, zone: 'gold' } },
    skin,
  });
/** The flame cell stands upright for charts whose h grows upwards; on limbs h grows downwards, so the plate is turned. */
const upright = (kit, chart, [top, low], a, half, gap, skin) =>
  plate(kit, {
    chart,
    map: (u, v) => [
      a + (u - 0.5) * 2 * (half - 6 * v),
      lerp(low, top, v) - 0.018 * tent(u) * (v - 0.2),
    ],
    uLines: [0.25, 0.5, 0.75],
    nv: 2,
    gap,
    relief: (u) => 0.007 * tent(u),
    thick: 0.009,
    crease: 40,
    zone: 'paint',
    cell: 'beacon_flame',
    fit: true,
    edge: { all: { w: 0.009, h: 0.004, zone: 'gold' } },
    skin,
  });
void guard;
const hands = (kit) =>
  gloves(kit, {
    cuff: [0.46, 1],
    flare: 0.016,
    edge: GOLD,
    wrap: [],
    extra: (L) =>
      upright(kit, kit.charts.forearm, [L * 0.5, L * 0.92], 90, 42, 0.028, { lowerarm_l: 1 }),
  });
const feet = (kit) =>
  boots(kit, {
    zone: 'glove',
    cuff: [0.24, 0.46],
    cuffZone: 'cloth2',
    edge: GOLD,
    extra: (S) => upright(kit, kit.charts.shin, [S * 0.22, S * 0.66], 8, 42, 0.05, { calf_l: 1 }),
  });
export default {
  family: 'beacon',
  palette,
  async build(kit) {
    return {
      head: { soup: head(kit), hair: 'hood' },
      chest: { soup: await chest(kit), cover: 0.23 },
      legs: { soup: await legs(kit) },
      hands: { soup: await hands(kit) },
      feet: { soup: await feet(kit) },
    };
  },
};
