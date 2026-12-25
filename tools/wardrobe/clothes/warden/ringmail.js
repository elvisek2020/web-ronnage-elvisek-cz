/**
 * RINGMAIL (level 5, one piece: `ringmail_shirt`): a shirt of rings with leather borders over the linen shirt, a broad belt. The other slots show
 * whatever is worn there (plain by default).
 */
import {
  backplate,
  belt,
  breast,
  collarChart,
  cos,
  emblem,
  hipChart,
  legCloth,
  plate,
  seat,
  SHORT_SKIRT,
  shoulderChart,
  sleeve,
  Soup,
} from './helpers.js';
import { shirtOf } from './plain.js';

const palette = {
  mail: '#737a81',
  leather: '#5e4029',
  edge: '#5e4029',
  strap: '#4f3522',
  linen: '#8f8266',
  brass: '#9a7a3e',
  trim: '#9a7a3e',
  lining: '#1f1b19',
};

export default {
  family: 'ringmail',
  palette,
  async build(kit) {
    const { y } = kit;
    const out = new Soup();
    const mail = {
      zone: 'mail',
      cell: 'mail',
      repeat: [2, 2],
      crease: 60,
      skin: { near: true, stiff: 0.15 },
    };
    const seam = { w: 0.006, h: 0.001, zone: 'mail' };
    const front = breast(kit, {
      ...mail,
      keel: 0,
      swell: 0.008,
      low: y.waist - 0.05,
      drop: 0,
      neckDrop: 0.05,
      edge: seam,
      wall: false,
    });
    const back = backplate(kit, { ...mail, keel: 0, low: y.waist - 0.05, edge: seam, wall: false });
    out.add(front).add(back);
    out.add(
      plate(kit, {
        chart: collarChart(kit),
        closed: true,
        a: [0, 360],
        h: [
          (u) => y.neck - 0.06 - 0.045 * Math.abs(cos(u * 360)) ** 1.4,
          (u) => y.neck + 0.028 - 0.045 * Math.max(0, cos(u * 360)) ** 2,
        ],
        nu: 20,
        nv: 4,
        gap: 0.022,
        flare: (u, v) => 0.015 * Math.abs(cos(u * 360)) * (1 - v),
        zone: 'mail',
        cell: 'mail',
        repeat: [5, 1],
        thick: 0.007,
        skin: { spine_03: 0.92, neck_01: 0.08 },
        crease: 60,
        wall: ['top'],
        edge: { top: { w: 0.018, h: 0.005, zone: 'edge' } },
      }),
    );
    const hang = legCloth(kit, { ...SHORT_SKIRT, follow: 0.88, calf: 0, blend: 0.05 });
    out.add(
      plate(kit, {
        chart: seat(kit),
        closed: true,
        a: [0, 360],
        h: [(u) => y.hip - 0.14 + 0.014 * cos(u * 720), y.waist - 0.03],
        nu: 20,
        nv: 3,
        gap: 0.018,
        flare: (u, v) => 0.03 * (1 - v),
        zone: 'mail',
        cell: 'mail',
        repeat: [5, 1],
        thick: 0.008,
        skin: hang,
        wall: ['bottom'],
        lining: 'lining',
        crease: 60,
        edge: { bottom: { w: 0.016, h: 0.004, zone: 'edge' } },
      }),
    );
    // A cap of rings closes the shoulder between shirt and sleeve.
    out.add(
      kit.both(
        plate(kit, {
          chart: shoulderChart(kit, { size: 0.87, up: -0.01 }),
          a: [-46, 226],
          h: [-34, 88],
          nu: 12,
          nv: 4,
          gap: 0.006,
          zone: 'mail',
          cell: 'mail',
          repeat: [3, 1],
          skin: { clavicle_l: 0.4, spine_03: 0.12, upperarm_l: 0.48 },
          wall: false,
          crease: 70,
        }),
      ),
    );
    out.add(
      kit.both(
        sleeve(kit, {
          to: 0.92,
          from: 0.06,
          nu: 12,
          gap: 0.018,
          flare: (u, v) => 0.008 * v,
          edge: { top: { w: 0.014, h: 0.004, zone: 'edge' } },
          repeat: [2, 1],
          wall: ['top'],
          lining: 'lining',
        }),
      ),
    );
    out.add(belt(kit, { wide: 0.045 }));
    const box = [
      [-0.5, -0.5],
      [0.5, -0.5],
      [0.5, 0.5],
      [-0.5, 0.5],
    ];
    out.add(
      emblem(kit, {
        chart: hipChart(kit),
        at: [0, y.waist - 0.051],
        outline: box,
        holes: [box.map(([a, b]) => [a * 0.6, b * 0.55])],
        size: 0.06,
        gap: 0.054,
        high: 0.008,
        rim: 0.8,
        max: 0.06,
        skin: { pelvis: 0.7, spine_01: 0.3 },
        zone: 'brass',
      }),
    );
    return { chest: { soup: (await shirtOf(kit, out, { cowl: false })).add(out) } };
  },
};
