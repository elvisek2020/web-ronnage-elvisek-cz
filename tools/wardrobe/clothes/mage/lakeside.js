/**
 * LAKESIDE (level 10): the robe of a fishing village's wise man. Teal silk down to the ankles, a breaking wave sewn along the hem and the
 * very wide sleeves, a knotted net as a mantle, rope for a belt, real pearls from the net's knots.
 */
import {
  bodice,
  belt,
  BELT_SKIN,
  clamp,
  collar,
  crest,
  cord,
  cosd,
  cowl,
  foreSleeve,
  hood,
  hoodSkin,
  legCloth,
  lerp,
  mageCharts,
  mantleSkin,
  net,
  panel,
  pearl,
  plate,
  skirt,
  sleeve,
  Soup,
  spot,
  tassel,
  underside,
} from './helpers.js';
import { boots, gloves, laces, trousers } from './parts.js';

const palette = {
  inside: '#28615f',
  cloth: '#22696a',
  cloth2: '#1a5254',
  inner: '#8fa79c',
  shirt: '#8fa79c',
  lining: '#235453',
  leather: '#4d4335',
  glove: '#2b6361',
  dark: '#1d3c3b',
  strap: '#6b5b41',
  trousers: '#29494a',
  trim: '#aba07a',
  rope: '#a18a5c',
  pearl: '#d8d6cb',
  scale: '#97a7a8',
  metal: '#a9b2b2',
  paint: '#c4c4c4',
};
const CREAM = { w: 0.011, h: 0.003, zone: 'trim' };
async function chest(kit) {
  const { y, both, charts } = kit;
  const { skirt: around, cape } = mageCharts(kit);
  const { tight, drape } = await bodice(kit, { cell: 'silk' });
  const out = new Soup().add(drape);
  const wave = (ang) => 0.018 * Math.cos((ang / 360) * 8 * 2 * Math.PI);
  // Pale under-robe in the opening, the long teal robe over it.
  const robe = {
    hem: (ang) => 0.105 + 0.012 * wave(ang) + 0.065 * Math.max(0, -cosd(ang)),
    flare: 0.17,
    power: 1.35,
    count: 10,
    depth: 0.05,
    phase: Math.PI,
  };
  out.add(
    panel(kit, {
      at: 0,
      width: (v) => lerp(0.34, 0.18, v),
      top: y.waist,
      hem: 0.12,
      flare: 0.13,
      flat: 0.35,
      gap: 0.004,
      nu: 6,
      nv: 6,
      zone: 'inner',
      cell: 'silk',
      scale: 0.8,
      lining: undefined,
      edge: { bottom: CREAM },
      relief: (u, v) => 0.012 * (1 - v) * Math.cos(u * 6 * Math.PI),
    }),
  );
  out.add(
    skirt(kit, {
      ...robe,
      a: [7, 353],
      nu: 30,
      side: { w: 0.016, h: 0.003, zone: 'trim' },
      rows: [
        { to: 0.26, zone: 'paint', cell: 'lake_hem', repeat: [5, 1], nv: 2 },
        { zone: 'cloth', cell: 'silk', nv: 6, scale: 1 },
      ],
    }),
  );
  out.add(underside(kit, robe));
  // The breaking wave on the back, between net and rope.
  out.add(
    crest(kit, {
      cell: 'lake_crest',
      h: [y.waist + 0.055, y.chest + 0.045],
      gap: 0.026,
      shade: () => 1.08,
    }),
  );
  // Crossed lapels with the small wave.
  for (const s of [1, -1]) {
    out.add(
      plate(kit, {
        chart: charts.torso,
        map: (u, v) => [
          s * lerp(lerp(-6, 30, u ** 1.15), lerp(12, 46, u ** 1.15), v),
          lerp(y.waist, y.shoulder + 0.0, u),
        ],
        nu: 6,
        nv: 1,
        repeat: [2, 1],
        gap: s > 0 ? 0.0225 : 0.0195,
        zone: 'paint',
        cell: 'lake_strip',
        thick: 0.006,
        wall: ['bottom', 'top'],
        skin: 'near',
      }),
    );
  }
  out.add(
    collar(kit, {
      height: 0.045,
      flare: 0.026,
      open: 52,
      edge: { w: 0.01, h: 0.003, zone: 'trim' },
    }),
  );
  // Net mantle, pearls on its lowest knots.
  const over = mantleSkin(kit, { arm: 0.7 });
  const chart = cape;
  const mesh1 = net(kit, {
    chart,
    n: 16,
    rows: 3,
    h: [10, 57],
    gap: 0.026,
    r: 0.0042,
    skin: over,
    dip: (a) => 9 * Math.max(0, cosd(a)) ** 2 + 7 * Math.max(0, -cosd(a)) ** 2,
  });
  out.add(mesh1);
  const upper = Array.from({ length: 20 }, (_, i) => spot(chart, (i / 20) * 360, 57.5, 0.027).p);
  out.add(cord(kit, { points: upper, closed: true, r: 0.008, sides: 3, skin: over }));
  for (const [i, p] of mesh1.lowest.entries())
    out.add(
      pearl(kit, {
        p: p.clone().setY(p.y - 0.012),
        r: i % 2 ? 0.0085 : 0.0115,
        rough: i % 2 === 1,
        skin: over,
      }),
    );
  const arm = new Soup();
  arm.add(
    sleeve(kit, {
      from: 0.04,
      to: 0.86,
      bell: 0.075,
      drop: 0.13,
      start: 0.32,
      nu: 12,
      folds: 0.012,
      hem: CREAM,
      rows: [
        { to: 0.27, zone: 'paint', cell: 'lake_hem', repeat: [3, 1], nv: 2, lining: 'lining' },
        { zone: 'cloth', cell: 'silk', nv: 6, scale: 0.6 },
      ],
    }),
  );
  arm.add(foreSleeve(kit, { from: 0.6, to: 0.97, zone: 'inner', cell: 'silk', edge: CREAM }));
  out.add(both(arm));
  // Sash and rope with pearls.
  out.add(
    belt(kit, {
      width: 0.07,
      gap: 0.032,
      zone: 'cloth2',
      cell: 'silk',
      relief: (u, v) => 0.006 * Math.sin(v * 9),
      nv: 2,
      nu: 16,
    }),
  );
  const ring = (dy, g) =>
    Array.from({ length: 16 }, (_, i) => spot(around, (i / 16) * 360, y.waist + dy, g).p);
  for (const dy of [0.008, -0.012])
    out.add(
      cord(kit, { points: ring(dy, 0.044), closed: true, r: 0.0075, sides: 3, skin: BELT_SKIN }),
    );
  const flow = legCloth(kit, { follow: 0.95, calf: 0.2 });
  const fall = (a, d) => spot(around, a, y.waist - d, 0.05 + 0.16 * clamp(d / 0.9) ** 1.2).p;
  for (const [a, d] of [
    [13, 0.34],
    [20, 0.25],
  ]) {
    out.add(
      cord(kit, {
        points: [0, 0.33, 0.66, 1].map((t) => fall(lerp(9, a, t), d * t)),
        r: 0.0055,
        skin: flow,
      }),
    );
    out.add(pearl(kit, { p: fall(a, d + 0.008), r: 0.014, skin: flow }));
    out.add(tassel(kit, { p: fall(a, d + 0.02), long: 0.055, r: 0.01, skin: flow }));
  }
  out.add(pearl(kit, { p: spot(around, 9, y.waist - 0.002, 0.052).p, r: 0.017, skin: BELT_SKIN }));
  return kit.cull(tight, out).add(out);
}
function head(kit) {
  const { cape } = mageCharts(kit);
  const cap = hood(kit, {
    cell: 'silk',
    peak: 0.012,
    tail: 0.055,
    edge: { w: 0.01, h: 0.003, zone: 'trim' },
  });
  const out = new Soup().add(cap);
  const turn = hoodSkin(kit);
  // Net along the opening: a zigzag between two ropes.
  const P = (u, back) => {
    const [a, h] = cap.map(u, 0);
    return spot(cap.chart, a, h - back, 0.006).p;
  };
  const line = (back, r) =>
    cord(kit, { points: Array.from({ length: 17 }, (_, i) => P(i / 16, back)), r, skin: turn });
  out.add(line(0.004, 0.0062)).add(line(0.05, 0.0045));
  const zig = 10;
  for (let i = 0; i < zig; i += 1)
    out.add(
      cord(kit, {
        points: [P(i / zig, 0.006), P((i + 0.5) / zig, 0.048), P((i + 1) / zig, 0.006)],
        r: 0.0033,
        sides: 3,
        skin: turn,
      }),
    );
  for (const u of [0.5])
    out.add(pearl(kit, { p: P(u, -0.004), r: 0.0125, zone: 'pearl', skin: { Head: 1 } }));
  for (const u of [0.13, 0.87])
    for (const [k, d] of [0.012, 0.034, 0.054].entries()) {
      const p = P(u, 0);
      out.add(
        pearl(kit, { p: p.setY(p.y - d).setZ(p.z + 0.004), r: 0.0085 - k * 0.0012, skin: turn }),
      );
    }
  out.add(
    cowl(kit, {
      cell: 'silk',
      low: (ang) => 40 - 12 * Math.max(0, cosd(ang)) ** 2,
      gap: 0.036,
      edge: CREAM,
      rolls: 3,
      depth: 0.014,
      nv: 4,
    }),
  );
  const drops = [-34, -17, 0, 17, 34];
  for (const a of drops) {
    const s = spot(cape, a, 40 - 12 * cosd(a) ** 2, 0.052).p;
    out.add(
      pearl(kit, { p: s.setY(s.y - 0.012), r: a === 0 ? 0.013 : 0.0095, skin: { spine_03: 1 } }),
    );
  }
  return out;
}
const legs = (kit) => trousers(kit, { triangles: 480 });
const hands = (kit) =>
  gloves(kit, {
    cell: 'silk',
    cuff: [0.5, 1],
    flare: 0.01,
    edge: { w: 0.009, h: 0.003, zone: 'trim' },
    extra: (L) =>
      laces(kit, {
        chart: kit.charts.forearm,
        h: [L * 0.56, L * 0.96],
        turns: 1,
        gap: 0.026,
        r: 0.004,
        skin: { lowerarm_l: 1 },
      }).add(
        pearl(kit, {
          p: spot(kit.charts.forearm, 90, L * 0.96, 0.028).p,
          r: 0.01,
          skin: { lowerarm_l: 1 },
        }),
      ),
  });
const feet = (kit) =>
  boots(kit, {
    zone: 'glove',
    cuff: [0.36, 0.52],
    cuffZone: 'cloth2',
    edge: { w: 0.009, h: 0.003, zone: 'trim' },
    extra: (S) =>
      laces(kit, {
        chart: kit.charts.shin,
        h: [S * 0.5, S * 0.92],
        turns: 1.5,
        gap: 0.03,
        skin: { calf_l: 1 },
      }).add(
        pearl(kit, {
          p: spot(kit.charts.shin, 30, S * 0.44, 0.045).p,
          r: 0.013,
          skin: { calf_l: 1 },
        }),
      ),
  });
export default {
  family: 'lakeside',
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
