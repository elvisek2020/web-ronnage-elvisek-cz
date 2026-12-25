/**
 * LAKESIDE (level 10): the armour of the fishermen's guard, after its painted icons. Silver scales over teal cloth, shoulders ribbed like
 * scallop shells, a wave of steel along the hem, rope and pearls, a helmet with the fin of a pike.
 */
import {
  backplate,
  calfPlate,
  neckCloth,
  paintedBreast,
  ball as pearl,
  cos,
  cuff,
  cuirassChart,
  emblem,
  fin,
  footSlabs,
  glove,
  HEAD,
  helm,
  hipChart,
  knee,
  legCloth,
  lerp,
  neckCharts,
  onChart,
  plate,
  pointOn,
  ringOf,
  seat,
  shirt,
  shoe,
  shoulderChart,
  sin,
  sleeve,
  sleeves,
  smooth,
  smoothOutline,
  Soup,
  tent,
  through,
  tube,
  tucked,
  Vector3,
  tuck,
} from './helpers.js';

const palette = {
  steel: '#7e898c',
  scales: '#727d81',
  dark: '#59686d',
  trim: '#929da0',
  teal: '#1f6f6b',
  teal2: '#175552',
  fin: '#2a8a80',
  wave: '#8c979a',
  rope: '#a5793f',
  pearl: '#e6e0d2',
  leather: '#1d5754',
  brown: '#5a3d28',
  strap: '#6b482c',
  lining: '#274643',
  mail: '#5f6c72',
  cloth: '#1f6f6b',
};
const SCALES = { zone: 'scales', cell: 'scales', scale: 0.2 };
const TRIM = { w: 0.01, h: 0.005 };
const rope = (kit, path, segs, skin, r = 0.0065, tree) =>
  tube(kit, {
    path,
    r: () => r,
    sides: 5,
    segs,
    zone: 'rope',
    cell: 'rope',
    tile: segs,
    skin,
    tree,
  });
/** Breaking wave, x to the figure's left; two of them meet in the middle. */
const WAVE = smoothOutline(
  [
    [0, -0.42, true],
    [0.5, -0.2],
    [1.0, 0.0],
    [1.5, 0.3, true],
    [1.05, 0.22],
    [0.72, 0.2],
    [0.55, 0.42],
    [0.72, 0.62],
    [0.84, 0.5, true],
    [0.92, 0.72],
    [0.66, 0.9],
    [0.3, 0.72],
    [0.12, 0.3],
    [0, 0.12, true],
  ],
  2,
);

function chest(kit) {
  const { y, both } = kit;
  const out = new Soup();
  const torso = cuirassChart(kit);
  const scaly = { ...SCALES, skin: { near: true, stiff: 0.35 }, crease: 60 };
  // A long hauberk of scales, closed at the sides.
  // Front: the painted scales with one great wave that rises over the belly; behind the same scales on a plain plate.
  const front = paintedBreast(kit, 'lakeside', {
    keel: 0.008,
    swell: 0.012,
    low: y.waist - 0.1,
    drop: 0.035,
    gap: 0.02,
    crease: 50,
    skin: { near: true, stiff: 0.35 },
    edge: { w: 0.009, h: 0.004, zone: 'brown' },
  });
  out.add(front);
  out.add(
    backplate(kit, {
      ...scaly,
      scale: undefined,
      repeat: [2, 2],
      keel: 0.004,
      low: y.waist - 0.11,
      edge: { w: 0.01, h: 0.003, zone: 'brown' },
    }),
  );
  const hang = legCloth(kit, { follow: 0.8, calf: 0, blend: 0.06, lag: 0 });
  out.add(
    plate(kit, {
      chart: seat(kit),
      closed: true,
      a: [0, 360],
      h: [(u) => y.hip - 0.075 - 0.03 * cos(u * 720), y.waist - 0.095],
      nu: 18,
      nv: 2,
      gap: 0.03,
      flare: (u, v) => 0.03 * (1 - v),
      ...SCALES,
      repeat: [5, 1],
      scale: undefined,
      thick: 0.008,
      skin: hang,
      wall: ['bottom'],
      crease: 60,
      edge: { bottom: { w: 0.012, h: 0.004, zone: 'wave' } },
    }),
  );
  // Teal tunic below in four points.
  out.add(
    plate(kit, {
      chart: seat(kit),
      closed: true,
      a: [0, 360],
      h: [(u) => y.hip - 0.23 - 0.03 * cos(u * 720), y.hip - 0.05],
      nu: 24,
      nv: 2,
      gap: 0.009,
      flare: (u, v) => 0.05 * (1 - v) + 0.008 * (1 - v) * cos(u * 360 * 10),
      zone: 'teal',
      cell: 'cloth',
      repeat: [2, 1],
      skin: legCloth(kit, { follow: 0.92, calf: 0.1, blend: 0.12, lag: 0 }),
      wall: false,
      lining: 'lining',
      crease: 70,
      edge: { bottom: { w: 0.014, h: 0.001, zone: 'wave' } },
    }),
  );
  out.add(neckCloth(kit, { zone: 'teal2', cell: 'cloth', repeat: [1, 1] }));
  // Scarf of teal cloth, drawn through a ring in front.
  const { yoke } = neckCharts(kit);
  out.add(
    plate(kit, {
      chart: yoke,
      closed: true,
      a: [0, 360],
      h: [(u) => y.neck - 0.052 - 0.07 * Math.max(0, cos(u * 360)) ** 3, y.neck + 0.0],
      nu: 18,
      nv: 4,
      gap: 0.01,
      shade: (u, v) => 0.92 + 0.22 * Math.sin(v * 11 + 2.5 * cos(u * 360)),
      relief: (u, v) => 0.011 * Math.sin(v * 11 + 2.5 * cos(u * 360)) + 0.004 * cos(u * 360 * 5),
      thick: 0.008,
      zone: 'teal',
      cell: 'cloth',
      repeat: [2, 1],
      skin: { spine_03: 0.9, neck_01: 0.1 },
      wall: ['bottom'],
      crease: 70,
    }),
  );
  out.add(
    plate(kit, {
      chart: kit.charts.neck,
      closed: true,
      a: [0, 360],
      h: [y.neck - 0.035, (u) => y.neck + 0.03 + 0.012 * cos(u * 360 + 180)],
      nu: 12,
      nv: 2,
      gap: 0.013,
      flare: (u, v) => 0.03 * (1 - v) ** 2,
      relief: (u, v) => 0.006 * Math.sin(v * 9 + u * 6),
      zone: 'teal2',
      cell: 'cloth',
      skin: { neck_01: 0.6, spine_03: 0.4 },
      wall: ['top'],
      crease: 70,
    }),
  );

  // Shell shoulders: ribs from the hinge to a scalloped rim, a smaller shell below.
  const side = new Soup();
  const dome = shoulderChart(kit, { size: 1.08 });
  const ribs = 7;
  const lobe = (u) => Math.abs(Math.sin(u * ribs * Math.PI));
  const lines = Array.from({ length: ribs * 2 - 1 }, (_, i) => (i + 1) / (ribs * 2));
  const shell = (e, a, gap, lift, arm, zone) =>
    plate(kit, {
      chart: dome,
      a,
      h: [(u) => e[0] - 9 * lobe(u) - 8 * tent(u), e[1]],
      uLines: lines,
      nv: 2,
      gap,
      relief: (u, v) => (0.004 + 0.013 * lobe(u)) * (1 - 0.8 * v) + lift * (1 - v) ** 1.6,
      thick: 0.008,
      crease: 50,
      zone,
      ...(zone === 'scales' ? { cell: 'scales', repeat: [3, 1] } : { cell: 'steel', scale: 0.3 }),
      shade: (u, v) => lerp(0.72, 1.14, lobe(u)) * lerp(1.1, 0.9, v),
      edge: { bottom: { w: 0.009, h: 0.003, zone: 'wave' } },
      skin: { clavicle_l: (1 - arm) * 0.8, spine_03: (1 - arm) * 0.2, upperarm_l: arm },
      lining: 'lining',
      wall: ['bottom', 'left', 'right'],
    });
  side.add(shell([4, 88], [-40, 220], 0.028, 0.03, 0.5, 'scales'));
  side.add(shell([-36, 20], [-16, 196], 0.012, 0.026, 0.82, 'fin'));
  side.add(
    emblem(kit, {
      chart: torso,
      at: [38, y.chest + 0.088],
      outline: ringOf(10),
      size: 0.022,
      gap: 0.004,
      high: 0.01,
      rim: 0.5,
      max: 0.05,
      zone: 'wave',
      on: front,
    }),
  );
  // Wide teal sleeve with a rope around it.
  side.add(
    sleeve(kit, {
      zone: 'teal',
      cell: 'cloth',
      to: 1.0,
      nu: 12,
      flare: (u, v) => 0.02 * v + 0.006 * v * cos(u * 360 * 6),
      repeat: [1, 1],
      thick: 0.004,
      wall: ['top'],
      crease: 70,
    }),
  );
  const arm = kit.charts.upperarm;
  side.add(
    rope(
      kit,
      onChart(
        arm,
        Array.from({ length: 9 }, (_, i) => [i * 45, kit.len.upperarm * 0.72, 0.036]),
      ),
      10,
      'near',
      0.006,
      arm.tree,
    ),
  );
  out.add(both(side));

  // Belt of rope, knotted, with pearls.
  const hip = hipChart(kit);
  const ring = Array.from({ length: 17 }, (_, i) => [
    i * 22.5,
    y.waist - 0.125 - 0.03 * cos(i * 22.5),
    0.04 + 0.016 * Math.max(0, cos(i * 22.5)),
  ]);
  out.add(rope(kit, onChart(hip, ring), 20, { pelvis: 0.7, spine_01: 0.3 }, 0.011));
  out.add(
    rope(
      kit,
      onChart(
        hip,
        ring.map(([a, h, g]) => [a, h - 0.02, g]),
      ),
      20,
      { pelvis: 0.75, spine_01: 0.25 },
      0.009,
    ),
  );
  const swing = (p) => {
    const d = smooth(y.waist - 0.05, y.hip - 0.15, p.y) * 0;
    const low = Math.min(Math.max((y.waist - 0.06 - p.y) / 0.2, 0), 1) * 0.6;
    return { pelvis: 1 - low, thigh_l: low * 0.6, thigh_r: low * 0.4, ...(d ? {} : {}) };
  };
  for (const [a, to] of [
    [-4, 0.17],
    [7, 0.12],
  ]) {
    const end = pointOn(hip, a * 1.6, y.waist - to - 0.13, 0.07);
    out.add(
      rope(
        kit,
        through([
          pointOn(hip, 0, y.waist - 0.155, 0.056).toArray(),
          pointOn(hip, a, y.waist - 0.19, 0.072).toArray(),
          end.toArray(),
        ]),
        4,
        swing,
        0.007,
      ),
    );
    out.add(pearl(kit, end.clone().add(new Vector3(0, -0.012, 0)), 0.014, { skin: swing(end) }));
  }
  out.add(
    emblem(kit, {
      chart: hip,
      at: [0, y.waist - 0.16],
      outline: ringOf(8),
      size: 0.022,
      gap: 0.048,
      high: 0.018,
      rim: 0.3,
      max: 0.05,
      zone: 'rope',
      cell: 'rope',
      skin: { pelvis: 0.7, spine_01: 0.3 },
    }),
  );
  return out;
}

function hands(kit) {
  const { charts, len, both } = kit;
  const L = len.forearm;
  const arm = charts.forearm;
  const out = new Soup();
  out.add(
    cuff(kit, {
      zone: 'teal',
      cell: 'cloth',
      from: 0.3,
      flare: 0.01,
      edge: { bottom: { w: 0.012, h: 0.004, zone: 'wave' } },
    }),
  );
  out.add(
    plate(kit, {
      chart: arm,
      a: [28, 152],
      h: [(u) => L * 0.3 - 0.035 * tent(u), L * 0.99],
      uLines: [0.25, 0.5, 0.75],
      nv: 2,
      gap: 0.02,
      flare: (u, v) => 0.02 * (1 - v) ** 1.5,
      thick: 0.008,
      ...SCALES,
      skin: { near: true, stiff: 0.6 },
      edge: { left: TRIM, right: TRIM, bottom: TRIM },
    }),
  );
  for (const s of [1, -1])
    out.add(
      rope(
        kit,
        onChart(arm, [
          [90 - 100 * s, L * 0.42, 0.036],
          [90, L * 0.6, 0.038],
          [90 + 100 * s, L * 0.78, 0.028],
        ]),
        5,
        { lowerarm_l: 1 },
        0.005,
      ),
    );
  out.add(pearl(kit, pointOn(arm, 90, L * 0.6, 0.042), 0.011, { skin: { lowerarm_l: 1 } }));
  out.add(
    plate(kit, {
      chart: charts.hand,
      a: [30, 150],
      h: [0, (u) => len.hand * 0.82 + 0.02 * tent(u)],
      uLines: [0.25, 0.5, 0.75],
      nv: 2,
      gap: 0.011,
      relief: (u) => 0.005 * tent(u),
      thick: 0.006,
      ...SCALES,
      skin: { hand_l: 1 },
      wall: ['top', 'left', 'right'],
    }),
  );
  return both(out);
}

async function legs(kit) {
  const { charts, len, both } = kit;
  const base = tucked(
    kit,
    await kit.simplify(kit.leftOf(await kit.vendor('Ranger_Legs')).paint({ zone: 'teal' }), 340),
  );
  const own = new Soup();
  // Diamond of scales on the knee, rope down the thigh.
  own.add(
    knee(kit, {
      ...SCALES,
      size: 1.12,
      point: 34,
      spike: 0.02,
      wings: null,
      edge: { all: TRIM },
      thick: 0.01,
    }),
  );
  own.add(
    plate(kit, {
      chart: charts.thigh,
      a: [(v) => 40 - lerp(26, 40, v), (v) => 40 + lerp(26, 40, v)],
      h: [(u) => len.thigh * 0.42 + 0.01 * tent(u), (u) => len.thigh * 0.76 + 0.03 * tent(u)],
      uLines: [0.25, 0.5, 0.75],
      nv: 2,
      gap: 0.026,
      relief: (u) => 0.006 * tent(u),
      thick: 0.008,
      ...SCALES,
      edge: { all: TRIM },
      skin: { thigh_l: 1 },
    }),
  );
  for (const f of [0.5, 0.64])
    own.add(
      rope(
        kit,
        onChart(
          charts.thigh,
          Array.from({ length: 7 }, (_, i) => [70 + i * 43, len.thigh * f, 0.034]),
        ),
        7,
        { thigh_l: 1 },
        0.0055,
      ),
    );
  return tuck(kit, base, both(own), 0.014).add(both(own));
}

async function feet(kit) {
  const S = kit.len.shin;
  const shin = kit.charts.shin;
  const boot = await shoe(kit, { zone: 'leather', triangles: 320 });
  const own = new Soup();
  own.add(
    plate(kit, {
      chart: shin,
      a: [(v) => 8 - lerp(62, 44, v), (v) => 8 + lerp(62, 44, v)],
      h: [(u) => S * 0.2 - 0.03 * tent(u), S * 0.86],
      uLines: [0.25, 0.5, 0.75],
      nv: 2,
      gap: 0.028,
      relief: (u) => 0.01 * tent(u),
      thick: 0.009,
      ...SCALES,
      edge: { all: TRIM },
      skin: { calf_l: 1 },
    }),
  );
  own.add(calfPlate(kit, { ...SCALES, from: 0.2, to: 0.84, edge: { top: TRIM, bottom: TRIM } }));
  // Laces crossed around the calf, a turned cuff with a wave border.
  for (const s of [1, -1])
    own.add(
      rope(
        kit,
        onChart(shin, [
          [8 - 66 * s, S * 0.26, 0.034],
          [8, S * 0.44, 0.044],
          [8 + 66 * s, S * 0.62, 0.03],
        ]),
        5,
        { calf_l: 1 },
        0.0055,
      ),
    );
  own.add(
    plate(kit, {
      chart: shin,
      closed: true,
      a: [0, 360],
      h: [() => S * 0.03, (u) => S * 0.17 + 0.014 * cos(u * 360 * 4)],
      nu: 16,
      nv: 1,
      gap: 0.034,
      flare: (u, v) => 0.012 * v,
      thick: 0.007,
      zone: 'teal',
      cell: 'cloth',
      edge: { top: { w: 0.013, h: 0.003, zone: 'wave' } },
      lining: 'lining',
      skin: { calf_l: 1 },
      wall: ['bottom', 'top'],
      crease: 60,
    }),
  );
  own.add(footSlabs(kit, boot, { count: 3, ...SCALES }));
  return kit.cull(boot, kit.both(own)).add(kit.both(own));
}

function head(kit) {
  const h = helm(kit, { wide: 0.004 });
  const { skull, wall } = h;
  const out = new Soup();
  const rim = (a) =>
    a < 90 ? lerp(0.034, 0.012, smooth(20, 90, a)) : lerp(0.012, -0.03, smooth(90, 180, a));
  const ang = (u) => ((u * 360 + 180) % 360) - 180;
  const lines = [0.04, 0.1, 0.17, 0.25, 0.33, 0.42, 0.5, 0.58, 0.67, 0.75, 0.83, 0.9, 0.96];
  const fold = (a) => Math.max(0, cos(a)) ** 10;
  out.add(
    plate(kit, {
      chart: skull,
      closed: true,
      a: [0, 360],
      h: [(u) => h.elev(rim(Math.abs(ang(u))), ang(u)), 90],
      uLines: lines,
      nv: 4,
      gap: 0.014,
      relief: (u, v, a, e) => 0.012 * fold(a) * smooth(90, 55, e),
      thick: 0.008,
      crease: 60,
      zone: 'scales',
      cell: 'scales',
      repeat: [3, 1],
      skin: HEAD,
      wall: ['bottom'],
    }),
  );
  // Brow band that runs out into a wave over each temple.
  out.add(
    plate(kit, {
      chart: skull,
      closed: true,
      a: [0, 360],
      h: [
        (u) => h.elev(rim(Math.abs(ang(u))), ang(u)) - 1,
        (u) => h.elev(rim(Math.abs(ang(u))), ang(u)) + 13 + 9 * smooth(30, 0, Math.abs(ang(u))),
      ],
      uLines: lines,
      nv: 1,
      gap: 0.019,
      relief: (u, v, a) => 0.014 * fold(a),
      thick: 0.008,
      crease: 30,
      zone: 'steel',
      cell: 'steel',
      skin: HEAD,
      edge: {
        bottom: { w: 0.009, h: 0.004, zone: 'wave' },
        top: { w: 0.007, h: 0.003, zone: 'wave' },
      },
      wall: ['bottom', 'top'],
    }),
  );
  const half = new Soup();
  half.add(
    emblem(kit, {
      chart: skull,
      at: [30, 27],
      outline: WAVE.map(([x, z]) => [x, z]),
      size: 0.05,
      gap: 0.022,
      high: 0.006,
      max: 0.03,
      zone: 'wave',
      skin: HEAD,
    }),
  );
  // Cheek guards curved like fins, open face.
  half.add(
    plate(kit, {
      chart: wall,
      a: [(v) => lerp(40, 58, smooth(0.15, 0.9, v)), (v) => lerp(80, 112, smooth(0, 0.6, v))],
      h: [(u) => -0.125 + 0.03 * u, (u) => rim(lerp(58, 112, u)) + 0.004],
      nu: 4,
      nv: 4,
      gap: 0.016,
      relief: (u, v) => 0.006 * tent(u, 0.35) - 0.008 * (1 - v),
      thick: 0.008,
      crease: 24,
      zone: 'steel',
      cell: 'steel',
      scale: 0.4,
      edge: {
        left: { w: 0.011, h: 0.005, zone: 'wave' },
        bottom: { w: 0.009, h: 0.004, zone: 'wave' },
      },
      lining: 'lining',
      skin: HEAD,
      wall: ['left', 'bottom'],
    }),
  );
  half.add(
    emblem(kit, {
      chart: wall,
      at: [84, -0.004],
      outline: ringOf(10),
      size: 0.02,
      gap: 0.026,
      high: 0.01,
      rim: 0.5,
      max: 0.05,
      zone: 'wave',
      skin: HEAD,
    }),
  );
  out.add(kit.both(half));
  // Neck of scales.
  out.add(
    plate(kit, {
      chart: wall,
      a: [100, 260],
      h: [(u) => -0.13 - 0.012 * tent(u), (u) => rim(180) + 0.02 + 0.03 * (1 - tent(u))],
      nu: 8,
      nv: 3,
      gap: 0.012,
      relief: (u, v) => 0.026 * (1 - v) ** 1.6,
      thick: 0.007,
      ...SCALES,
      crease: 60,
      edge: { bottom: { w: 0.01, h: 0.004, zone: 'wave' } },
      lining: 'lining',
      skin: HEAD,
      wall: ['bottom', 'left', 'right'],
    }),
  );
  // The fin: spines with webs between them, from the brow to the nape.
  const n = 8;
  const from = -62;
  const to = 104;
  const base = (deg, r) => [
    h.cz - (deg > 0 ? h.size.back : h.size.front) * r * sin(deg),
    h.cy + h.size.up * r * cos(deg),
  ];
  const outer = [];
  for (let i = 0; i <= n; i += 1) {
    const t = i / n;
    const deg = lerp(from, to, t);
    const tall = 0.045 + 0.1 * Math.sin(Math.PI * Math.min(t * 1.15 + 0.1, 1)) ** 0.8;
    const tip = base(deg + 9, 1.08);
    const d = [tip[0] - h.cz, tip[1] - h.cy];
    const l = Math.hypot(...d);
    outer.push([tip[0] + (d[0] / l) * tall - 0.02, tip[1] + (d[1] / l) * tall]);
    if (i < n) {
      const m = base(lerp(from, to, t + 0.5 / n) + 9, 1.08);
      const e = [m[0] - h.cz, m[1] - h.cy];
      const k = Math.hypot(...e);
      outer.push([m[0] + (e[0] / k) * tall * 0.72 - 0.014, m[1] + (e[1] / k) * tall * 0.72]);
    }
  }
  const inner = Array.from({ length: 8 }, (_, i) => base(lerp(to, from, i / 7), 1.06));
  out.add(
    fin(kit, {
      outline: [...outer, ...inner],
      thick: 0.005,
      max: 0.2,
      zone: 'fin',
      cell: 'cloth',
      shade: (zz, yy) => lerp(0.7, 1.25, smooth(0.11, 0.2, Math.hypot(zz - h.cz, yy - h.cy))),
    }),
  );
  for (let i = 0; i <= n; i += 1) {
    const deg = lerp(from, to, i / n);
    const a = base(deg, 1.05);
    const b = outer[i * 2];
    out.add(
      tube(kit, {
        path: (t) => new Vector3(0, lerp(a[1], b[1], t), lerp(a[0], b[0], t)),
        r: (t) => lerp(0.0085, 0.002, t),
        sides: 4,
        segs: 1,
        up: new Vector3(1, 0, 0),
        zone: 'wave',
        cell: 'trim',
        uv: () => [0.5, 0.5],
        skin: HEAD,
      }),
    );
  }
  return out;
}

export default {
  family: 'lakeside',
  palette,
  async build(kit) {
    const armour = chest(kit);
    const under = tuck(
      kit,
      (await shirt(kit, { zone: 'teal2' })).add(await sleeves(kit, { zone: 'teal' })),
      armour,
    );
    return {
      head: { soup: head(kit), hair: 'none' },
      chest: { soup: under.add(armour) },
      legs: { soup: await legs(kit) },
      hands: { soup: (await glove(kit, { zone: 'leather' })).add(hands(kit)) },
      feet: { soup: await feet(kit) },
    };
  },
};
