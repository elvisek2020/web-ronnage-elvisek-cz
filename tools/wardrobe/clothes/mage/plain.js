/**
 * PLAIN (level 1): what a pupil of the runes leaves home in. Undyed linen hood, quilted vest over a loose shirt, a rope for a belt with a
 * bundle on it, wool trousers wrapped to the knee, worn boots. No metal but one buckle.
 */
import {
  bodice,
  BELT_SKIN,
  clamp,
  cord,
  cosd,
  cowl,
  hood,
  legCloth,
  lerp,
  mageCharts,
  mantle,
  plate,
  skirt,
  Soup,
  spot,
  tassel,
} from './helpers.js';
import { zoneId } from '../../lib/geo.js';
import { boots, gloves, laces, shirtSleeve, trousers } from './parts.js';

const palette = {
  inside: '#928368',
  cloth: '#a39878',
  shirt: '#9c9179',
  linen: '#a89c7c',
  seam: '#6d5b3f',
  quilt: '#a99f86',
  lining: '#4a4234',
  leather: '#5b4030',
  glove: '#7d6247',
  dark: '#3f2d21',
  strap: '#4a3526',
  trousers: '#5f4d3b',
  /** Trousers inside the boots: they show through the leather a little, so they never take the dye. */
  booted: '#5f4d3b',
  wrap: '#8a7d63',
  rope: '#8f7a55',
  trim: '#6b5238',
  metal: '#8d867a',
  paint: '#c4c4c4',
};
const SEAM = { w: 0.01, h: 0.003, zone: 'trim' };

async function chest(kit) {
  const { y, both, charts } = kit;
  const { skirt: around } = mageCharts(kit);
  const { tight } = await bodice(kit, { zone: 'shirt', cell: 'linen' });
  const out = new Soup();
  // Shirt tail, then the vest over it: open in front, laced with three toggles.
  out.add(
    skirt(kit, {
      hem: (ang) => y.hip - 0.17 - 0.02 * Math.max(0, -cosd(ang)),
      flare: 0.05,
      count: 9,
      depth: 0.018,
      gap: 0.006,
      calf: 0,
      lining: 'lining',
      rows: [{ zone: 'shirt', cell: 'linen', nv: 3 }],
    }),
  );
  const low = (u) => y.hip - 0.045 - 0.02 * Math.cos(u * 4 * Math.PI);
  const torso = around;
  out.add(
    plate(kit, {
      chart: torso,
      a: [5, 355],
      h: [low, y.waist],
      nu: 24,
      nv: 2,
      gap: 0.03,
      flare: (u, v) => 0.036 * (1 - v),
      zone: 'quilt',
      cell: 'quilt',
      repeat: [2, 1],
      edge: { bottom: SEAM, left: SEAM, right: SEAM },
      skin: legCloth(kit, { follow: 0.8, calf: 0 }),
      lining: 'lining',
      wall: ['bottom', 'left', 'right'],
    }),
  );
  const side = (ang) => Math.abs(Math.sin((ang * Math.PI) / 180)) ** 3;
  out.add(
    plate(kit, {
      chart: charts.torso,
      a: [5, 355],
      h: [y.waist, (u) => y.shoulder + 0.02 - 0.105 * side(lerp(5, 355, u))],
      nu: 24,
      nv: 4,
      gap: 0.022,
      zone: 'quilt',
      cell: 'quilt',
      repeat: [2, 1],
      edge: { left: SEAM, right: SEAM, top: SEAM },
      skin: 'near',
      wall: ['left', 'right', 'top'],
      thick: 0.01,
    }),
  );
  out.add(
    mantle(kit, {
      a: [9, 351],
      low: (ang) => 36 - 6 * Math.max(0, cosd(ang)) ** 2 - 6 * Math.max(0, -cosd(ang)) ** 2,
      high: 66,
      gap: 0.026,
      flare: 0.004,
      nu: 24,
      nv: 2,
      zone: 'quilt',
      cell: 'quilt',
      repeat: [3, 1],
      edge: { bottom: SEAM, top: SEAM, left: SEAM, right: SEAM },
      arm: 0.35,
      lining: undefined,
    }),
  );
  for (const h of [y.chest + 0.02, y.belly + 0.03, y.waist + 0.045]) {
    const P = (a, g) => spot(charts.torso, a, h, g).p;
    const skin = h > y.chest ? { spine_03: 1 } : h > y.belly ? { spine_02: 1 } : { spine_01: 1 };
    out.add(
      cord(kit, {
        points: [P(-11, 0.03), P(-4, 0.038), P(4, 0.038), P(11, 0.03)],
        r: 0.0045,
        skin,
      }),
    );
    out.add(
      cord(kit, {
        points: [P(5, 0.036), P(12, 0.036)],
        r: 0.0085,
        zone: 'leather',
        cell: 'leather',
        skin,
      }),
    );
  }
  const arm = new Soup().add(
    shirtSleeve(kit, { puff: 0.022, cuff: { w: 0.02, h: 0.003, zone: 'shirt' } }),
  );
  out.add(both(arm));
  // Rope twice around the waist, a knot, two ends; a bundle and a water gourd.
  const ring = (dy, g) =>
    Array.from(
      { length: 22 },
      (_, i) =>
        spot(around, (i / 22) * 360, y.waist + dy + 0.006 * Math.cos((i / 22) * 2 * Math.PI), g).p,
    );
  for (const [dy, g] of [
    [0.004, 0.042],
    [-0.014, 0.044],
  ])
    out.add(cord(kit, { points: ring(dy, g), closed: true, r: 0.0085, skin: BELT_SKIN }));
  const flow = legCloth(kit, { follow: 0.85, calf: 0 });
  const fall = (a, d) => spot(around, a, y.waist - d, 0.044 + 0.05 * clamp(d / 0.3)).p;
  for (const [a, d] of [
    [8, 0.2],
    [-3, 0.15],
  ]) {
    out.add(
      cord(kit, {
        points: [fall(3, 0), fall(lerp(3, a, 0.6), d * 0.4), fall(a, d)],
        r: 0.006,
        skin: flow,
      }),
    );
    out.add(tassel(kit, { p: fall(a, d), long: 0.035, r: 0.008, skin: flow }));
  }
  const bag = { pelvis: 0.75, thigh_l: 0.25 };
  out.add(
    plate(kit, {
      chart: around,
      a: [52, 86],
      h: [y.waist - 0.15, y.waist - 0.02],
      nu: 5,
      nv: 4,
      gap: 0.03,
      relief: (u, v) =>
        0.05 * Math.sin(Math.PI * u) ** 0.6 * Math.sin(Math.PI * clamp(0.08 + v * 0.75)) ** 0.7,
      zone: 'glove',
      cell: 'leather',
      scale: 0.25,
      skin: bag,
      thick: 0.02,
    }),
  );
  out.add(
    cord(kit, {
      points: [54, 62, 69, 76, 84].map(
        (a) => spot(around, a, y.waist - 0.045, 0.068 - Math.abs(a - 69) * 0.0015).p,
      ),
      r: 0.005,
      skin: bag,
    }),
  );
  return kit.cull(tight, out).add(out);
}
function head(kit) {
  const out = hood(kit, {
    zone: 'linen',
    cell: 'linen',
    peak: 0.03,
    tail: 0.06,
    edge: { w: 0.018, h: 0.003, zone: 'seam' },
    waves: 0.005,
  });
  const soup = new Soup().add(out);
  soup.add(
    cowl(kit, {
      zone: 'linen',
      cell: 'linen',
      low: (ang) => 45 - 24 * Math.max(0, cosd(ang)) ** 6,
      edge: { w: 0.012, h: 0.003, zone: 'seam' },
      depth: 0.009,
      rolls: 2,
      lining: 'lining',
    }),
  );
  return soup;
}
async function legs(kit) {
  const { charts, len, both } = kit;
  // The wraps of its own boots hide the calves, the boots of other sets do not.
  const base = (await trousers(kit, { gap: 0.014, whole: true })).stay(
    ([, cy]) => cy < kit.y.knee + 0.05,
  );
  const own = new Soup();
  // Wide knees gathered under the knee.
  own.add(
    plate(kit, {
      chart: charts.thigh,
      closed: true,
      a: [0, 360],
      h: [len.thigh * 0.3, len.thigh * 1.06],
      nu: 10,
      nv: 4,
      gap: 0.016,
      flare: (u, v) => 0.022 * Math.sin(Math.PI * v * 0.92),
      zone: 'trousers',
      cell: 'wool',
      scale: 0.7,
      skin: 'near',
      wall: false,
      crease: 70,
    }),
  );
  const out = kit.cull(base, both(own)).add(both(own));
  const top = kit.y.knee - len.shin * 0.5;
  for (let t = 0; t < out.triangles; t += 1) {
    const [a, b, c] = [1, 4, 7].map((k) => out.pos[t * 9 + k]);
    if (Math.min(a, b, c) < top) out.zone.fill(zoneId('booted'), t * 3, t * 3 + 3);
  }
  return out;
}
const hands = (kit) =>
  gloves(kit, { cuff: [0.72, 1], edge: { w: 0.01, h: 0.003, zone: 'dark' }, wrap: [0.94] });
const feet = (kit) =>
  boots(kit, {
    cuff: [0.44, 0.6],
    cuffZone: 'glove',
    edge: { w: 0.008, h: 0.002, zone: 'dark' },
    straps: [0.74],
    extra: (S) => {
      const { charts } = kit;
      const wrap = plate(kit, {
        chart: charts.shin,
        closed: true,
        a: [0, 360],
        h: [S * 0.02, S * 0.46],
        nu: 12,
        nv: 5,
        gap: 0.027,
        flare: (u, v) => 0.004 * Math.cos(v * 30 + u * 6),
        zone: 'wrap',
        cell: 'linen',
        scale: 0.5,
        skin: { calf_l: 1 },
        wall: false,
        crease: 30,
      });
      return wrap.add(
        laces(kit, {
          chart: charts.shin,
          h: [S * 0.04, S * 0.44],
          turns: 1.5,
          gap: 0.034,
          zone: 'strap',
          skin: { calf_l: 1 },
        }),
      );
    },
  });
export default {
  family: 'plain',
  palette,
  dye: ['shirt', 'linen', 'inside', 'trousers'],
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
