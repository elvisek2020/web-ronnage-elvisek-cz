/**
 * ASHEN (level 16, epic): the robe that went through the fire. Charred cloth torn into strips, embers still run in its cracks, black glassy
 * thorns grow from the shoulders and from the brow; one stole of burning signs holds it together. The glow is kept to cracks and signs.
 */
import {
  bodice,
  belt,
  BELT_SKIN,
  cord,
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
  plate,
  ragged,
  skirt,
  skirtOut,
  sleeve,
  Soup,
  spike,
  spot,
  stole,
  tent,
  underside,
  Vector3,
} from './helpers.js';
import { boots, gloves, trousers } from './parts.js';

const palette = {
  inside: '#372a2d',
  cloth: '#4d4246',
  cloth2: '#3a3236',
  under: '#352d30',
  shirt: '#3a3032',
  lining: '#2c2324',
  leather: '#3d302b',
  glove: '#3a3031',
  dark: '#241d1d',
  strap: '#3f312b',
  trousers: '#2e2728',
  trim: '#5d4c46',
  iron: '#4a4346',
  ash: '#6b5f5c',
  ember: '#ff7a22',
  metal: '#6a6260',
  rope: '#5b4a42',
  paint: '#c4c4c4',
};
const CHAR = { w: 0.01, h: 0.003, zone: 'trim' };
const lines = (n) => Array.from({ length: n * 2 - 1 }, (_, i) => (i + 1) / (n * 2));
async function chest(kit) {
  const { y, both, charts } = kit;
  const { skirt: around, cape } = mageCharts(kit);
  const { tight, drape } = await bodice(kit, {
    zone: 'paint',
    cell: 'ashen_cloth',
    scale: 0.9,
    nu: 16,
  });
  const out = new Soup().add(drape);
  // Dark under-robe with a torn hem; above it the charred robe in long shreds, open in front.
  const low = ragged(16, 0.07, 5);
  const back = (a) => 0.07 * Math.max(0, -cosd(a));
  const robe = { flare: 0.14, count: 8, depth: 0.018 };
  out.add(
    skirt(kit, {
      ...robe,
      hem: (a) => 0.17 + back(a) - low(a),
      uLines: lines(16),
      rows: [{ zone: 'under', cell: 'cloth', nv: 6 }],
    }),
  );
  out.add(underside(kit, { ...robe, hem: (a) => 0.18 + back(a) }));
  const torn = ragged(18, 0.19, 9);
  out.add(
    skirt(kit, {
      hem: (a) => 0.5 - torn(a) + 0.02 * cosd(a),
      a: [13, 347],
      uLines: lines(18),
      flare: 0.15,
      count: 9,
      depth: 0.03,
      gap: 0.042,
      shadeBy: 0.2,
      side: CHAR,
      rows: [{ zone: 'paint', cell: 'ashen_cloth', repeat: [3, 1], nv: 5 }],
    }),
  );
  // Short outer shreds from the belt, ash grey.
  const shred = ragged(12, 0.16, 21);
  out.add(
    skirt(kit, {
      hem: (a) => y.hip - 0.1 - shred(a),
      a: [22, 338],
      uLines: lines(12),
      flare: 0.075,
      count: 6,
      depth: 0.012,
      gap: 0.066,
      calf: 0,
      shadeBy: 0.15,
      side: CHAR,
      rows: [{ zone: 'cloth', cell: 'wool', nv: 3 }],
    }),
  );
  // The burning stole.
  out.add(
    stole(kit, {
      chart: around,
      from: y.waist,
      to: 0.24,
      tip: 0.055,
      width: (t) => lerp(0.095, 0.125, t),
      gap: 0.082,
      repeat: [1, 1],
      cell: 'ashen_strip',
      nu: 9,
      skin: legCloth(kit, { blend: 0.14, spread: 0.2 }),
      flare: skirtOut(kit, { flare: 0.14, base: 0.1 }),
      edge: { right: { w: 0.018, h: 0.004, zone: 'trim' } },
      lining: 'lining',
    }),
  );
  out.add(
    stole(kit, {
      chart: charts.torso,
      from: y.shoulder,
      to: y.waist,
      width: 0.095,
      gap: 0.022,
      repeat: [1, 1],
      cell: 'ashen_strip',
      nu: 6,
      skin: 'near',
    }),
  );
  // Burnt cape over the back in three tongues.
  const tongue = ragged(5, 0.2, 31);
  const s = kit.at('upperarm_l');
  const b = kit.big;
  // Shoulders: two torn layers of cloth under a slab of black glass with thorns.
  const over = mantleSkin(kit, { arm: 0.7 });
  const rag = ragged(20, 22, 13);
  out.add(
    plate(kit, {
      chart: cape,
      closed: true,
      a: [0, 360],
      h: [
        (u) =>
          14 -
          10 * Math.max(0, -cosd(u * 360)) -
          rag(u * 360) +
          10 * Math.max(0, cosd(u * 360)) ** 2,
        66,
      ],
      uLines: lines(20),
      nv: 3,
      gap: 0.024,
      thick: 0.004,
      crease: 55,
      zone: 'paint',
      cell: 'ashen_cloth',
      repeat: [4, 1],
      skin: over,
      wall: false,
      relief: (u, v) => 0.012 * (1 - v),
      shade: (u, v) => lerp(1.15, 0.85, v),
    }),
  );
  const ball = kit.dome([s.x + 0.006 * b, s.y - 0.03, s.z + 0.004], {
    x: 0.1 * b,
    up: 0.1 * b,
    down: 0.16 * b,
    front: 0.115 * b,
    back: 0.11 * b,
  });
  const arm = new Soup();
  const hold = (w) => ({ clavicle_l: (1 - w) * 0.8, spine_03: (1 - w) * 0.2, upperarm_l: w });
  for (const { e, a, gap, w } of [
    { e: [-16, 32], a: [6, 186], gap: 0.032, w: 0.62 },
    { e: [16, 84], a: [-22, 208], gap: 0.044, w: 0.45 },
  ]) {
    const jag = (u) => 13 * Math.abs(((u * 4 + 0.5) % 1) * 2 - 1);
    arm.add(
      plate(kit, {
        chart: ball,
        a,
        h: [(u) => e[0] - jag(u), e[1]],
        uLines: lines(4),
        nv: 2,
        gap,
        relief: (u, v) => 0.012 * tent(u) + 0.02 * (1 - v) ** 1.6,
        thick: 0.011,
        crease: 14,
        zone: 'iron',
        cell: 'stone',
        scale: 0.32,
        lining: 'lining',
        wall: ['bottom', 'left', 'right'],
        skin: hold(w),
        shade: (u, v) => lerp(1.25, 0.8, v),
      }),
    );
  }
  // Thorns: a big one, four around it, bent outwards and up.
  for (const [a, e, long, r, dx, dy, dz] of [
    [88, 52, 0.15, 0.026, 0.55, 1, -0.12],
    [40, 40, 0.095, 0.02, 0.6, 0.8, 0.5],
    [138, 40, 0.105, 0.02, 0.6, 0.8, -0.6],
    [70, 16, 0.085, 0.018, 1, 0.45, 0.3],
    [116, 14, 0.085, 0.018, 1, 0.45, -0.3],
  ]) {
    const q = spot(ball, a, e, 0.05);
    arm.add(
      spike(kit, {
        p: q.p.addScaledVector(q.n, -0.012),
        d: new Vector3(dx, dy, dz),
        long: long * b,
        r: r * b,
        bend: new Vector3(-0.022, 0.024, 0),
        skin: hold(0.45),
        levels: 3,
      }),
    );
  }
  // Torn sleeves with embers, the arm wrapped in dark strips.
  const cuff = ragged(7, 0.12, 17);
  const L = mageCharts(kit).arm.length;
  arm.add(
    sleeve(kit, {
      from: 0.05,
      to: 0.84,
      bottom: (ang) => L * 0.84 + 0.07 * Math.max(0, -cosd(ang + 20)) ** 1.4 + cuff(ang) - 0.05,
      uLines: lines(7),
      bell: 0.07,
      start: 0.34,
      rows: [{ zone: 'paint', cell: 'ashen_cloth', scale: 0.55, nv: 7 }],
      wall: false,
    }),
  );
  arm.add(foreSleeve(kit, { from: 0.6, to: 0.97, zone: 'under' }));
  out.add(both(arm));
  // Belt with an ember set in iron, two chains.
  out.add(
    belt(kit, {
      width: 0.056,
      gap: 0.066,
      zone: 'leather',
      edge: { w: 0.009, h: 0.004, zone: 'iron' },
      nu: 18,
    }),
  );
  const mid = spot(around, 0, y.waist - 0.008, 0.086);
  for (let k = 0; k < 6; k += 1) {
    const t = (k / 6) * 2 * Math.PI + Math.PI / 6;
    out.add(
      spike(kit, {
        p: mid.p.clone().add(new Vector3(Math.cos(t) * 0.022, Math.sin(t) * 0.022, 0)),
        d: new Vector3(Math.cos(t), Math.sin(t), 0.15),
        long: 0.036,
        r: 0.012,
        sides: 4,
        levels: 1,
        skin: BELT_SKIN,
      }),
    );
  }
  out.add(
    disc(kit, {
      at: mid,
      r: 0.032,
      zone: 'iron',
      cell: 'stone',
      rim: 'iron',
      sides: 6,
      skin: BELT_SKIN,
    }),
  );
  out.add(
    gem(kit, {
      at: { p: mid.p.clone().addScaledVector(mid.n, 0.004), n: mid.n },
      r: 0.018,
      long: 0.042,
      zone: 'ember',
      cell: 'ember',
      skin: BELT_SKIN,
    }),
  );
  void tongue;
  return kit.cull(tight, out).add(out);
}
function head(kit) {
  const { cape } = mageCharts(kit);
  const cap = hood(kit, {
    zone: 'paint',
    cell: 'ashen_cloth',
    scale: 0.62,
    peak: 0.036,
    tail: 0.085,
    lean: 0.044,
    edge: { w: 0.012, h: 0.004, zone: 'trim' },
    waves: 0.006,
  });
  const out = new Soup().add(cap);
  const skin = { Head: 1 };
  // Crown of thorns: shards of black glass along the brow, highest in the middle.
  for (const [u, long, r] of [
    [0.5, 0.1, 0.015],
    [0.42, 0.072, 0.013],
    [0.58, 0.072, 0.013],
    [0.345, 0.055, 0.012],
    [0.655, 0.055, 0.012],
    [0.275, 0.04, 0.01],
    [0.725, 0.04, 0.01],
  ]) {
    const [a, h] = cap.map(u, 0);
    const q = spot(cap.chart, a, h - 0.022, 0);
    const d = new Vector3(q.n.x * 0.8, Math.max(q.n.y, 0.35) + 0.25, -0.28);
    out.add(
      spike(kit, {
        p: q.p,
        d,
        long,
        r,
        bend: new Vector3(0, 0.004, -0.012),
        sides: 4,
        levels: 2,
        skin,
      }),
    );
  }
  out.add(
    plate(kit, {
      chart: cap.chart,
      map: (u, v) => {
        const [a, h] = cap.map(lerp(0.2, 0.8, u), 0);
        return [a, h - 0.014 - 0.018 * v];
      },
      nu: 10,
      nv: 1,
      gap: 0.007,
      thick: 0.008,
      zone: 'iron',
      cell: 'stone',
      scale: 0.3,
      skin,
      crease: 20,
    }),
  );
  const [a0, h0] = cap.map(0.5, 0);
  out.add(
    gem(kit, {
      at: spot(cap.chart, a0, h0 - 0.02, 0.012),
      r: 0.011,
      long: 0.03,
      zone: 'ember',
      cell: 'ember',
      skin,
    }),
  );
  // Torn wrap in two layers held by iron rings.
  const [r1, r2] = [ragged(20, 17, 3), ragged(17, 11, 8)];
  out.add(
    cowl(kit, {
      zone: 'paint',
      cell: 'ashen_cloth',
      scale: 0.8,
      low: (ang) =>
        34 - 18 * Math.max(0, cosd(ang)) ** 3 - 14 * Math.max(0, -cosd(ang)) ** 3 - r1(ang),
      uLines: lines(20),
      nv: 3,
      gap: 0.045,
      rolls: 1.5,
      wall: false,
    }),
  );
  out.add(
    cowl(kit, {
      zone: 'cloth',
      cell: 'wool',
      low: (ang) => 48 - 12 * Math.max(0, cosd(ang)) ** 2 - r2(ang),
      high: 75,
      uLines: lines(17),
      nv: 3,
      gap: 0.057,
      rolls: 1.6,
      depth: 0.014,
      wall: false,
    }),
  );
  const hold = { spine_03: 0.9, neck_01: 0.1 };
  for (const a of [36, -36]) {
    const q = spot(cape, a, 43, 0.078);
    const up = new Vector3(0, 1, 0).addScaledVector(q.n, -q.n.y).normalize();
    const side = up.clone().cross(q.n);
    out.add(
      cord(kit, {
        points: Array.from({ length: 9 }, (_, i) =>
          q.p
            .clone()
            .addScaledVector(up, Math.cos((i / 9) * 2 * Math.PI) * 0.022)
            .addScaledVector(side, Math.sin((i / 9) * 2 * Math.PI) * 0.022),
        ),
        closed: true,
        r: 0.0055,
        zone: 'metal',
        cell: 'metal',
        skin: hold,
      }),
    );
  }
  return out;
}
const legs = (kit) => trousers(kit, { triangles: 480 });
const shard = (kit, chart, h, a, half, gap, skin) =>
  plate(kit, {
    chart,
    a: [(v) => a - half + half * 0.9 * v ** 2, (v) => a + half - half * 0.9 * v ** 2],
    h,
    uLines: [0.5],
    nv: 3,
    gap,
    relief: (u) => 0.012 * tent(u) + 0.004,
    thick: 0.01,
    crease: 14,
    zone: 'iron',
    cell: 'stone',
    scale: 0.3,
    skin,
    shade: (u, v) => lerp(1.15, 0.8, v),
  });
const hands = (kit) =>
  gloves(kit, {
    cuff: [0.5, 1],
    flare: 0.012,
    cuffZone: 'paint',
    cuffCell: 'ashen_cloth',
    edge: CHAR,
    wrap: [0.95],
    extra: (L) => {
      const own = shard(kit, kit.charts.forearm, [L * 0.92, L * 0.3], 90, 42, 0.026, {
        lowerarm_l: 1,
      });
      const q = spot(kit.charts.forearm, 100, L * 0.42, 0.04);
      return own
        .add(
          spike(kit, {
            p: q.p,
            d: q.n
              .clone()
              .multiplyScalar(0.7)
              .add(new Vector3(0, 0.8, -0.2)),
            long: 0.06,
            r: 0.012,
            sides: 4,
            levels: 2,
            skin: { lowerarm_l: 1 },
          }),
        )
        .add(shard(kit, kit.charts.hand, [kit.len.hand * 0.95, 0], 90, 40, 0.01, { hand_l: 1 }));
    },
  });
const feet = (kit) =>
  boots(kit, {
    zone: 'dark',
    cuff: [0.26, 0.56],
    cuffZone: 'paint',
    cuffCell: 'ashen_cloth',
    edge: CHAR,
    straps: [0.7, 0.86],
    extra: (S) => shard(kit, kit.charts.shin, [S * 0.74, S * 0.06], 8, 50, 0.05, { calf_l: 1 }),
  });
export default {
  family: 'ashen',
  palette,
  async build(kit) {
    return {
      head: { soup: head(kit), hair: 'hood' },
      chest: { soup: await chest(kit), cover: 0.26 },
      legs: { soup: await legs(kit) },
      hands: { soup: await hands(kit) },
      feet: { soup: await feet(kit) },
    };
  },
};
