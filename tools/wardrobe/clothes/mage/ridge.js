/**
 * RIDGE (level 12, rare): the seer of the mountain ridge. Three layers of stone-grey cloth cut into long points, slabs of slate on stiff
 * shoulder wings, a broad stole of pale blue signs from the throat to the feet, a ragged woollen wrap with slate pendants.
 */
import {
  bodice,
  skirtOut,
  stole,
  underside,
  belt,
  BELT_SKIN,
  collar,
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
  panel,
  plate,
  ragged,
  skirt,
  sleeve,
  Soup,
  spot,
  tent,
} from './helpers.js';
import { boots, gloves, trousers } from './parts.js';

const palette = {
  inside: '#484e5d',
  cloth: '#63656f',
  cloth2: '#4b4f5c',
  under: '#3c404b',
  shirt: '#7d7c7c',
  wool: '#6e6a68',
  lining: '#343945',
  leather: '#453b36',
  glove: '#565a66',
  dark: '#2f2b2b',
  strap: '#54473f',
  trousers: '#3f424b',
  trim: '#9ba1ac',
  steel: '#7f8791',
  slate: '#4e5e78',
  stone: '#4e5e78',
  gem: '#5f9ad4',
  rope: '#7b756d',
  metal: '#a2a9b2',
  paint: '#c4c4c4',
};
const SILVER = { w: 0.011, h: 0.0035, zone: 'trim' };
/** Slate pendant in a silver cap. */
function pendant(kit, p, n, r, skin) {
  const out = gem(kit, {
    at: { p, n },
    r,
    long: r * 3.6,
    deep: 0.5,
    zone: 'slate',
    cell: 'stone',
    skin,
  });
  return out.add(
    gem(kit, {
      at: { p: p.clone().addScaledVector(n, r * 0.42), n },
      r: r * 0.42,
      long: r * 1.5,
      deep: 0.4,
      zone: 'steel',
      skin,
      sides: 4,
    }),
  );
}
async function chest(kit) {
  const { y, both, charts } = kit;
  const { skirt: around } = mageCharts(kit);
  const { tight, drape } = await bodice(kit, { cell: 'silk' });
  const out = new Soup().add(drape);
  // Dark floor-long robe under everything.
  const robe = {
    hem: (a) => 0.12 + 0.065 * Math.max(0, -cosd(a)),
    flare: 0.13,
    count: 9,
    depth: 0.02,
    phase: Math.PI,
  };
  out.add(
    skirt(kit, { ...robe, nu: 27, hem: robe.hem, rows: [{ zone: 'under', cell: 'silk', nv: 6 }] }),
  );
  out.add(underside(kit, robe));
  // Four long points of the over-robe (two in front, two behind), signs along their hems.
  const flow = legCloth(kit);
  for (const [at, wide, low, gap] of [
    [44, 0.36, 0.33, 0.052],
    [128, 0.4, 0.27, 0.054],
  ]) {
    out.add(
      both(
        panel(kit, {
          at,
          width: (v) => lerp(wide, wide * 0.5, v ** 0.8),
          top: y.waist,
          hem: low,
          base: 0.13,
          tip: (u) => 0.15 * tent(u, at < 90 ? 0.32 : 0.6),
          flare: 0.13,
          gap,
          nu: 5,
          nv: 6,
          zone: 'cloth',
          cell: 'silk',
          scale: 0.8,
          skin: flow,
          lining: undefined,
          edge: { bottom: { ...SILVER, w: 0.014 }, left: SILVER, right: SILVER },
          relief: (u, v) => 0.014 * (1 - v) * (0.5 + 0.5 * Math.cos(u * 4 * Math.PI)),
        }),
      ),
    );
  }
  // The stole: signs from throat to feet, a point at its end.
  out.add(
    stole(kit, {
      chart: around,
      from: y.waist + 0.0,
      to: 0.2,
      tip: 0.05,
      width: (t) => lerp(0.1, 0.13, t),
      gap: 0.068,
      repeat: [1, 1],
      cell: 'ridge_strip',
      nu: 9,
      skin: legCloth(kit, { blend: 0.14, spread: 0.2 }),
      flare: skirtOut(kit, { base: 0.13 }),
      edge: { right: { ...SILVER, w: 0.016 } },
      lining: 'lining',
    }),
  );
  out.add(
    stole(kit, {
      chart: charts.torso,
      from: y.shoulder - 0.0,
      to: y.waist,
      width: 0.1,
      gap: 0.021,
      repeat: [1, 1],
      cell: 'ridge_strip',
      nu: 6,
      skin: 'near',
    }),
  );
  // Shoulder wings: three stiff slabs, each with a point outwards, slate set into the upper one.
  const s = kit.at('upperarm_l');
  const b = kit.big;
  const ball = kit.dome([s.x + 0.004 * b, s.y - 0.035, s.z + 0.006], {
    x: 0.105 * b,
    up: 0.105 * b,
    down: 0.17 * b,
    front: 0.12 * b,
    back: 0.115 * b,
  });
  const wing = new Soup();
  for (const [k, { e, a, gap, out: lift, arm, zone }] of [
    { e: [-44, 0], a: [-2, 182], gap: 0.012, out: 0.03, arm: 0.85, zone: 'cloth2' },
    { e: [-14, 32], a: [-16, 196], gap: 0.022, out: 0.034, arm: 0.65, zone: 'cloth' },
    { e: [14, 82], a: [-34, 214], gap: 0.032, out: 0.038, arm: 0.45, zone: 'cloth2' },
  ].entries()) {
    const ridgeAt = (u) => (1 - Math.abs(2 * u - 1)) ** 1.4;
    wing.add(
      plate(kit, {
        chart: ball,
        a,
        h: [(u) => e[0] - 16 * ridgeAt(u) + 8 * (1 - tent(u)), () => e[1]],
        uLines: [0.16, 0.34, 0.5, 0.66, 0.84],
        nv: 2,
        gap,
        relief: (u, v) => 0.02 * ridgeAt(u) * (1 - 0.5 * v) + lift * (1 - v) ** 1.6,
        thick: 0.007,
        crease: 28,
        zone,
        cell: 'silk',
        scale: 0.4,
        edge: { bottom: { w: 0.013, h: 0.005, zone: 'trim' } },
        lining: k === 1 ? undefined : 'lining',
        wall: ['bottom', 'left', 'right'],
        skin: { clavicle_l: (1 - arm) * 0.8, spine_03: (1 - arm) * 0.2, upperarm_l: arm },
      }),
    );
    if (k === 2) {
      const skin = { clavicle_l: 0.44, spine_03: 0.11, upperarm_l: 0.45 };
      for (const [a0, a1, e0, e1] of [
        [34, 82, 24, 58],
        [98, 146, 24, 58],
      ])
        wing.add(
          plate(kit, {
            chart: ball,
            a: [(v) => lerp(a0, a0 + 10, v), (v) => lerp(a1, a1 - 10, v)],
            h: [(u) => e0 - 6 * tent(u), e1],
            uLines: [0.5],
            nv: 1,
            gap: gap + 0.03,
            relief: () => 0.004,
            thick: 0.02,
            zone: 'stone',
            cell: 'stone',
            scale: 0.3,
            skin,
            crease: 20,
            edge: { all: { w: 0.006, h: 0.003, zone: 'steel' } },
          }),
        );
    }
  }
  const c = spot(ball, 90, 6, 0.075);
  wing.add(pendant(kit, c.p, c.n, 0.02, { clavicle_l: 0.35, upperarm_l: 0.65 }));
  // Sleeves: a long open bell with signs over a tight dark one.
  wing.add(
    sleeve(kit, {
      from: 0.05,
      to: 0.86,
      bell: 0.07,
      drop: 0.12,
      start: 0.36,
      nu: 12,
      folds: 0.008,
      hem: SILVER,
      rows: [
        { to: 0.26, zone: 'paint', cell: 'ridge_hem', repeat: [2, 1], nv: 2, lining: 'lining' },
        { zone: 'cloth', cell: 'silk', nv: 6 },
      ],
    }),
  );
  wing.add(foreSleeve(kit, { from: 0.6, to: 0.97, zone: 'under', edge: SILVER }));
  out.add(both(wing));
  out.add(collar(kit, { height: 0.055, flare: 0.03, open: 44, zone: 'cloth2', edge: SILVER }));
  // Belt of silver links with a slate in the middle.
  out.add(
    belt(kit, {
      width: 0.056,
      gap: 0.052,
      zone: 'leather',
      edge: { w: 0.009, h: 0.004, zone: 'steel' },
      sag: 0.006,
      nu: 18,
    }),
  );
  const mid = spot(around, 0, y.waist - 0.01, 0.074);
  out.add(
    disc(kit, {
      at: mid,
      r: 0.036,
      zone: 'steel',
      cell: 'metal',
      rim: 'metal',
      sides: 8,
      tall: 1.1,
      skin: BELT_SKIN,
    }),
  );
  out.add(
    gem(kit, {
      at: { p: mid.p.clone().addScaledVector(mid.n, 0.004), n: mid.n },
      r: 0.02,
      long: 0.05,
      zone: 'gem',
      skin: BELT_SKIN,
    }),
  );
  for (const a of [32, 62, -32, -62]) {
    const q = spot(around, a, y.waist - 0.008, 0.064);
    out.add(
      disc(kit, {
        at: q,
        r: 0.018,
        zone: 'slate',
        cell: 'stone',
        rim: 'steel',
        sides: 6,
        skin: BELT_SKIN,
      }),
    );
  }
  return kit.cull(tight, out).add(out);
}
function head(kit) {
  const { cape } = mageCharts(kit);
  const cap = hood(kit, {
    zone: 'wool',
    cell: 'wool',
    peak: 0.03,
    tail: 0.07,
    lean: 0.036,
    edge: { w: 0.016, h: 0.006, zone: 'cloth2' },
    waves: 0.006,
  });
  const out = new Soup().add(cap);
  const rag = ragged(18, 13, 3);
  const rag2 = ragged(15, 9, 7);
  const lines = (n) => Array.from({ length: n * 2 - 1 }, (_, i) => (i + 1) / (n * 2));
  // The wrap: two torn layers, longest in front and behind.
  out.add(
    cowl(kit, {
      zone: 'wool',
      cell: 'wool',
      low: (ang) =>
        36 - 26 * Math.max(0, cosd(ang)) ** 3 - 16 * Math.max(0, -cosd(ang)) ** 3 - rag(ang),
      uLines: lines(18),
      nv: 3,
      gap: 0.04,
      rolls: 1.5,
    }),
  );
  out.add(
    cowl(kit, {
      zone: 'wool',
      cell: 'wool',
      low: (ang) => 48 - 14 * Math.max(0, cosd(ang)) ** 2 - rag2(ang),
      high: 75,
      uLines: lines(15),
      nv: 3,
      gap: 0.052,
      rolls: 1.6,
      depth: 0.014,
      shade: () => 1.15,
    }),
  );
  // Pendants on two silver discs.
  const skin = { spine_03: 0.9, neck_01: 0.1 };
  for (const [a, e, r] of [
    [0, 26, 0.024],
    [21, 32, 0.016],
    [-21, 32, 0.016],
  ]) {
    const q = spot(cape, a, e, 0.066);
    out.add(pendant(kit, q.p, q.n, r, skin));
  }
  for (const a of [33, -33])
    out.add(
      disc(kit, {
        at: spot(cape, a, 41, 0.068),
        r: 0.02,
        zone: 'steel',
        cell: 'metal',
        rim: 'metal',
        sides: 8,
        skin,
      }),
    );
  out.add(
    cord(kit, {
      points: [-33, -21, 0, 21, 33].map(
        (a) => spot(cape, a, a === 0 ? 34 : Math.abs(a) === 21 ? 38 : 41, 0.07).p,
      ),
      r: 0.0035,
      sides: 3,
      zone: 'steel',
      cell: 'metal',
      skin,
    }),
  );
  // Diadem: a silver band over the brow with one slate.
  const headSkin = { Head: 1 };
  out.add(
    plate(kit, {
      chart: cap.chart,
      map: (u, v) => {
        const [a, h] = cap.map(lerp(0.2, 0.8, u), 0);
        return [a, h - 0.016 - 0.016 * v - 0.012 * v * tent(u) ** 3];
      },
      nu: 10,
      nv: 1,
      gap: 0.008,
      thick: 0.008,
      zone: 'steel',
      cell: 'steel',
      skin: headSkin,
      crease: 40,
    }),
  );
  const [a, h] = cap.map(0.5, 0);
  const q = spot(cap.chart, a, h - 0.026, 0.014);
  out.add(gem(kit, { at: q, r: 0.015, long: 0.05, zone: 'gem', skin: headSkin }));
  return out;
}
const legs = (kit) => trousers(kit, { triangles: 480 });
const slab = (kit, chart, h, half, gap, skin, middle = 90, depth = 0.02) =>
  plate(kit, {
    chart,
    a: [(v) => middle - half + 10 * v, (v) => middle + half - 10 * v],
    h: [(u) => h[0] - depth * tent(u), h[1]],
    uLines: [0.5],
    nv: 1,
    gap,
    relief: (u) => 0.008 * tent(u),
    thick: 0.01,
    crease: 16,
    zone: 'stone',
    cell: 'stone',
    scale: 0.3,
    edge: { all: { w: 0.008, h: 0.004, zone: 'steel' } },
    skin,
  });
const hands = (kit) =>
  gloves(kit, {
    cuff: [0.46, 1],
    flare: 0.014,
    edge: SILVER,
    wrap: [0.95],
    extra: (L) => slab(kit, kit.charts.forearm, [L * 0.5, L * 0.86], 40, 0.026, { lowerarm_l: 1 }),
  });
const feet = (kit) =>
  boots(kit, {
    zone: 'dark',
    cuff: [0.28, 0.5],
    cuffZone: 'leather',
    flare: 0.004,
    edge: { w: 0.01, h: 0.004, zone: 'steel' },
    straps: [0.66, 0.82],
    extra: (S) =>
      slab(kit, kit.charts.shin, [S * 0.24, S * 0.6], 38, 0.034, { calf_l: 1 }, 8, 0.03),
  });
export default {
  family: 'ridge',
  palette,
  async build(kit) {
    return {
      head: { soup: head(kit), hair: 'hood' },
      chest: { soup: await chest(kit), cover: 0.24 },
      legs: { soup: await legs(kit) },
      hands: { soup: await hands(kit) },
      feet: { soup: await feet(kit) },
    };
  },
};
