/**
 * RUNE (level 4): the first real robe and the silk gloves of the weaver. Washed-out blue wool, bronze braid, the first pale signs in the hem and on
 * the cuffs. Only a chest and hands: the rest is worn with other families.
 */
import {
  bodice,
  belt,
  BELT_SKIN,
  collar,
  cosd,
  disc,
  gem,
  legCloth,
  lerp,
  mageCharts,
  mantle,
  panel,
  plate,
  skirt,
  sleeve,
  foreSleeve,
  Soup,
  spot,
} from './helpers.js';
import { gloves } from './parts.js';

const palette = {
  inside: '#505c69',
  cloth: '#61707f',
  cloth2: '#4b5764',
  shirt: '#a79b80',
  lining: '#2b384f',
  leather: '#5c3f2a',
  dark: '#38271c',
  strap: '#5c3f2a',
  trim: '#8d7750',
  rope: '#85714c',
  gem: '#7fb4d6',
  metal: '#a08a5c',
  paint: '#c4c4c4',
  glove: '#8f8d85',
  silver: '#aab4bd',
};
const GOLD = { w: 0.013, h: 0.004, zone: 'trim' };
async function chest(kit) {
  const { y, both, charts } = kit;
  const { skirt: around, cape } = mageCharts(kit);
  const { tight, drape } = await bodice(kit, {});
  const out = new Soup().add(drape);
  out.add(
    skirt(kit, {
      hem: (ang) => y.knee - 0.17 - 0.03 * Math.max(0, -cosd(ang)),
      a: [5, 355],
      nu: 32,
      flare: 0.15,
      count: 9,
      depth: 0.045,
      phase: Math.PI,
      side: GOLD,
      lining: 'lining',
      rows: [
        { to: 0.3, zone: 'paint', cell: 'rune_hem', repeat: [4, 1], nv: 2 },
        { zone: 'cloth', nv: 5, scale: 0.9 },
      ],
    }),
  );
  // Crossed front with braid, down to the belt.
  for (const s of [1, -1]) {
    out.add(
      plate(kit, {
        chart: charts.torso,
        map: (u, v) => [
          s * lerp(lerp(-4, 34, v ** 1.2), lerp(9, 44, v ** 1.2), u),
          lerp(y.waist, y.shoulder + 0.005, v),
        ],
        nu: 1,
        nv: 6,
        gap: s > 0 ? 0.022 : 0.0195,
        zone: 'trim',
        cell: 'trim',
        scale: 0.2,
        thick: 0.006,
        wall: ['left', 'right'],
        skin: 'near',
      }),
    );
  }
  // The hood lies on the back and the shoulders as a pointed collar.
  out.add(
    mantle(kit, {
      low: (ang) => 26 - 20 * Math.max(0, cosd(ang)) ** 5 - 22 * Math.max(0, -cosd(ang)) ** 3,
      high: 68,
      gap: 0.024,
      flare: 0.012,
      nu: 26,
      nv: 3,
      zone: 'cloth2',
      edge: GOLD,
      arm: 0.5,
    }),
  );
  out.add(
    collar(kit, {
      height: 0.04,
      flare: 0.024,
      open: 60,
      zone: 'cloth2',
      edge: { w: 0.009, h: 0.003, zone: 'trim' },
    }),
  );
  out.add(gem(kit, { at: spot(cape, 0, 4, 0.045), r: 0.017, long: 0.044, skin: { spine_03: 1 } }));
  out.add(
    disc(kit, {
      at: spot(cape, 0, 5, 0.036),
      r: 0.023,
      zone: 'metal',
      cell: 'metal',
      rim: 'metal',
      sides: 8,
      skin: { spine_03: 1 },
    }),
  );
  const arm = new Soup();
  arm.add(
    sleeve(kit, {
      from: 0.04,
      to: 0.9,
      bell: 0.06,
      drop: 0.075,
      start: 0.38,
      nu: 12,
      folds: 0.008,
      hem: GOLD,
      rows: [
        { to: 0.24, zone: 'paint', cell: 'rune_hem', repeat: [2, 1], nv: 2, lining: 'lining' },
        { zone: 'cloth', nv: 6, scale: 0.6 },
      ],
    }),
  );
  arm.add(foreSleeve(kit, { from: 0.6, to: 0.97, edge: { w: 0.012, h: 0.003, zone: 'shirt' } }));
  out.add(both(arm));
  out.add(belt(kit, { width: 0.04, gap: 0.03, edge: { w: 0.006, h: 0.002, zone: 'dark' } }));
  const at = spot(around, 0, y.waist - 0.005, 0.04);
  out.add(
    disc(kit, {
      at,
      r: 0.027,
      zone: 'metal',
      cell: 'metal',
      rim: 'metal',
      sides: 10,
      skin: BELT_SKIN,
    }),
  );
  out.add(
    gem(kit, {
      at: { p: at.p.clone().addScaledVector(at.n, 0.004), n: at.n },
      r: 0.016,
      long: 0.036,
      skin: BELT_SKIN,
    }),
  );
  // Belt end with a brass tip.
  const flow = legCloth(kit, { follow: 0.9, calf: 0 });
  out.add(
    panel(kit, {
      at: 16,
      width: 0.026,
      top: y.waist,
      hem: y.waist - 0.25,
      tip: (u) => 0.012 * (1 - Math.abs(2 * u - 1)),
      flare: 0.045,
      base: y.waist - 0.25,
      gap: 0.036,
      nu: 2,
      nv: 4,
      zone: 'leather',
      cell: 'leather',
      edge: { bottom: { w: 0.022, h: 0.003, zone: 'trim' } },
      skin: flow,
      lining: undefined,
    }),
  );
  return kit.cull(tight, out).add(out);
}
const hands = (kit) =>
  gloves(kit, {
    zone: 'glove',
    cell: 'silk',
    cuffZone: 'paint',
    cuffCell: 'web',
    repeat: [4, 1],
    cuff: [0.45, 1],
    flare: 0.012,
    point: 0.03,
    edge: { w: 0.007, h: 0.002, zone: 'silver' },
    badge: { zone: 'paint', cell: 'web', rim: 'glove', r: 0.026 },
  });
export default {
  family: 'rune',
  palette,
  async build(kit) {
    return { chest: { soup: await chest(kit) }, hands: { soup: await hands(kit) } };
  },
};
