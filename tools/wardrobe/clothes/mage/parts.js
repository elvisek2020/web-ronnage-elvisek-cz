// Gloves, boots and trouser details shared by the mage's families (each family gives them its own shape, colours and jewels).
import {
  armSkin,
  clamp,
  cord,
  disc,
  glove,
  lerp,
  mageCharts,
  plate,
  shoe,
  smooth,
  Soup,
  spot,
  trousers,
} from './helpers.js';
import { furBand, strap } from '../../lib/plate.js';
import { cutFingers } from '../warden/helpers.js';

/** Glove with a cuff. `cuff`: [from, to] share of the forearm. */
export async function gloves(
  kit,
  {
    zone = 'glove',
    cuff = [0.62, 1],
    flare = 0.014,
    edge,
    cell = 'leather',
    cuffZone = zone,
    cuffCell = cell,
    badge,
    wrap,
    fur,
    extra,
    repeat,
    triangles = 230,
    lining = 'dark',
    point = 0,
    fingers = false,
  },
) {
  const { both, len, charts } = kit;
  const L = len.forearm;
  const own = new Soup();
  own.add(
    plate(kit, {
      chart: charts.forearm,
      closed: true,
      a: [0, 360],
      h: [(u) => L * cuff[0] - point * Math.max(0, Math.sin(u * 2 * Math.PI)) ** 2, L * cuff[1]],
      nu: repeat ? repeat[0] * 3 : 9,
      nv: 2,
      gap: 0.013,
      flare: (u, v) => flare * (1 - v),
      zone: cuffZone,
      cell: cuffCell,
      scale: 0.3,
      ...(repeat ? { repeat } : {}),
      ...(edge ? { edge: { bottom: edge } } : {}),
      skin: { near: true, stiff: 0.5 },
      wall: ['bottom'],
      lining,
    }),
  );
  if (wrap)
    for (const f of wrap)
      own.add(
        strap(kit, {
          chart: charts.forearm,
          path: [0, 90, 180, 270, 358].map((a) => [a, L * f]),
          width: 0.017,
          zone: 'strap',
          gap: 0.019 + flare * clamp((cuff[1] - f) / (cuff[1] - cuff[0])),
          nu: 9,
          bevel: 0,
          wall: false,
          skin: { lowerarm_l: 1 },
        }),
      );
  if (badge)
    own.add(
      disc(kit, {
        at: spot(charts.hand, 90, len.hand * 0.42, 0.007),
        r: 0.02,
        sides: 10,
        skin: { hand_l: 1 },
        ...badge,
      }),
    );
  if (fur)
    own.add(
      furBand(kit, {
        chart: charts.forearm,
        h: [L * (cuff[0] + 0.12), L * (cuff[0] - 0.12)],
        teeth: 9,
        gap: 0.022 + flare,
        puff: 0.02,
        skin: { lowerarm_l: 1 },
      }),
    );
  if (extra) own.add(extra(L));
  const hand = await glove(kit, zone, triangles);
  return (fingers ? cutFingers(kit, hand, { zone }) : hand).add(both(own));
}
/** Boot with a turned cuff on the shin. `cuff`: [from, to] share of the shin (0 = knee). */
export async function boots(
  kit,
  {
    zone = 'leather',
    cuff = [0.3, 0.52],
    flare = 0.014,
    cuffZone = 'glove',
    cuffCell = 'leather',
    edge,
    topEdge = edge,
    badge,
    fur,
    extra,
    repeat,
    triangles = 240,
    lining = 'dark',
    straps,
    cut,
  },
) {
  const { both, len, charts } = kit;
  const S = len.shin;
  const own = new Soup();
  if (cuff)
    own.add(
      plate(kit, {
        chart: charts.shin,
        closed: true,
        a: [0, 360],
        h: [S * cuff[0], S * cuff[1]],
        nu: repeat ? repeat[0] * 3 : 12,
        nv: 2,
        gap: 0.03,
        flare: (u, v) => flare * (1 - v),
        zone: cuffZone,
        cell: cuffCell,
        scale: 0.4,
        ...(repeat ? { repeat } : {}),
        edge: { ...(edge ? { bottom: edge } : {}), ...(topEdge ? { top: topEdge } : {}) },
        skin: { calf_l: 1 },
        wall: ['bottom', 'top'],
        lining,
      }),
    );
  if (badge)
    own.add(
      disc(kit, {
        at: spot(charts.shin, 75, S * ((cuff[0] + cuff[1]) / 2), 0.04),
        r: 0.021,
        sides: 10,
        skin: { calf_l: 1 },
        ...badge,
      }),
    );
  if (fur)
    own.add(
      furBand(kit, {
        chart: charts.shin,
        h: [S * fur[0], S * fur[1]],
        teeth: 11,
        gap: 0.03,
        puff: 0.022,
        skin: { calf_l: 1 },
      }),
    );
  if (straps)
    for (const f of straps)
      own.add(
        strap(kit, {
          chart: charts.shin,
          path: [-10, 80, 170, 260, 348].map((a) => [a, S * f]),
          width: 0.024,
          zone: 'strap',
          gap: 0.034,
          nu: 10,
          bevel: 0,
          wall: ['top', 'bottom'],
          thick: 0.014,
          skin: { calf_l: 1 },
          buckle: 0.3,
        }),
      );
  if (extra) own.add(extra(S));
  // The shaft ends under the cuff: above it only trousers, nothing that could come through.
  const end = kit.y.knee - S * ((cut ?? cuff?.[1] ?? 0) - 0.05);
  const low = (await shoe(kit, { zone, triangles })).filter(([, py]) => py < end);
  return kit.cull(low, both(own), { reach: 0.07 }).add(both(own));
}
/** Crossed laces around a limb. */
export function laces(
  kit,
  {
    chart,
    h: [from, to],
    turns = 2.5,
    r = 0.0045,
    gap = 0.03,
    zone = 'rope',
    skin,
    sides = 3,
    steps = 9,
    start = 0,
  },
) {
  const out = new Soup();
  for (const dir of [1, -1]) {
    const n = Math.round(turns * steps);
    out.add(
      cord(kit, {
        points: Array.from(
          { length: n + 1 },
          (_, i) => spot(chart, start + dir * (i / steps) * 360, lerp(from, to, i / n), gap).p,
        ),
        r,
        sides,
        zone,
        skin,
      }),
    );
  }
  return out;
}
/** Tight sleeve from the shoulder to the wrist: the shirt of sets with short or no sleeves. `set`: it comes out of the shoulder of the shirt itself, no step. */
export function shirtSleeve(
  kit,
  { zone = 'shirt', cell = 'linen', to = 0.98, puff = 0.014, gap = 0.011, cuff, set = false },
) {
  const { arm } = mageCharts(kit);
  const L = arm.length;
  return plate(kit, {
    chart: arm,
    closed: true,
    a: [0, 360],
    h: [set ? -0.045 : 0.02, L * to],
    nu: set ? 12 : 9,
    nv: set ? 11 : 7,
    gap,
    flare: (u, v) =>
      puff * Math.sin(Math.PI * clamp(v * 1.02)) * (0.8 + 0.3 * Math.cos(v * 26)) -
      (set ? 0.03 * smooth(0.13, 0, v) : 0),
    zone,
    cell,
    scale: 0.6,
    skin: armSkin(kit),
    crease: 70,
    wall: ['top'],
    ...(cuff ? { edge: { top: cuff } } : {}),
  });
}
export { trousers, smooth };
