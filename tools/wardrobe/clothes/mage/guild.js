/**
 * GUILD (level 6): the coat of a guild scholar who still works with his hands. Blue wool cut to the knee, open in front over dark
 * trousers, leather hems with brass studs, brass buttons, a tool belt with a pouch and a map case, the cog of the guild at the throat.
 */
import {
  bodice,
  belt,
  BELT_SKIN,
  clamp,
  collar,
  cord,
  cosd,
  cowl,
  disc,
  foreSleeve,
  glove,
  hood,
  legCloth,
  lerp,
  mageCharts,
  mantle,
  pearl,
  plate,
  shoe,
  skirt,
  sleeve,
  smooth,
  Soup,
  spot,
  tassel,
  trousers,
} from './helpers.js';
import { strap } from '../../lib/plate.js';

const palette = {
  inside: '#454e60',
  cloth: '#434d5f',
  cloth2: '#303847',
  shirt: '#b9ab8c',
  lining: '#2c3342',
  leather: '#684730',
  dark: '#432c1c',
  trousers: '#4a3a2d',
  trim: '#c4943e',
  rope: '#8a5f36',
  paint: '#c4c4c4',
  metal: '#c4943e',
  glove: '#735340',
};
const LEATHER = { w: 0.016, h: 0.004, zone: 'leather' };

async function chest(kit) {
  const { y, both } = kit;
  const { skirt: around } = mageCharts(kit);
  const out = new Soup();
  const { tight, drape } = await bodice(kit, {});
  out.add(drape);
  // Coat below the belt: open in front, a band of studded leather as its hem.
  const coat = {
    hem: (ang) => y.knee + 0.0 - 0.035 * Math.max(0, -cosd(ang)),
    flare: 0.13,
    count: 10,
    depth: 0.045,
    phase: Math.PI,
    flat: 0.2,
  };
  out.add(
    skirt(kit, {
      ...coat,
      a: [11, 349],
      nu: 30,
      side: LEATHER,
      lining: 'lining',
      rows: [
        { to: 0.13, zone: 'paint', cell: 'guild_strip', repeat: [10, 1], nv: 1 },
        { zone: 'cloth', cell: 'cloth', nv: 5, scale: 0.8, shade: (ang, V) => lerp(0.9, 1.08, V) },
      ],
    }),
  );
  // Front facing with the row of buttons, from the throat to the belt; two buttons more on the skirt.
  const torso = kit.charts.torso;
  out.add(
    plate(kit, {
      chart: torso,
      a: [-10, 10],
      h: [y.waist - 0.02, y.shoulder + 0.0],
      nu: 2,
      nv: 5,
      gap: 0.0195,
      zone: 'cloth2',
      cell: 'cloth',
      edge: { left: { ...LEATHER, w: 0.012 }, right: { ...LEATHER, w: 0.012 } },
      wall: ['left', 'right'],
      skin: 'near',
      thick: 0.008,
    }),
  );
  for (let k = 0; k < 5; k += 1) {
    const h = lerp(y.waist + 0.055, y.shoulder - 0.05, k / 4);
    const { p, n } = spot(torso, 0, h, 0.022);
    out.add(
      pearl(kit, {
        p: p.addScaledVector(n, 0.001),
        r: 0.0095,
        zone: 'trim',
        skin: h > y.chest - 0.03 ? { spine_03: 1 } : { spine_02: 0.6, spine_01: 0.4 },
      }),
    );
  }
  // Shoulder cape in two layers, the leather edge under the cog.
  const low = (ang) => 4 + 14 * Math.max(0, cosd(ang)) ** 2 - 4 * Math.max(0, -cosd(ang)) ** 2;
  out.add(
    mantle(kit, {
      low,
      high: 62,
      gap: 0.02,
      nu: 28,
      nv: 4,
      folds: 10,
      depth: 0.012,
      zone: 'glove',
      cell: 'leather',
      scale: 0.5,
      edge: { w: 0.02, h: 0.004, zone: 'dark' },
      flare: 0.016,
      shade: (u, v) => lerp(1.08, 0.9, v),
    }),
  );
  out.add(
    collar(kit, {
      height: 0.034,
      flare: 0.022,
      open: 46,
      zone: 'cloth2',
      edge: { w: 0.01, h: 0.003, zone: 'leather' },
    }),
  );
  // Sleeves: wide to below the elbow, turned up in leather, the shirt under them.
  const arm = new Soup();
  arm.add(
    sleeve(kit, {
      from: 0.05,
      to: 0.8,
      bell: 0.045,
      drop: 0.05,
      start: 0.4,
      nu: 12,
      folds: 0.006,
      rows: [
        { to: 0.17, zone: 'paint', cell: 'guild_strip', repeat: [3, 1], nv: 1, lining: 'lining' },
        { zone: 'cloth', nv: 6, scale: 0.5 },
      ],
    }),
  );
  arm.add(foreSleeve(kit, { from: 0.6, to: 0.97, edge: { w: 0.012, h: 0.003, zone: 'shirt' } }));
  out.add(both(arm));
  // Tool belt: wide leather, buckle, pouch on the right hip, a map case on the left, a knotted cord.
  out.add(
    belt(kit, {
      width: 0.05,
      gap: 0.03,
      zone: 'leather',
      edge: { w: 0.007, h: 0.003, zone: 'dark' },
    }),
  );
  out.add(
    disc(kit, {
      at: spot(around, 0, y.waist - 0.005, 0.042),
      r: 0.031,
      cell: 'cog',
      rim: 'trim',
      skin: BELT_SKIN,
    }),
  );
  const bag = (at, wide, high) => {
    const soup = new Soup();
    const skin = { pelvis: 0.75, thigh_r: 0.25 };
    soup.add(
      plate(kit, {
        chart: around,
        a: [at - wide, at + wide],
        h: [y.waist - 0.03 - high, y.waist - 0.02],
        nu: 4,
        nv: 3,
        gap: 0.036,
        relief: (u, v) =>
          0.034 * Math.sin(Math.PI * u) ** 0.5 * Math.sin(Math.PI * clamp(0.12 + v * 0.8)) ** 0.6,
        zone: 'glove',
        cell: 'leather',
        scale: 0.25,
        thick: 0.02,
        skin,
      }),
    );
    soup.add(
      plate(kit, {
        chart: around,
        a: [at - wide * 1.08, at + wide * 1.08],
        h: [(u) => y.waist - 0.03 - high * (0.42 + 0.22 * Math.sin(Math.PI * u)), y.waist - 0.012],
        nu: 4,
        nv: 2,
        gap: 0.042,
        relief: (u, v) => 0.034 * Math.sin(Math.PI * u) ** 0.5 * (1 - 0.5 * smooth(0.5, 1, v)),
        zone: 'leather',
        cell: 'leather',
        scale: 0.25,
        edge: { bottom: { w: 0.008, h: 0.002, zone: 'dark' } },
        skin,
      }),
    );
    const s = spot(around, at, y.waist - 0.03 - high * 0.55, 0.078);
    soup.add(pearl(kit, { p: s.p, r: 0.008, zone: 'trim', skin }));
    return soup;
  };
  out.add(bag(-62, 17, 0.105));
  const caseTop = spot(around, 118, y.waist + 0.02, 0.05).p;
  const caseLow = spot(around, 82, y.waist - 0.2, 0.1).p;
  const at = (t) => caseTop.clone().lerp(caseLow, t);
  const tubeSkin = { pelvis: 0.8, thigh_l: 0.2 };
  out.add(
    cord(kit, {
      points: [0, 0.02, 0.5, 0.98, 1].map(at),
      r: 0.023,
      sides: 7,
      zone: 'glove',
      cell: 'leather',
      twist: 0.4,
      skin: tubeSkin,
    }),
  );
  for (const t of [0.03, 0.3, 0.97])
    out.add(
      cord(kit, {
        points: [at(t - 0.03), at(t + 0.03)],
        r: 0.0275,
        sides: 7,
        zone: 'trim',
        cell: 'metal',
        twist: 0.4,
        skin: tubeSkin,
      }),
    );
  // Cord end that hangs from the buckle.
  const flow = legCloth(kit, { follow: 0.9, calf: 0 });
  const cordAt = (a, h) => spot(around, a, h, 0.045 + 0.13 * clamp((y.waist - h) / 0.5) ** 1.2).p;
  out.add(
    cord(kit, {
      points: [
        [12, -0.01],
        [16, -0.06],
        [17, -0.13],
        [18, -0.2],
      ].map(([a, d]) => cordAt(a, y.waist + d)),
      r: 0.0055,
      skin: flow,
    }),
  );
  out.add(tassel(kit, { p: cordAt(18, y.waist - 0.2), long: 0.05, skin: flow }));
  return kit.cull(tight, out).add(out);
}

function head(kit) {
  const out = new Soup();
  const cape = mageCharts(kit).cape;
  const cap = hood(kit, { peak: 0.016, edge: null, nu: 16 });
  out.add(cap);
  // The brow band: studded leather along the opening.
  const band = plate(kit, {
    chart: cap.chart,
    map: (u, v) => {
      const [a, h] = cap.map(u, 0.0);
      return [a, h + 0.004 - (1 - v) * 0.032];
    },
    nu: 16,
    nv: 1,
    gap: 0.006,
    zone: 'paint',
    cell: 'guild_strip',
    repeat: [4, 1],
    thick: 0.01,
    crease: 60,
    skin: () => ({ Head: 1 }),
    wall: ['top', 'bottom'],
  });
  out.add(band);
  out.add(
    cowl(kit, {
      low: (ang) => 36 - 14 * Math.max(0, cosd(ang)) ** 2,
      gap: 0.03,
      edge: LEATHER,
      lining: 'lining',
      shade: (u, v) => lerp(1.05, 0.85, v),
    }),
  );
  const s = spot(cape, 0, 27.5, 0.064);
  out.add(
    disc(kit, { at: s, r: 0.03, cell: 'cog', rim: 'trim', skin: { spine_03: 0.8, neck_01: 0.2 } }),
  );
  return out;
}

async function legs(kit) {
  return trousers(kit);
}
async function hands(kit) {
  const { both, len, charts } = kit;
  const L = len.forearm;
  const own = new Soup();
  own.add(
    plate(kit, {
      chart: charts.forearm,
      closed: true,
      a: [0, 360],
      h: [L * 0.6, L * 1.0],
      nu: 9,
      nv: 2,
      gap: 0.013,
      flare: (u, v) => 0.014 * (1 - v),
      zone: 'glove',
      cell: 'leather',
      scale: 0.3,
      edge: { bottom: { w: 0.01, h: 0.003, zone: 'dark' } },
      skin: { near: true, stiff: 0.5 },
      wall: ['bottom'],
      lining: 'dark',
    }),
  );
  own.add(
    strap(kit, {
      chart: charts.forearm,
      path: [
        [0, L * 0.86],
        [90, L * 0.86],
        [180, L * 0.86],
        [270, L * 0.86],
        [358, L * 0.86],
      ],
      width: 0.018,
      zone: 'dark',
      gap: 0.02,
      nu: 9,
      bevel: 0,
      wall: false,
      skin: { lowerarm_l: 1 },
    }),
  );
  own.add(
    disc(kit, {
      at: spot(charts.hand, 90, len.hand * 0.42, 0.007),
      r: 0.02,
      cell: 'cog',
      rim: 'trim',
      sides: 10,
      skin: { hand_l: 1 },
    }),
  );
  return (await glove(kit, 'glove')).add(both(own));
}
async function feet(kit) {
  const { both, len, charts } = kit;
  const S = len.shin;
  const own = new Soup();
  own.add(
    plate(kit, {
      chart: charts.shin,
      closed: true,
      a: [0, 360],
      h: [S * 0.3, S * 0.52],
      nu: 12,
      nv: 2,
      gap: 0.03,
      flare: (u, v) => 0.014 * (1 - v),
      zone: 'glove',
      cell: 'leather',
      scale: 0.4,
      edge: {
        bottom: { w: 0.009, h: 0.003, zone: 'dark' },
        top: { w: 0.009, h: 0.003, zone: 'dark' },
      },
      skin: { calf_l: 1 },
      wall: ['bottom', 'top'],
      lining: 'dark',
    }),
  );
  own.add(
    disc(kit, {
      at: spot(charts.shin, 75, S * 0.41, 0.04),
      r: 0.021,
      cell: 'cog',
      rim: 'trim',
      sides: 10,
      skin: { calf_l: 1 },
    }),
  );
  return (await shoe(kit)).add(both(own));
}

export default {
  family: 'guild',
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
