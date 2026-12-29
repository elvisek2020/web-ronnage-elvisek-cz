/**
 * PLAIN (level 1): what a pupil of the runes leaves home in, festive enough for a ballad. A tunic wrapped over the breast in the player's colour and
 * cut in to the waist, a broad sash with gold signs, long panels before and behind that are open at the sides, a short mantle with its hood laid
 * back, and one rune that glows at the clasp. Close trousers, turned boots. The linen hood is the one of its painted icon.
 */
import {
  clamp,
  collarTo,
  cosd,
  cowl,
  disc,
  foreSleeve,
  hood,
  lerp,
  mageCharts,
  mantle,
  plate,
  shape,
  sind,
  skirt,
  sleeve,
  smooth,
  Soup,
  spot,
  tassel,
} from './helpers.js';
import { band } from '../lines.js';
import {
  booted,
  brightSleeve,
  emblem,
  fitted,
  girded,
  inSleeve,
  limbStrap,
  loose,
  neckCloth,
  remap,
  slimArm,
  softFold,
  tuck,
} from '../warden/helpers.js';
import { boots, gloves, trousers } from './parts.js';

const palette = {
  tunic: '#b1ada4',
  mantle: '#85817a',
  /** The hood on the back and its cord: zones of their own, they go when another hood is on the head. */
  laid: '#85817a',
  laidTrim: '#c09a4e',
  shirt: '#c4b99f',
  linen: '#a89c7c',
  inside: '#928368',
  seam: '#6d5b3f',
  hoodLining: '#a08a63',
  lining: '#3d3230',
  /** Inside of the hanging cloth, drawn at half of its brightness: a deep shade of the player's colour, never black. */
  facing: '#b3aea4',
  leather: '#65402b',
  leather2: '#85583a',
  glove: '#5f3f2b',
  bare: '#949494',
  dark: '#3a2417',
  strap: '#452b1d',
  trousers: '#4e4a46',
  /** Trousers inside the boots: they show through the leather a little, so they never take the dye. */
  booted: '#2c2019',
  rope: '#c09a4e',
  gold: '#c09a4e',
  trim: '#c09a4e',
  slate: '#2f2b3b',
  rune: '#2fc6d6',
  metal: '#c09a4e',
  paint: '#c4c4c4',
};
const PIPE = { w: 0.0075, h: 0.003, zone: 'gold' };
const GOLD = { w: 0.012, h: 0.0035, zone: 'gold' };
const GIRDLE = { spine_01: 0.6, pelvis: 0.25, spine_02: 0.15 };
/** The narrowest place of both bodies. */
const waistOf = (kit) => kit.y.waist + 0.068;

/** Coordinates of the cell `tunic` for a soup of the trunk, both halves alike. */
function woven(kit, soup) {
  const { o } = kit.charts.torso.frame;
  const [low, high] = [waistOf(kit) - 0.02, kit.y.neck - 0.005];
  return remap(kit, soup, 'tunic', (p) => [
    Math.min(Math.abs(Math.atan2(p.x - o.x, p.z - o.z)) / Math.PI, 0.9999),
    clamp((p.y - low) / (high - low), 0, 0.9999),
  ]);
}

/**
 * A tail of the tunic from under the sash: `angle(u, d)` degrees and `hem(u)` height, `d` = 0 (sash) to 1 (hem), `off(d)` = metres it stands off. Slices
 * between `from` and `to` (shares of the way down) take a look: woven cloth above, the gold signs at the hem.
 */
function tail(kit, { chart, angle, hem, off, folds = 4, nu, skin }, slices) {
  // It begins just inside of the sash.
  const top = waistOf(kit) - 0.044;
  const out = new Soup();
  for (const { from, to, nv, ...look } of slices) {
    // More rows where the cloth bends over the hips.
    const down = (v) => lerp(to, from, from === 0 ? 1 - (1 - v) ** 1.6 : v);
    const wave = (u) => Math.cos(u * folds * Math.PI);
    out.add(
      plate(kit, {
        chart,
        nu,
        nv,
        gap: 0,
        thick: 0.006,
        crease: 60,
        map: (u, v) => [angle(u, down(v)), lerp(top, hem(u), down(v))],
        flare: (u, v) => off(down(v)) + 0.007 * down(v) ** 0.7 * wave(u),
        shade: (u, v) => 1 + 0.15 * down(v) ** 0.6 * wave(u),
        skin,
        lining: 'facing',
        ...look,
      }),
    );
  }
  return out;
}
/** Rows of the tails before (`vLines`), close together where a sitting thigh folds them: with long ones the layers below come through the fold. */
const LAP_ROWS = [0.25, 0.5, 0.6, 0.7, 0.8, 0.9];
/** Weights of a tail that lies on one thigh, whole: a raised knee takes it along, it never stretches from leg to leg. */
const onThigh = (kit, side) => (p) => {
  const w = smooth(kit.y.hip + 0.09, kit.y.hip - 0.09, p.y);
  return { pelvis: 1 - w, [`thigh_${side}`]: w };
};
/** Weights of a tail behind (left): the hips hold it over the seat, below it goes with its leg and trails a little. */
const behindLeg = (kit) => (p) => {
  const { hip, knee } = kit.y;
  const w = 0.96 * smooth(hip + 0.03, hip - 0.2, p.y);
  const shin = 0.3 * smooth(knee + 0.1, knee - 0.2, p.y);
  // In the middle both halves are one; below the knees they part a little, so legs that stand wide never tear them open to the seat.
  const other = 0.5 * smooth(0.046, 0, p.x) * smooth(knee - 0.16, knee + 0.1, p.y);
  return {
    pelvis: 1 - w,
    thigh_l: w * (1 - shin) * (1 - other),
    calf_l: w * shin,
    thigh_r: w * (1 - shin) * other,
  };
};
/** The figure before and at the sides as close cloth sees it: from the hips down it lies on the thighs, so that nothing floats over a raised knee. */
function lapChart(kit) {
  const { skirt: chart } = mageCharts(kit);
  const { hip, knee, waist } = kit.y;
  const legs = kit.field(kit.trees.torso, kit.frames.torso, {
    h: [knee + 0.03, waist],
    reach: 0.34,
    nh: 30,
  });
  const near = (a, h) => {
    const y = Math.max(h, knee + 0.03);
    let sum = 0;
    for (const d of [-16, -8, 0, 8, 16]) sum += legs.r(a + d, y);
    return Math.max(sum / 5, legs.r(a, y));
  };
  return shape(chart, (r, a, h) =>
    lerp(r, Math.min(near(a, h), r), smooth(hip + 0.04, hip - 0.12, h)),
  );
}
/** The hips from behind as cloth sees them: from the sash one soft line to the widest place, from there straight down. */
function backFall(kit) {
  const { skirt: chart } = mageCharts(kit);
  const top = waistOf(kit) - 0.044;
  const mean = (a, h) => {
    let sum = 0;
    for (const d of [-24, -12, 0, 12, 24]) sum += chart.r(a + d, h);
    return Math.max(sum / 5, chart.r(a, h));
  };
  const seat = kit.y.hip - 0.03;
  return shape(chart, (_, a, h) => {
    const line = lerp(mean(a, top), mean(a, seat), clamp((top - h) / (top - seat)) ** 0.8);
    return h < seat ? mean(a, seat) : Math.max(line, chart.r(a, h));
  });
}

async function chest(kit) {
  const { y, both, charts } = kit;
  const waist = waistOf(kit);
  const out = new Soup();
  const cut = loose(kit, charts.torso, 0.004);
  const body = await fitted(kit, {
    zone: 'tunic',
    low: waist - 0.03,
    notch: 0.07,
    armTo: 0.19,
    triangles: 960,
  });
  const slim = kit.sturdy ? 0.17 : 0.06;
  const cape = shoulders(kit);
  // Below the mantle the tunic lies deeper, so that no shoulder comes through it.
  out.add(
    woven(
      kit,
      girded(
        kit,
        tuck(kit, softFold(kit, slimArm(kit, body, slim)), cape, 0.014, { whole: true }),
        waist + 0.048,
      ),
    ),
  );
  // The right side lies over the left one, its edge runs from the neck across the breast to the left hip.
  const edge = (t) => lerp(-24, 52, t ** 0.85);
  const [high, low] = [y.neck - 0.05, waist + 0.03];
  const wrap = plate(kit, {
    chart: cut,
    a: [(v) => edge(1 - v) - lerp(26, 90, 1 - v), (v) => edge(1 - v)],
    h: [low, high],
    nu: 8,
    nv: 8,
    gap: 0.018,
    zone: 'tunic',
    cell: 'cloth',
    skin: 'near',
    crease: 70,
    thick: 0.007,
    wall: ['right'],
    relief: (u) => -0.006 * smooth(0.35, 0, u),
  });
  out.add(woven(kit, girded(kit, tuck(kit, wrap, cape, 0.007, { whole: true }), waist + 0.048)));
  out.add(
    plate(kit, {
      chart: cut,
      map: (u, v) => {
        const h = lerp(high, low, u);
        return [edge(u) - ((v * 0.036) / (cut.r(edge(u), h) * 1.02)) * (180 / Math.PI), h];
      },
      nu: 10,
      nv: 2,
      gap: 0.02,
      zone: 'paint',
      cell: 'sash',
      repeat: [3, 1],
      skin: 'near',
      // Its edges reach down to the tunic: from the side nobody looks through between them.
      thick: 0.016,
      crease: 60,
      wall: ['bottom', 'top'],
    }),
  );
  // Under the sash: a short skirt before and at the sides, the tails over it. Behind there are only the tails, or in a run it would come through.
  const lap = lapChart(kit);
  out.add(
    skirt(kit, {
      chart: lap,
      a: [-104, 104],
      hem: (ang) => y.hip - 0.13 + 0.02 * Math.abs(cosd(ang)),
      top: waist - 0.02,
      flare: 0.006,
      count: 9,
      depth: 0.002,
      gap: 0.006,
      nu: 16,
      // The same weights as the panels that lie on it: it never comes through them.
      skin: (p) => {
        const w = smooth(y.hip + 0.09, y.hip - 0.09, p.y);
        const left = smooth(-0.045, 0.045, p.x);
        return { pelvis: 1 - w, thigh_l: w * left, thigh_r: w * (1 - left) };
      },
      lining: 'facing',
      // Nobody sees its inside under the sash and the tails.
      liningTo: 0.5,
      rows: [{ zone: 'mantle', cell: 'cloth', nv: 3 }],
    }),
  );
  const slices = (cut, nv, repeat, edge, vLines) => {
    const wall = ['left', 'right'];
    return [
      { from: 0, to: cut, nv, vLines, zone: 'tunic', cell: 'weave', repeat, edge, wall },
      {
        from: cut,
        to: 1,
        nv: 1,
        zone: 'paint',
        cell: 'sash',
        repeat: [1, 1],
        edge: { ...edge, bottom: PIPE },
        wall: ['bottom', ...wall],
      },
    ];
  };
  // Before: two tails that part below the sash, each on its own thigh; the right one lies over the left one and is longer.
  for (const { side, sign, long } of [
    { side: 'l', sign: 1, long: 0.03 },
    { side: 'r', sign: -1, long: -0.035 },
  ]) {
    const above = side === 'r' ? 0.013 : 0;
    out.add(
      tail(
        kit,
        {
          chart: lap,
          // The edge of the lower one stays well inside of the upper one where they cross, so its cord never comes out of the fold of a lap.
          angle: (u, d) =>
            sign *
            lerp(
              lerp(-16, 24, d ** 1.4) + (side === 'l' ? 14 * smooth(0.4, 0.1, d) : 0),
              lerp(62, 74, d),
              u,
            ),
          hem: (u) => y.knee + long + 0.1 * (1 - u) ** 1.6 + 0.02 * u,
          off: (d) => 0.016 + above + 0.012 * smooth(0, 0.3, d),
          nu: 6,
          skin: onThigh(kit, side),
        },
        slices(0.87, 5, [3, 2], { left: PIPE, right: PIPE }, LAP_ROWS),
      ),
    );
  }
  // Behind: two long tails side by side from the seams at the sides, open from below the seat.
  out.add(
    both(
      tail(
        kit,
        {
          chart: backFall(kit),
          // A finger's breadth over the middle: only touching, the halves leave a hairline to look through.
          angle: (u) => 181.8 - lerp(0, 90, u),
          hem: (u) => y.knee - 0.17 + 0.09 * u ** 2,
          off: (d) => 0.018 + (kit.sturdy ? 0.062 : 0.03) * smooth(0, 0.4, d) + 0.045 * d ** 1.2,
          folds: 6,
          nu: 8,
          skin: behindLeg(kit),
        },
        slices(0.9, 7, [4, 3], { right: PIPE }),
      ),
    ),
  );
  out.add(sash(kit));
  out.add(cape);
  // Sleeves: wide ones to below the elbow over tight linen.
  const arm = sleeve(kit, {
    to: 0.6,
    bell: 0.055,
    start: 0.3,
    drop: 0.05,
    gap: 0.018,
    deep: 0.14,
    mouth: 'hoodLining',
    nu: 12,
    from: 0.15,
    rows: [
      { to: 0.13, zone: 'paint', cell: 'sash', repeat: [3, 1], nv: 1 },
      { to: 1, zone: 'tunic', cell: 'cloth', nv: 5 },
    ],
  });
  // A gold cord where the wide sleeve is sewn on.
  arm.add(
    plate(kit, {
      chart: mageCharts(kit).arm,
      closed: true,
      a: [0, 360],
      h: [0.146, 0.16],
      nu: 12,
      nv: 1,
      gap: 0.0175,
      relief: () => 0.004,
      zone: 'gold',
      cell: 'trim',
      skin: 'near',
      thick: 0.012,
      crease: 60,
      wall: ['top', 'bottom'],
    }),
  );
  arm.add(
    // A bent elbow would press the linen through the wide sleeve.
    inSleeve(
      mageCharts(kit).arm,
      // It ends inside of the cuff of the glove: a bent wrist would push it out through the leather.
      foreSleeve(kit, { from: 0.44, to: 0.89, cell: 'linen', gap: 0.006 }),
      kit.sturdy ? 0.017 : 0.011,
      [0.64, 0.57],
    ),
  );
  out.add(both(slimArm(kit, arm, slim)));
  // The linen of the shirt in the opening at the neck.
  const throat = neckCloth(kit, {
    zone: 'shirt',
    cell: 'linen',
    repeat: [2, 1],
    h: [
      (u) => y.neck + 0.012 - 0.085 * Math.max(0, cosd(u * 360)) ** 14,
      (u) => y.neck + 0.032 - 0.05 * Math.max(0, cosd(u * 360)) ** 3,
    ],
    gap: 0.006,
    thick: 0.007,
    relief: (u, v) => 0.004 * Math.sin(v * Math.PI),
  });
  return throat.add(out);
}

/** The broad sash: gold signs on dark cloth, knotted at the left hip, two ends that hang. */
function sash(kit) {
  const waist = waistOf(kit);
  const { torso } = kit.charts;
  const out = new Soup();
  const round = shape(torso, (r, a, h) => {
    let far = r;
    for (const d of [12, 24])
      far = Math.max(far, ((torso.r(a - d, h) + torso.r(a + d, h)) / 2) * cosd(d));
    return far;
  });
  out.add(
    plate(kit, {
      chart: round,
      closed: true,
      a: [0, 360],
      h: [
        (u) => waist - 0.052 - 0.01 * cosd(u * 360 - 50),
        (u) => waist + 0.048 - 0.006 * cosd(u * 360 - 50),
      ],
      nu: 24,
      nv: 2,
      gap: 0.021,
      relief: (u, v) => 0.005 * Math.sin(Math.PI * v),
      zone: 'paint',
      cell: 'sash',
      repeat: [3, 1],
      thick: 0.012,
      edge: { top: PIPE, bottom: PIPE },
      skin: GIRDLE,
      crease: 60,
      wall: ['top', 'bottom'],
    }),
  );
  const at = 72;
  const { skirt: chart } = mageCharts(kit);
  out.add(
    plate(kit, {
      chart: round,
      a: [at - 13, at + 13],
      h: [waist - 0.045, waist + 0.035],
      nu: 6,
      nv: 5,
      gap: 0.026,
      relief: (u, v) =>
        0.03 * Math.sin(Math.PI * u) ** 0.6 * Math.sin(Math.PI * v) ** 0.6 -
        0.007 * Math.sin(v * 12 + u * 3),
      zone: 'slate',
      cell: 'silk',
      scale: 0.3,
      skin: GIRDLE,
      wall: false,
      crease: 60,
    }),
  );
  // The hips carry them: on a thigh they would fly in a run.
  const flow = { pelvis: 0.88, thigh_l: 0.12 };
  for (const [a, long, turn] of [
    [at - 5, 0.34, -3],
    [at + 7, 0.27, 6],
  ]) {
    const end = waist - long;
    const off = (h) => 0.034 + 0.07 * clamp((waist - h) / 0.35) ** 1.1;
    out.add(
      plate(kit, {
        chart,
        nu: 5,
        nv: 2,
        gap: 0,
        map: (u, v) => {
          const h = lerp(waist - 0.02, end, u);
          const wide = lerp(0.03, 0.06, u);
          return [
            a + turn * u + (((v - 0.5) * wide) / (chart.r(a, h) + off(h)) / Math.PI) * 180,
            h,
          ];
        },
        flare: (u, v, _, h) => off(h),
        zone: 'paint',
        cell: 'sash',
        repeat: [1, 1],
        skin: flow,
        lining: 'slate',
        thick: 0.004,
        wall: false,
        crease: 60,
      }),
    );
    for (const x of [0])
      out.add(
        tassel(kit, {
          p: spot(
            chart,
            a + turn + ((x / (chart.r(a, end) + off(end))) * 180) / Math.PI,
            end + 0.004,
            off(end),
          ).p,
          long: 0.055,
          r: 0.011,
          skin: flow,
        }),
      );
  }
  return out;
}

/** The mantle: short, closed by two cords and a rune in the middle of the breast; its hood lies flat on the back. */
function shoulders(kit) {
  const { y, charts } = kit;
  const { cape, shoulders: tight } = mageCharts(kit);
  const near = shape(
    cape,
    (r, a, e) =>
      lerp(tight.r(a, e), r, 0.4) -
      // At its ends over the shoulders it lies down on them.
      0.019 * Math.abs(sind(a)) ** 2 * smooth(68, 48, e),
  );
  const out = new Soup();
  const gap = 0.031;
  out.add(
    mantle(kit, {
      // Near the figure over the shoulders, no wings.
      chart: near,
      a: [9, 351],
      low: (ang) => (kit.sturdy ? 46 : 44) - (kit.sturdy ? 21 : 15) * Math.abs(cosd(ang)) ** 1.3,
      high: collarTo(kit, gap),
      gap,
      flare: 0.002,
      nu: 24,
      nv: 3,
      zone: 'mantle',
      cell: 'cloth',
      edge: { bottom: GOLD, left: PIPE, right: PIPE },
      // As the shoulder under it: it falls over a lowered arm instead of standing off.
      skin: 'near',
      lining: 'facing',
      shade: (u, v) => lerp(1.06, 1.4, v),
    }),
  );
  out.add(
    plate(kit, {
      chart: near,
      a: [122, 238],
      h: [
        (u) => lerp(46, 3, Math.sin(Math.PI * u) ** 1.5),
        (u) => 47 + 10 * Math.sin(Math.PI * u) ** 0.7,
      ],
      nu: 12,
      nv: 5,
      // Flat enough to stay under the cowl of a hood of another set.
      gap: gap + 0.006,
      relief: (u, v) =>
        0.008 * Math.sin(Math.PI * u) ** 0.7 * Math.sin(Math.PI * Math.min(v + 0.12, 1)) ** 0.7 +
        0.003 * Math.cos(v * 14 + 5 * Math.abs(u - 0.5)),
      zone: 'laid',
      cell: 'cloth',
      scale: 0.5,
      shade: (u, v) => 1.02 + 0.18 * Math.cos(v * 14 + 5 * Math.abs(u - 0.5)),
      edge: { bottom: { ...PIPE, zone: 'laidTrim' } },
      thick: 0.01,
      crease: 60,
      wall: ['bottom', 'left', 'right'],
      skin: { spine_03: 1 },
    }),
  );
  const at = y.neck - 0.095;
  const pin = { spine_03: 1 };
  const place = spot(charts.torso, 0, at, 0.034);
  out.add(
    disc(kit, {
      at: place,
      r: 0.034,
      sides: 14,
      zone: 'slate',
      cell: 'cloth',
      rim: 'gold',
      skin: pin,
    }),
  );
  const line = (points) =>
    emblem(kit, {
      chart: charts.torso,
      at: [0, at],
      outline: band(points, 0.0046),
      gap: 0.0435,
      high: 0.002,
      rim: 0.8,
      max: 0.05,
      zone: 'rune',
      cell: 'ember',
      scale: 99,
      skin: pin,
    });
  out.add(
    line([
      [0, 0.0185],
      [0.0115, 0.002],
      [0, -0.0145],
      [-0.0115, 0.002],
      [0, 0.0185],
    ]),
  );
  out.add(
    line([
      [0, 0.007],
      [0, -0.019],
    ]),
  );
  return out;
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
/** Close trousers; what is inside of the boots never takes the dye. */
async function legs(kit) {
  return booted(kit, await trousers(kit, { gap: 0.0085, triangles: 720, whole: true }));
}
const hands = (kit) =>
  gloves(kit, {
    cuff: [0.62, 1],
    triangles: 295,
    fingers: true,
    flare: 0.01,
    edge: { w: 0.01, h: 0.003, zone: 'gold' },
    wrap: [0.84],
    // The end of the glove inside of the cuff: a bent wrist would leave the hand in the air.
    extra: (L) =>
      plate(kit, {
        chart: kit.charts.forearm,
        closed: true,
        a: [0, 360],
        h: [L * 0.86, L * 1.09],
        nu: 8,
        nv: 2,
        gap: 0.003,
        zone: 'glove',
        cell: 'leather',
        scale: 0.3,
        skin: 'near',
        wall: false,
        crease: 70,
      }),
  });
const feet = (kit) =>
  boots(kit, {
    cuff: [0.2, 0.36],
    flare: -0.012,
    cuffZone: 'leather2',
    edge: { w: 0.009, h: 0.003, zone: 'strap' },
    cut: 0.5,
    extra: (S) => {
      const { shin } = kit.charts;
      const own = plate(kit, {
        chart: shin,
        closed: true,
        a: [0, 360],
        h: [S * 0.26, S * 0.84],
        nu: 12,
        nv: 3,
        gap: kit.sturdy ? 0.018 : 0.0235,
        // Wide enough at its end that a stretched foot stays inside of it.
        flare: (u, v) => 0.012 * smooth(0.62, 1, v),
        zone: 'leather',
        cell: 'leather',
        scale: 0.42,
        skin: { calf_l: 1 },
        edge: { top: { w: 0.014, h: 0.003, zone: 'leather2' } },
        wall: ['top'],
        crease: 60,
      });
      // One flat strap round it.
      own.add(
        limbStrap(kit, shin, S * 0.52, [0, 360], {
          gap: kit.sturdy ? 0.0235 : 0.029,
          width: 0.024,
          nu: 12,
          zone: 'strap',
          skin: { calf_l: 1 },
          buckle: 0.22,
        }),
      );
      return own;
    },
  });
export default {
  family: 'plain',
  palette,
  dye: ['tunic', 'mantle', 'laid', 'facing', 'linen', 'inside', 'trousers'],
  /** Seen from near and in a warm light: softer shade in the corners than on armour. */
  ao: { strength: 0.62, least: brightSleeve },
  async build(kit) {
    return {
      head: { soup: head(kit), hair: 'hood' },
      chest: { soup: await chest(kit), laid: ['laid', 'laidTrim'] },
      legs: { soup: await legs(kit) },
      hands: { soup: await hands(kit) },
      feet: { soup: await feet(kit) },
    };
  },
};
