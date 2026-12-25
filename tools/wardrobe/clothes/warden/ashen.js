/**
 * ASHEN (level 16, epic): plates broken out of the cooled crust of the crater, after its painted icons. Black jagged slabs with fire
 * in their seams, claws of rock on the shoulders and the brow, a closed helmet with burning eyes, a charred ragged cloth.
 */
import {
  backplate,
  belt,
  calfPlate,
  closedHelm,
  cos,
  cuff,
  cuirassChart,
  curve,
  elbow,
  emblem,
  fin,
  footSlabs,
  glove,
  gorget,
  handSlabs,
  HEAD,
  helm,
  hipChart,
  knee,
  lames,
  legCloth,
  lerp,
  lowShoe,
  neckCloth,
  paintedBreast,
  paintedCape,
  pauldron,
  plate,
  pointOn,
  riding,
  shirt,
  shoe,
  shoulderChart,
  sleeve,
  sleeves,
  smooth,
  Soup,
  tasset,
  tent,
  tube,
  Vector3,
  tuck,
} from './helpers.js';

const palette = {
  steel: '#4a474d',
  rock: '#434046',
  dark: '#2f2d32',
  trim: '#8b868c',
  edge: '#8b868c',
  cloth: '#29262a',
  rag: '#312c2f',
  leather: '#2f2828',
  strap: '#43322b',
  lining: '#1d1a1d',
  ember: '#f2600e',
  fire: '#e8541a',
  horn: '#565158',
  mail: '#454248',
};
/** Broken border: teeth of uneven length (0..1) over u. */
const jag = (points) => curve(points);
const J1 = jag([
  [0, 0.2],
  [0.09, 0.75],
  [0.17, 0.25],
  [0.3, 0.9],
  [0.38, 0.35],
  [0.5, 1],
  [0.6, 0.3],
  [0.72, 0.8],
  [0.82, 0.15],
  [0.92, 0.6],
  [1, 0.1],
]);
const U1 = [0.09, 0.17, 0.3, 0.38, 0.5, 0.6, 0.72, 0.82, 0.92];
/** Crust with fire in its seams (own colours); its inner side glows as well. */
const CRACK = { zone: 'paint', cell: 'cracks', scale: 0.4, bevel: 0 };
const ROCK = { zone: 'rock', cell: 'stone', scale: 0.4 };
const EDGE = { w: 0.007, h: 0.005, zone: 'edge' };

/** A claw of rock from a point outwards and up. */
const claw = (kit, from, to, r, skin, lift = 0.4) => {
  const mid = from.clone().lerp(to, 0.5);
  mid.y -= from.distanceTo(to) * lift * 0.5;
  const path = (t) =>
    from
      .clone()
      .multiplyScalar((1 - t) ** 2)
      .addScaledVector(mid, 2 * t * (1 - t))
      .addScaledVector(to, t * t);
  return tube(kit, {
    path,
    r: (t) => r * (1 - t) ** 0.85 + 0.0005,
    sides: 5,
    segs: 3,
    zone: 'horn',
    cell: 'horn',
    skin,
    crease: 20,
    shade: (u, v) => lerp(0.7, 1.35, v),
  });
};

function chest(kit) {
  const { y, both } = kit;
  const out = new Soup();
  const torso = cuirassChart(kit);
  // The breast is the painted crust with its great burning seam; one broken slab guards the belly.
  const front = paintedBreast(kit, 'ashen', { edge: EDGE, crease: 24, keel: 0.028, drop: 0.035 });
  const ride = riding(kit, front);
  out.add(front);
  out.add(
    plate(kit, {
      chart: torso,
      a: [-84, 84],
      h: [
        (u) => y.waist - 0.085 - 0.04 * tent(u) - 0.02 * J1(u),
        (u) => y.waist - 0.02 - 0.03 * tent(u) + 0.014 * J1(1 - u),
      ],
      uLines: U1,
      nv: 1,
      gap: 0.03,
      relief: (u, v) => 0.026 * tent(u) ** 1.5 + 0.012 * (1 - v),
      thick: 0.01,
      crease: 16,
      ...ROCK,
      bevel: 0.005,
      skin: ride,
      wall: ['bottom', 'top', 'left', 'right'],
      shade: (u, v) => lerp(1.15, 0.85, v),
    }),
  );
  out.add(backplate(kit, { ...CRACK, keel: 0.02, edge: EDGE }));
  out.add(lames(kit, { back: true, count: 2, ...ROCK }));
  out.add(
    gorget(kit, {
      ringUp: 0.03,
      ring: { ...ROCK, edge: { top: EDGE } },
      yoke: {
        ...ROCK,
        uLines: [0.06, 0.12, 0.2, 0.28, 0.36, 0.44, 0.5, 0.56, 0.64, 0.72, 0.8, 0.88, 0.94],
        h: [
          (u) =>
            y.neck -
            0.05 -
            0.06 * Math.max(0, cos(u * 360)) ** 1.3 -
            0.022 * J1((u * 2) % 1) * (0.4 + 0.6 * Math.max(0, cos(u * 360))),
          y.neck - 0.002,
        ],
        edge: {},
        bevel: 0.004,
        crease: 18,
        nv: 2,
      },
    }),
  );

  out.add(neckCloth(kit));

  const ball = shoulderChart(kit, { size: 1.12 });
  const side = new Soup();
  const jagged = (e, a, k, own) => ({
    e,
    a,
    ...own,
    plate: {
      h: [(u) => e[0] - 12 * tent(u) - 13 * J1((u + k * 0.37) % 1), () => e[1]],
      uLines: U1,
      ...own.plate,
    },
  });
  // Two unequal shoulders, one great spike on each: the left one a broken peak, the right one low and swept back.
  const slabs = (list) =>
    pauldron(kit, {
      chart: ball,
      ...ROCK,
      edge: undefined,
      bevel: 0.006,
      crease: 15,
      ridge: 0.02,
      slabs: list,
    });
  const glow = { plate: { ...CRACK, edge: {}, lining: 'paint' } };
  const on = armOn(0.5);
  const spike = (a, e, len, r, lean, lift) => {
    const from = pointOn(ball, a, e, 0.012);
    const dir = from
      .clone()
      .sub(pointOn(ball, a, e, -0.05))
      .normalize();
    return claw(
      kit,
      from,
      from
        .clone()
        .addScaledVector(dir, len)
        .add(new Vector3(...lean)),
      r,
      on,
      lift,
    );
  };
  const left = slabs([
    jagged([14, 90], [-42, 222], 0, { gap: 0.036, out: 0.032, arm: 0.5, plate: { nv: 3 } }),
    jagged([-22, 26], [-26, 206], 1, { gap: 0.018, out: 0.03, arm: 0.7, ...glow }),
    jagged([-46, -4], [-14, 194], 2, { gap: 0.008, out: 0.022, arm: 0.88 }),
  ]);
  left
    .add(spike(84, 50, 0.13, 0.05, [0.0, 0.16, -0.03], 0.5))
    .add(spike(24, 36, 0.05, 0.026, [0, 0.05, 0.02], 0.4));
  const right = slabs([
    jagged([4, 90], [-40, 220], 4, { gap: 0.03, out: 0.03, arm: 0.55, plate: { nv: 3 } }),
    jagged([-40, 14], [-20, 200], 3, { gap: 0.012, out: 0.028, arm: 0.8, ...glow }),
  ]);
  right.add(spike(100, 26, 0.17, 0.046, [0.02, 0.07, -0.08], 0.35));
  out.add(left).add(kit.mirror(right));
  side.add(sleeve(kit, { zone: 'mail', to: 1.05 }));
  side.add(elbow(kit, { ...ROCK, edge: { top: EDGE, bottom: EDGE } }));
  const e = kit.at('lowerarm_l');
  side.add(
    claw(
      kit,
      new Vector3(e.x + 0.03, e.y, e.z - 0.045),
      new Vector3(e.x + 0.06, e.y + 0.02, e.z - 0.12),
      0.02,
      { upperarm_l: 0.5, lowerarm_l: 0.5 },
      0,
    ),
  );
  out.add(both(side));

  // Charred cloth in strips, broken slabs over the hips.
  const rag = (n, d) => (u) =>
    d * (0.5 + 0.5 * Math.sin(u * n * 2.4 + 1.3 * n)) * (Math.round(u * 24) % 2 ? 1 : 0.15);
  const hang = legCloth(kit, { follow: 0.92, calf: 0.1, blend: 0.12, lag: 0.05 });
  out.add(
    plate(kit, {
      chart: kit.charts.torso,
      closed: true,
      a: [0, 360],
      h: [(u) => y.hip - 0.36 + rag(5, 0.1)(u), y.waist],
      uLines: Array.from({ length: 23 }, (_, i) => (i + 1) / 24),
      nv: 3,
      gap: 0.013,
      flare: (u, v) => 0.05 * (1 - v) + 0.012 * (1 - v) * Math.cos(u * 12 * Math.PI),
      thick: 0.004,
      zone: 'paint',
      cell: 'cape_ashen',
      repeat: [2, 1],
      skin: hang,
      wall: false,
      lining: 'lining',
      crease: 70,
      shade: () => 1.1,
    }),
  );
  for (const [half, low, gap, look] of [
    [[12, 66], 0.12, 0.034, ROCK],
    [[56, 112], 0.1, 0.026, CRACK],
  ]) {
    out.add(
      both(
        tasset(kit, {
          half,
          ...look,
          uLines: U1,
          h: [(u) => y.hip - low - 0.035 * tent(u) - 0.03 * J1(u), y.waist - 0.048],
          gap,
          edge: {},
          bevel: look === ROCK ? 0.004 : 0,
          crease: 16,
        }),
      ),
    );
  }
  out.add(belt(kit, { wide: 0.04 }));
  out.add(
    emblem(kit, {
      chart: hipChart(kit),
      at: [0, y.waist - 0.05],
      outline: [
        [0, -0.62],
        [0.34, -0.42],
        [0.6, 0],
        [0.4, 0.4],
        [0.05, 0.6],
        [-0.38, 0.46],
        [-0.6, 0.02],
        [-0.36, -0.42],
      ],
      size: 0.085,
      gap: 0.05,
      high: 0.016,
      rim: 0.4,
      max: 0.06,
      zone: 'rock',
      cell: 'stone',
      skin: { pelvis: 0.7, spine_01: 0.3 },
    }),
  );
  out.add(
    emblem(kit, {
      chart: hipChart(kit),
      at: [0, y.waist - 0.05],
      outline: [
        [0, -0.6],
        [0.3, -0.25],
        [0.42, 0.1],
        [0.2, 0.45],
        [-0.22, 0.4],
        [-0.42, 0.05],
        [-0.28, -0.3],
      ],
      size: 0.044,
      gap: 0.066,
      high: 0.012,
      rim: 0.3,
      max: 0.03,
      zone: 'ember',
      cell: 'ember',
      skin: { pelvis: 0.7, spine_01: 0.3 },
    }),
  );
  out.add(
    paintedCape(kit, 'ashen', {
      low: y.hip - 0.3,
      half: [56, 46],
      fold: 3,
      depth: 0.018,
      trail: 0.15,
      gap: 0.066,
      backZone: 'lining',
      rag: rag(7, 0.17),
      nu: 24,
      nv: 4,
    }),
  );
  return out;
}
const armOn = (arm) => ({
  clavicle_l: (1 - arm) * 0.8,
  spine_03: (1 - arm) * 0.2,
  upperarm_l: arm,
});

function hands(kit) {
  const { charts, len, both } = kit;
  const L = len.forearm;
  const out = new Soup();
  out.add(
    cuff(kit, { ...CRACK, flare: 0.018, from: 0.22, edge: { top: EDGE, bottom: { ...EDGE } } }),
  );
  for (let k = 0; k < 2; k += 1) {
    out.add(
      plate(kit, {
        chart: charts.forearm,
        a: [90 - 60 + k * 8, 90 + 60 - k * 8],
        h: [
          (u) => L * (0.06 + k * 0.36) - 0.05 * J1((u + k * 0.4) % 1) * tent(u) - 0.02 * tent(u),
          () => L * (0.52 + k * 0.38),
        ],
        uLines: [0.17, 0.3, 0.5, 0.72, 0.86],
        nv: 1,
        gap: 0.03 - k * 0.006,
        flare: (u, v) => 0.024 * (1 - v),
        relief: (u) => 0.014 * tent(u),
        thick: 0.011,
        crease: 14,
        ...ROCK,
        bevel: 0.004,
        skin: { lowerarm_l: 1 },
        lining: k ? undefined : 'lining',
      }),
    );
  }
  out.add(handSlabs(kit, { ...ROCK }));
  return both(out);
}

async function legs(kit) {
  const base = (await kit.skinTight((j) => /^(pelvis|thigh|calf)/.test(j), 0.006, 480)).paint({
    zone: 'cloth',
  });
  const T = kit.len.thigh;
  const own = new Soup();
  const chart = kit.charts.thigh;
  own.add(
    plate(kit, {
      chart,
      a: [-60, 108],
      h: [(u) => T * 0.34 - 0.03 * J1(u), (u) => T * 0.72 + 0.03 * J1((u + 0.4) % 1)],
      uLines: U1,
      nv: 2,
      gap: 0.02,
      relief: (u) => 0.014 * tent(u),
      thick: 0.01,
      crease: 16,
      ...CRACK,
      edge: {},
      skin: { thigh_l: 1 },
    }),
  );
  own.add(
    plate(kit, {
      chart,
      a: [-50, 98],
      h: [T * 0.62, (u) => T * 0.92 + 0.02 * tent(u)],
      uLines: [0.14, 0.32, 0.5, 0.68, 0.86],
      nv: 1,
      gap: 0.013,
      relief: (u) => 0.012 * tent(u),
      thick: 0.008,
      ...CRACK,
      edge: { top: EDGE },
      skin: { thigh_l: 1 },
      wall: false,
    }),
  );
  own.add(
    plate(kit, {
      chart,
      a: [112, 292],
      h: [T * 0.34, T * 0.84],
      uLines: [0.25, 0.5, 0.75],
      nv: 2,
      gap: 0.013,
      relief: (u) => 0.006 * tent(u),
      thick: 0.007,
      ...CRACK,
      edge: { top: EDGE, bottom: EDGE },
      skin: { thigh_l: 1 },
      wall: false,
    }),
  );
  own.add(
    knee(kit, {
      ...ROCK,
      size: 1.05,
      point: 34,
      spike: 0.036,
      wings: { ...CRACK },
      edge: undefined,
      bevel: 0.004,
    }),
  );
  const k = kit.at('calf_l');
  own.add(
    claw(
      kit,
      new Vector3(k.x + 0.004, k.y + 0.015, k.z + 0.1),
      new Vector3(k.x + 0.012, k.y + 0.075, k.z + 0.17),
      0.019,
      { thigh_l: 0.5, calf_l: 0.5 },
      0.5,
    ),
  );
  return kit.cull(base, kit.both(own)).add(kit.both(own));
}

async function feet(kit) {
  const S = kit.len.shin;
  const boot = lowShoe(await shoe(kit, { zone: 'leather', triangles: 260 }), 0.2);
  const own = new Soup();
  own.add(calfPlate(kit, { ...CRACK, to: 0.9, edge: { top: EDGE, bottom: EDGE } }));
  const shin = kit.charts.shin;
  for (let k = 0; k < 3; k += 1) {
    own.add(
      plate(kit, {
        chart: shin,
        a: [8 - 80 + k * 6, 8 + 80 - k * 6],
        h: [
          (u) => S * (0.12 + k * 0.27) - 0.035 * tent(u) - 0.02 * J1((u + k * 0.3) % 1),
          () => S * (0.46 + k * 0.24),
        ],
        uLines: U1,
        nv: 1,
        gap: 0.036 - k * 0.005,
        flare: (u, v) => 0.014 * (1 - v),
        relief: (u) => 0.018 * tent(u) ** 1.2,
        thick: 0.011,
        crease: 14,
        ...(k !== 0 ? CRACK : ROCK),
        bevel: k !== 0 ? 0 : 0.004,
        skin: { calf_l: 1 },
        wall: ['top', 'left', 'right'],
        lining: k === 0 ? 'lining' : undefined,
      }),
    );
  }
  own.add(footSlabs(kit, boot, { count: 4, each: (k) => (k === 1 ? CRACK : ROCK) }));
  return kit.cull(boot, kit.both(own)).add(kit.both(own));
}

function head(kit) {
  const h = helm(kit, { nose: true });
  const brow = (a) =>
    a < 90
      ? lerp(-0.012, 0.03, smooth(0, 42, a)) - 0.002 * smooth(50, 80, a)
      : lerp(0.028, -0.01, smooth(90, 180, a));
  const cheek = (a) => lerp(-0.026, brow(70) + 0.004, smooth(20, 62, a));
  const chin = (a) =>
    lerp(-0.158, -0.118, smooth(0, 70, a)) + 0.012 * smooth(0.5, 1, Math.abs(cos(a * 5)));
  const out = closedHelm(kit, {
    h,
    brow,
    cheek,
    chin,
    slit: (v) => lerp(4, 7, v),
    zones: { dome: 'steel', face: 'steel', back: 'steel', edge: 'edge' },
    cell: 'cracks',
    scale: 0.4,
    edge: { w: 0.009, h: 0.006 },
    point: 0.03,
    keel: 0.02,
  });
  // Behind the opening there is only darkness and two eyes of fire.
  out.add(
    plate(kit, {
      chart: h.wall,
      a: [-70, 70],
      h: [-0.13, 0.034],
      uLines: [0.2, 0.36, 0.5, 0.64, 0.8],
      nv: 1,
      gap: 0.002,
      zone: 'lining',
      cell: 'cloth',
      skin: HEAD,
      wall: false,
      shade: () => 0.5,
    }),
  );
  out.add(
    kit.both(
      emblem(kit, {
        chart: h.wall,
        at: [27, 0.004],
        outline: [
          [-0.55, -0.32],
          [0.1, -0.24],
          [0.62, 0.3],
          [0.1, 0.22],
          [-0.42, 0.02],
        ],
        size: 0.05,
        gap: 0.009,
        high: 0.004,
        max: 0.03,
        zone: 'ember',
        cell: 'ember',
        skin: HEAD,
      }),
    ),
  );
  // Slabs of rock over the brow and the crown, claws swept back.
  out.add(
    plate(kit, {
      chart: h.skull,
      a: [-84, 84],
      h: [
        (u) => h.elev(brow(Math.abs(lerp(-84, 84, u))), lerp(-84, 84, u)) + 3,
        (u) => 22 + 40 * tent(u) + 10 * J1(u),
      ],
      uLines: U1,
      nv: 2,
      gap: 0.024,
      relief: (u, v, a) =>
        0.02 * Math.max(0, cos(a)) ** 10 + 0.014 * Math.max(0, cos(a)) ** 12 * (1 - v) ** 2,
      thick: 0.011,
      crease: 14,
      ...ROCK,
      bevel: 0.004,
      skin: HEAD,
    }),
  );
  const c = (a, e, len, up, r) => {
    const from = pointOn(h.skull, a, e, 0.018);
    const dir = from
      .clone()
      .sub(new Vector3(0, h.cy, h.cz))
      .normalize();
    return claw(
      kit,
      from,
      from
        .clone()
        .addScaledVector(dir, len)
        .add(new Vector3(0, up, -len * 0.9)),
      r,
      HEAD,
      0.35,
    );
  };
  out.add(kit.both(c(78, 30, 0.075, 0.1, 0.028)));
  out.add(
    fin(kit, {
      outline: [58, 34, 10, -14, -40]
        .map((a) => [
          h.cz + (a > 0 ? h.size.front : h.size.back) * Math.sin((a * Math.PI) / 180) * 1.05,
          h.cy + (h.size.up + 0.024) * Math.cos((a * Math.PI) / 180),
        ])
        .concat([
          [h.cz - 0.13, h.cy + 0.15],
          [h.cz - 0.05, h.cy + 0.185],
          [h.cz + 0.03, h.cy + 0.168],
        ]),
      thick: 0.014,
      max: 0.06,
      zone: 'horn',
      cell: 'stone',
      crease: 15,
    }),
  );
  return out;
}

export default {
  family: 'ashen',
  palette,
  async build(kit) {
    const armour = chest(kit);
    const under = tuck(
      kit,
      (await shirt(kit, { zone: 'cloth' })).add(await sleeves(kit, { zone: 'cloth' })),
      armour,
    );
    return {
      head: { soup: head(kit), hair: 'none', beard: false },
      chest: { soup: under.add(armour) },
      legs: { soup: await legs(kit) },
      hands: { soup: (await glove(kit, { zone: 'leather' })).add(hands(kit)) },
      feet: { soup: await feet(kit) },
    };
  },
};
