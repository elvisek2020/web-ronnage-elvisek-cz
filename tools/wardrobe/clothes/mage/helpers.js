// Cloth tailoring for the mage, on top of lib/: draped charts, rows of cloth, skirts, sleeves, hoods, cowls, mantles, small jewels.
// Everything is modelled in the AUTHOR space of lib/rig.js; angles 0 = front, 90 = the figure's left, 180 = back.
import { THREE } from '../../lib/env.js';
import { computeNormals, Soup, Tree, zoneId } from '../../lib/geo.js';
import {
  clamp,
  curve,
  lerp,
  plate,
  pointOn,
  shape,
  smooth,
  tent,
  yFrame,
} from '../../lib/plate.js';

const { Vector3 } = THREE;
const RAD = Math.PI / 180;
export const cosd = (a) => Math.cos(a * RAD);
export const sind = (a) => Math.sin(a * RAD);
/** Angle into -180..180. */
export const norm = (a) => ((((a + 180) % 360) + 360) % 360) - 180;

// ---- charts -----------------------------------------------------------------------------------

/** r(angle, elevation) of a surface seen from a point inside, holes filled, smoothed but never below the surface. */
function sphereField(tree, centre, { e: [e0, e1], reach = 0.6, na = 72, ne = 40, rounds = 5 }) {
  const frame = yFrame(centre);
  let grid = new Float64Array(na * ne).fill(NaN);
  for (let j = 0; j < ne; j += 1) {
    const e = lerp(e0, e1, j / (ne - 1));
    for (let i = 0; i < na; i += 1) {
      const a = (i / na) * 360;
      const d = [sind(a) * cosd(e), sind(e), cosd(a) * cosd(e)];
      const hit = tree.ray(
        centre[0] + d[0] * reach,
        centre[1] + d[1] * reach,
        centre[2] + d[2] * reach,
        -d[0],
        -d[1],
        -d[2],
        reach,
      );
      if (hit) grid[j * na + i] = reach - hit.t;
    }
  }
  const get = (g, i, j) => g[clamp(j, 0, ne - 1) * na + (((i % na) + na) % na)];
  for (let round = 0; round < na && grid.some(Number.isNaN); round += 1) {
    grid = grid.map((x, k) => {
      if (!Number.isNaN(x)) return x;
      const [i, j] = [k % na, Math.floor(k / na)];
      const near = [
        get(grid, i - 1, j),
        get(grid, i + 1, j),
        get(grid, i, j - 1),
        get(grid, i, j + 1),
      ].filter((v) => !Number.isNaN(v));
      return near.length > 0 ? near.reduce((p, q) => p + q, 0) / near.length : NaN;
    });
  }
  const raw = grid.slice();
  for (let round = 0; round < rounds; round += 1) {
    grid = grid.map((x, k) => {
      const [i, j] = [k % na, Math.floor(k / na)];
      return Math.max(
        (x +
          get(grid, i - 1, j) +
          get(grid, i + 1, j) +
          get(grid, i, j - 1) +
          get(grid, i, j + 1)) /
          5,
        raw[k],
      );
    });
  }
  // Cloth hangs: below its widest point it falls straight down instead of following the body back in.
  const hung = grid.slice();
  for (let i = 0; i < na; i += 1) {
    let wide = 0;
    for (let j = ne - 1; j >= 0; j -= 1) {
      const c = cosd(lerp(e0, e1, j / (ne - 1)));
      wide = Math.max(wide * 0.995, grid[j * na + i] * c);
      hung[j * na + i] = Math.max(grid[j * na + i], c > 0.2 ? (wide / c) * 0.985 : 0);
    }
  }
  const reader = (g) => (a, e) => {
    const x = ((((a % 360) + 360) % 360) / 360) * na;
    const y = clamp((e - e0) / (e1 - e0)) * (ne - 1);
    const i = Math.floor(x);
    const j = Math.min(Math.floor(y), ne - 2);
    return lerp(
      lerp(get(g, i, j), get(g, i + 1, j), x - i),
      lerp(get(g, i, j + 1), get(g, i + 1, j + 1), x - i),
      y - j,
    );
  };
  return {
    tight: { frame, dome: true, r: reader(grid), tree },
    hung: { frame, dome: true, r: reader(hung), tree },
  };
}

const cached = new WeakMap();
/** Charts only the mage needs: `cape` (shoulders, elevation in degrees), `skirt`, `arm` (shoulder to wrist), `hoodBase`. */
export function mageCharts(kit) {
  if (cached.has(kit)) return cached.get(kit);
  const { y, trees, naked, headBox } = kit;
  const upper = new Tree(
    kit.byJoint(naked, (j) => /^(spine|clavicle|neck|upperarm|pelvis)/.test(j)),
  );
  const c = [0, y.shoulder - 0.13, -0.035];
  const { tight, hung } = sphereField(upper, c, { e: [-35, 80] });
  // Skirt: the widest radius between the waist and here, so the cloth falls over hips and seat.
  const torso = kit.charts.torso;
  const waistR = (a, h) => {
    let r = torso.r(a, h);
    for (let up = h; up < y.waist + 0.02; up += 0.02) r = Math.max(r, torso.r(a, up));
    return r;
  };
  const skirt = shape(
    torso,
    (_, a, h) => (waistR(a, h) * 2 + waistR(a - 8, h) + waistR(a + 8, h)) / 4,
  );
  const frame = kit.boneFrame(kit.at('upperarm_l'), kit.at('hand_l'));
  const arm = kit.field(trees.arm, frame, {
    h: [-0.05, frame.length + 0.02],
    reach: 0.16,
    nh: 40,
    rounds: 4,
  });
  arm.length = frame.length;
  const zc = (headBox.min[2] + headBox.max[2]) / 2 - 0.004;
  const headFrame = {
    o: new Vector3(0, y.head + 0.098, zc),
    up: new Vector3(0, 0, 1),
    fwd: new Vector3(0, 1, 0),
    side: new Vector3(1, 0, 0),
  };
  const skull = new Tree(trees.head.soup.filter(([, cy]) => cy > y.head + 0.012));
  const hoodBase = kit.field(skull, headFrame, {
    h: [headBox.min[2] - zc + 0.004, 0.088],
    reach: 0.3,
    nh: 26,
    rounds: 3,
  });
  const out = { cape: hung, shoulders: tight, skirt, arm, headFrame, hoodBase, capeCentre: c };
  cached.set(kit, out);
  return out;
}

// ---- skins ------------------------------------------------------------------------------------

/** Arm cloth: upper arm, then lower arm past the elbow, a little of the collar bone at the top. */
export function armSkin(kit) {
  const { arm } = mageCharts(kit);
  const { o, up } = arm.frame;
  const elbow = kit.len.upperarm;
  return (p) => {
    const h = p.clone().sub(o).dot(up);
    const low = smooth(elbow - 0.055, elbow + 0.055, h);
    const top = smooth(0.05, -0.05, h) * 0.45;
    return { lowerarm_l: low, upperarm_l: (1 - low) * (1 - top), clavicle_l: (1 - low) * top };
  };
}
/**
 * Weights of cloth over the legs. Each side follows its own leg, the strip between them belongs to both and gets wider towards the hem (`blend` at the
 * hips, `spread` at the hem), so the stride twists one sheet instead of folding a card. Behind, only a part of the lower leg counts (`heel`): the cloth
 * hangs while the heel swings up. It may do so because the dress rule `cover` takes the hidden trousers away: nothing is left to come through.
 */
export function legCloth(
  kit,
  { follow = 1, calf = 0.62, blend = 0.075, spread = 0.15, lag = 0.1, heel = 0.5 } = {},
) {
  const { hip, knee } = kit.y;
  return (p) => {
    const behind = smooth(0.04, -0.14, p.z + 0.02);
    const down = smooth(hip + 0.07, hip - 0.24, p.y) * follow * (1 - lag * behind);
    const shin =
      calf > 0
        ? smooth(knee + 0.12, knee - 0.3, p.y) * lerp(calf, Math.min(calf, heel), behind)
        : 0;
    const half = lerp(blend, Math.max(blend, spread), smooth(hip, 0.15, p.y));
    const left = smooth(-half, half, p.x);
    const out = { pelvis: 1 - down };
    for (const [side, share] of [
      ['l', left],
      ['r', 1 - left],
    ]) {
      out[`thigh_${side}`] = down * share * (1 - shin);
      out[`calf_${side}`] = down * share * shin;
    }
    return out;
  };
}
/** Hood and cowl: the head turns the hood, the shoulders keep its end. */
export function hoodSkin(kit) {
  const { y } = kit;
  return (p) => {
    const w = smooth(y.neck + 0.035, y.head + 0.05, p.y);
    return { Head: w, neck_01: (1 - w) * 0.35, spine_03: (1 - w) * 0.65 };
  };
}
/** A mantle over shoulders and arms: the middle belongs to the chest, the sides go with the arms. */
export function mantleSkin(kit, { arm = 0.8 } = {}) {
  const { y } = kit;
  const s = kit.at('upperarm_l');
  return (p) => {
    const x = Math.abs(p.x);
    const side = p.x > 0 ? 'l' : 'r';
    const out = smooth(s.x * 0.62, s.x * 1.28, x) * arm;
    const clav = smooth(0.03, s.x * 0.8, x) * 0.45 * (1 - out);
    const neck = smooth(y.neck - 0.01, y.neck + 0.05, p.y) * 0.4 * (1 - out - clav);
    return {
      [`upperarm_${side}`]: out,
      [`clavicle_${side}`]: clav,
      neck_01: neck,
      spine_03: 1 - out - clav - neck,
    };
  };
}

// ---- cloth in rows ----------------------------------------------------------------------------

/**
 * One cloth on a chart made of rows (hem band, body ...) that share their edges, so no seam opens.
 *   bottom(ang), top(ang)  chart heights of the lower and upper end (numbers or functions of the angle)
 *   extra(ang, V, h)       metres outwards; V = 0 at the hem, 1 at the top
 *   rows: [{ to, zone, cell, repeat | scale, nv, shade, edge }]   from the hem up; `to` = V where the row ends
 */
function cloth(
  kit,
  {
    chart,
    a = [0, 360],
    bottom,
    top,
    extra = () => 0,
    rows,
    nu = 24,
    uLines,
    gap = 0.012,
    skin,
    lining,
    hem,
    side,
    thick = 0.006,
    crease = 75,
    wall,
  },
) {
  const at = (x, ang) => (typeof x === 'function' ? x(ang) : x);
  const closed = Math.abs(a[1] - a[0]) >= 360;
  const lines = uLines ?? Array.from({ length: nu - 1 }, (_, i) => (i + 1) / nu);
  const out = new Soup();
  // The trim of an open front takes the same share of every row, else it jumps where two rows meet.
  const around = (V) => {
    let sum = 0;
    let last = null;
    for (let i = 0; i <= 12; i += 1) {
      const ang = lerp(a[0], a[1], i / 12);
      const h = lerp(at(bottom, ang), at(top, ang), V);
      const p = pointOn(chart, ang, h, gap + extra(ang, V, h));
      if (last) sum += p.distanceTo(last);
      last = p;
    }
    return sum;
  };
  const wide = side ? around(0.4) : 1;
  let from = 0;
  rows.forEach((row, k) => {
    const [v0, v1] = [from, row.to ?? 1];
    from = v1;
    const V = (v) => lerp(v0, v1, v);
    const part = plate(kit, {
      chart,
      closed,
      a,
      uLines: lines,
      nv: row.nv ?? 3,
      gap,
      thick,
      crease,
      skin,
      zone: row.zone ?? 'cloth',
      cell: row.cell ?? 'cloth',
      scale: row.scale ?? 0.6,
      ...(row.repeat ? { repeat: row.repeat } : {}),
      ...(row.fit ? { fit: true } : {}),
      h: [0, 1].map((end) => (u) => {
        const ang = lerp(a[0], a[1], u);
        return lerp(at(bottom, ang), at(top, ang), end === 0 ? v0 : v1);
      }),
      flare: (u, v, ang, h) => extra(ang, V(v), h),
      shade: (u, v) => (row.shade ? row.shade(lerp(a[0], a[1], u), V(v)) : 1),
      edge: {
        ...(k === 0 && hem ? { bottom: hem } : {}),
        ...(side && !closed
          ? {
              left: { ...side, w: (side.w * around((v0 + v1) / 2)) / wide },
              right: { ...side, w: (side.w * around((v0 + v1) / 2)) / wide },
            }
          : {}),
      },
      wall: wall ?? [...(k === 0 ? ['bottom'] : []), ...(closed ? [] : ['left', 'right'])],
      ...((row.lining === undefined ? lining : row.lining) ? { lining: 'inside' } : {}),
    });
    // Same smoothing groups in every row: normals run across the seams.
    for (const key of ['pos', 'nrm', 'uv', 'joint', 'weight', 'zone', 'shade', 'group', 'pair'])
      for (const x of part[key]) out[key].push(x);
  });
  return computeNormals(out, crease);
}

/** Soft folds around the body: `count` crests, `depth` m, deeper towards the hem. */
const pleats =
  (count, depth, phase = 0, power = 0.9) =>
  (ang, V) =>
    depth * (1 - V) ** power * (0.5 + 0.5 * Math.cos((ang / 360) * count * 2 * Math.PI + phase));

/**
 * Skirt of a robe or coat from the waist down. `hem` = height above the ground (number or function of the angle), `flare` m at
 * the hem, `flat` 0..1 = how much less of it in front. Everything else as in `cloth`.
 */
export function skirt(
  kit,
  {
    hem,
    top = kit.y.waist + 0.01,
    flare = 0.13,
    power = 1.25,
    flat = 0.35,
    count = 9,
    depth = 0.03,
    phase = 0,
    skin,
    follow,
    calf,
    blend,
    lag,
    nu,
    shadeBy = 0.34,
    gap = 0.021,
    liningTo = 1,
    ...rest
  },
) {
  const { skirt: chart } = mageCharts(kit);
  const fold = pleats(count, depth, phase);
  // `liningTo`: the inside is drawn only up to this height share, nobody sees it under the belt.
  const cut = (soup) =>
    liningTo < 1
      ? soup.filter(([, py], t) => soup.group[t] !== 3 || py < lerp(lowest, top, liningTo))
      : soup;
  const lowest =
    typeof hem === 'function'
      ? Math.min(...Array.from({ length: 24 }, (_, i) => hem(i * 15)))
      : hem;
  return cut(
    cloth(kit, {
      chart,
      bottom: hem,
      top,
      gap,
      nu: nu ?? count * 4,
      extra: (ang, V, h) => {
        const t = clamp((top - h) / (top - lowest));
        return flare * t ** power * (1 - flat * Math.max(0, cosd(ang)) ** 2) + fold(ang, 1 - t);
      },
      skin: skin ?? legCloth(kit, { follow, calf, blend, lag }),
      ...rest,
      rows: rest.rows.map((row) => ({
        ...row,
        shade: (ang, V) =>
          (row.shade ? row.shade(ang, V) : 1) *
          foldShade(count, phase, shadeBy * (1 - 0.6 * V))(ang),
      })),
    }),
  );
}
/** Only the side of a plate that looks inwards (its lining), as bright as its colour. */
function inner(soup, bright = 2.3) {
  const out = soup.filter((_, t) => soup.group[t] === 3);
  out.shade = out.shade.map((x) => x * bright);
  return out;
}
/**
 * The closed underside of a long robe: from the hem up to the shins, a flat cone in a middle tone. Seen from below, behind a runner and on a sitting
 * figure it is cloth instead of a black tent, and the boots come out of it. Same numbers as the skirt.
 */
export function underside(
  kit,
  {
    hem,
    rise = 0.13,
    top = kit.y.waist + 0.01,
    flare = 0.13,
    power = 1.25,
    flat = 0.35,
    count = 9,
    depth = 0.03,
    phase = 0,
    gap = 0.021,
    skin,
    zone = 'inside',
    cell = 'cloth',
    nu,
    nv = 3,
    ...rest
  },
) {
  const { skirt: chart } = mageCharts(kit);
  const at = typeof hem === 'function' ? hem : () => hem;
  const lowest = Math.min(...Array.from({ length: 24 }, (_, i) => at(i * 15)));
  const fold = pleats(count, depth, phase);
  const rim = (ang) => {
    const h = at(ang);
    const t = clamp((top - h) / (top - lowest));
    return (
      chart.r(ang, h) +
      gap -
      0.004 +
      flare * t ** power * (1 - flat * Math.max(0, cosd(ang)) ** 2) +
      fold(ang, 1 - t)
    );
  };
  const cone = {
    frame: chart.frame,
    r: (ang, h) => lerp(rim(ang), 0.015, clamp((h - at(ang) - 0.006) / rise) ** 0.8),
  };
  return inner(
    plate(kit, {
      chart: cone,
      closed: true,
      a: [0, 360],
      h: [(u) => at(u * 360) + 0.006, (u) => at(u * 360) + 0.006 + rise],
      nu: nu ?? count * 3,
      nv,
      gap: 0,
      thick: 0.001,
      crease: 60,
      zone,
      cell,
      scale: 0.7,
      lining: zone,
      wall: false,
      skin: skin ?? legCloth(kit, rest),
    }),
  );
}
/** Painted depth of folds: dark in the valleys, light on the backs (they are few and coarse, so the paint has to help). */
const foldShade =
  (count, phase = 0, by = 0.3) =>
  (ang) =>
    1 + by * (0.75 * Math.cos((ang / 360) * count * 2 * Math.PI + phase) - 0.25);

/**
 * Sleeve from the shoulder: `to` = share of the arm (1 = wrist), `bell` m wider at its end, `drop` = longer below the arm. The opening hangs: almost all
 * of the width is under the arm, and a cone of cloth closes it around the wrist (`mouth` = its zone). A left half: wrap in kit.both.
 */
export function sleeve(
  kit,
  {
    to = 0.98,
    bell = 0.05,
    start = 0.45,
    drop = 0.05,
    folds = 0,
    rows,
    gap = 0.013,
    nu = 10,
    from = -0.03,
    puff = 0,
    mouth = 'inside',
    deep = 0.2,
    bottom,
    uLines,
    ...rest
  },
) {
  const { arm } = mageCharts(kit);
  const L = arm.length;
  const end =
    bottom ??
    ((ang) => L * to + drop * Math.max(0, -cosd(ang + 20)) ** 1.4 - 0.012 * Math.max(0, sind(ang)));
  const extra = (ang, V, h) => {
    const t = smooth(start, 1.02, h / L);
    const share =
      0.18 +
      1.0 * Math.max(0, -cosd(ang + 14)) ** 1.3 +
      0.06 * Math.max(0, sind(ang)) -
      0.06 * Math.max(0, -sind(ang));
    return (
      bell * t * share +
      folds * t * (0.5 + 0.5 * Math.cos((ang / 360) * 6 * Math.PI)) +
      puff * Math.sin(Math.PI * clamp(h / (L * to)))
    );
  };
  const out = cloth(kit, {
    chart: arm,
    bottom: end,
    top: from,
    nu,
    uLines,
    gap,
    extra,
    skin: armSkin(kit),
    rows: rows.map(({ lining: _, ...row }) => row),
    ...rest,
  });
  if (!mouth) return out;
  // The cone starts just inside of the hem and ends on the wrist, deeper in the sleeve.
  const tight = 0.012;
  const cone = {
    frame: arm.frame,
    r: (ang, h) => {
      const e = end(ang) - 0.004;
      const t = clamp((e - h) / (L * deep + e - L * to));
      return lerp(
        arm.r(ang, e) + gap - 0.005 + extra(ang, 0, e),
        arm.r(ang, L * (to - deep)) + tight,
        t ** 0.75,
      );
    },
  };
  return out.add(
    inner(
      plate(kit, {
        chart: cone,
        closed: true,
        a: [0, 360],
        h: [(u) => end(u * 360) - 0.004, L * (to - deep)],
        nu,
        uLines,
        nv: 2,
        gap: 0,
        thick: 0.001,
        crease: 60,
        zone: mouth,
        cell: 'cloth',
        scale: 0.3,
        lining: mouth,
        wall: false,
        skin: armSkin(kit),
      }),
      2.1,
    ),
  );
}

/**
 * Upper part of a robe: tight cloth of the body itself (`tight`) under a drape over chest and back (`drape`). Finish a chest with
 * `kit.cull(tight, all the rest).add(all the rest)`: what the layers hide is dropped.
 */
export async function bodice(
  kit,
  {
    zone = 'cloth',
    cell = 'cloth',
    gap = 0.013,
    triangles = 420,
    low = kit.y.waist - 0.03,
    high = 0.0,
    nu = 14,
    nv = 4,
    scale = 0.7,
    shade,
    armTo = 0.09,
  },
) {
  const { y, charts } = kit;
  const { arm } = mageCharts(kit);
  const whole = (
    await kit.skinTight((joint) => /^(spine|clavicle|upperarm)/.test(joint), 0.007, triangles)
  ).paint({ zone });
  const tight = whole.filter(
    ([px, py, pz]) =>
      new Vector3(px, py, pz).sub(arm.frame.o).dot(arm.frame.up) < armTo ||
      px < arm.frame.o.x * 0.75,
  );
  const side = (ang) => Math.abs(sind(ang)) ** 3;
  const drape = plate(kit, {
    chart: charts.torso,
    closed: true,
    a: [0, 360],
    h: [low, (u) => y.shoulder + 0.012 + high - 0.115 * side(u * 360)],
    nu,
    nv,
    gap,
    zone,
    cell,
    scale,
    crease: 70,
    skin: 'near',
    wall: false,
    ...(shade ? { shade } : {}),
  });
  return { tight, drape };
}

/** Hood around the head, open in front. `lean` = how far its brow reaches forward, `peak` m of the point on top, `tail` m behind. */
export function hood(
  kit,
  {
    zone = 'cloth',
    cell = 'cloth',
    scale = 0.55,
    edge = { w: 0.014, h: 0.004 },
    lining = 'inside',
    ring = lining,
    peak = 0.02,
    lean = 0.03,
    tail = 0.045,
    wide = 0.026,
    nu = 16,
    nv = 10,
    waves = 0.004,
    brow = 0,
    shade,
    repeat,
    fit,
    open = 0,
  },
) {
  const { y, headBox } = kit;
  const { headFrame, hoodBase } = mageCharts(kit);
  const yc = headFrame.o.y;
  const zc = headFrame.o.z;
  const X = headBox.max[0] + wide;
  const U = headBox.max[1] - yc + 0.022;
  const D = yc - y.neck + 0.03;
  const back = zc - headBox.min[2] + tail;
  const front = (a) =>
    0.052 + (lean + 0.026) * Math.max(0, cosd(a)) ** 1.5 - 0.016 * Math.max(0, -cosd(a));
  const chart = {
    frame: headFrame,
    r: (ang, h) => {
      const a = Math.abs(norm(ang));
      let r =
        1 / Math.hypot(sind(a) / X, cosd(a) / (a < 90 ? U : D - 0.055 * smooth(0.01, -0.05, h)));
      // The lower corners go inside the wrap around the neck.
      r *= 1 - 0.22 * smooth(112, 146, a) * smooth(-0.01, 0.04, h);
      r += peak * Math.max(0, cosd(a)) ** 10 * (0.35 + 0.65 * smooth(0.09, -0.06, h));
      const s = clamp(-h / back);
      // Behind: round like the skull, with a soft point where the cloth gathers.
      r *= (1 - s ** 2.8) ** 0.5;
      // In front the cloth lies on the forehead and closes a little at the cheeks.
      const f = smooth(0, 0.075, h);
      r *= 1 - f * (0.14 * Math.max(0, cosd(a)) ** 2 + (0.07 - open) * Math.max(0, sind(a)) ** 2);
      // The brow edge comes down over the hairline: no bald forehead under the hood.
      r -= (0.054 - brow) * smooth(0.045, 0.092, h) * Math.max(0, cosd(a)) ** 1.5;
      const own =
        (hoodBase.r(ang, clamp(h, hoodBase.h[0], hoodBase.h[1])) +
          0.01 +
          0.009 * smooth(0.03, 0.07, h) * Math.max(0, cosd(a))) *
        (1 - 0.46 * smooth(0.088, 0.114, h) * Math.max(0, cosd(a)));
      return h > hoodBase.h[0] - 0.01 && a < 140
        ? Math.max(r, own * smooth(hoodBase.h[0] - 0.012, hoodBase.h[0] + 0.01, h))
        : r;
    },
  };
  const deep = (u, v) => {
    // Open under the chin, closed around the nape.
    const half = lerp(146, 180, smooth(0.36, 0.56, v));
    const a = lerp(-half, half, u);
    return [
      a,
      v < 0.4
        ? lerp(front(a), 0.0, v / 0.4)
        : -back * 0.99995 * Math.sin(((v - 0.4) / 0.6) * (Math.PI / 2)),
    ];
  };
  let out = plate(kit, {
    chart,
    map: deep,
    nu,
    nv,
    gap: 0.0,
    thick: 0.007,
    crease: 60,
    zone,
    cell,
    scale,
    skin: hoodSkin(kit),
    lining,
    wall: ['bottom'],
    relief: (u, v) =>
      waves *
      Math.sin(v * 19 + 2.2 * Math.abs(u - 0.5)) *
      smooth(0, 0.15, v) *
      (1 - smooth(0.85, 1, v)),
    edge: edge ? { bottom: edge } : {},
    ...(shade ? { shade } : {}),
    ...(repeat ? { repeat } : {}),
    ...(fit ? { fit } : {}),
  });
  // The inside is seen only near the face: the lining behind the ears goes.
  const inside = out;
  out = inside.filter(([, , pz], t) => inside.group[t] !== 3 || pz > zc - 0.085);
  // A dark ring close to the neck: nobody looks through the hood at the meadow behind.
  out.add(
    plate(kit, {
      chart: kit.charts.neck,
      closed: true,
      a: [0, 360],
      h: [y.neck - 0.045, y.neck + 0.05],
      nu: 12,
      nv: 1,
      gap: 0.007,
      flare: (u, v) => 0.03 * (1 - v),
      zone: ring,
      cell,
      scale: 0.4,
      wall: false,
      skin: { spine_03: 0.5, neck_01: 0.5 },
    }),
  );
  out.chart = chart;
  out.map = deep;
  return out;
}

/** Ring of loose cloth around the neck and on the shoulders. `low(ang)` = elevation of its lower edge, `rolls` = soft rings. */
export function cowl(
  kit,
  {
    low = (ang) => 34 - 12 * Math.max(0, cosd(ang)) ** 2,
    high = 74,
    gap = 0.03,
    rolls = 2.5,
    depth = 0.012,
    stand = 0.02,
    nu = 20,
    nv = 5,
    zone = 'cloth',
    cell = 'cloth',
    scale = 0.6,
    edge,
    lining,
    a = [0, 360],
    shade,
    repeat,
    thick = 0.007,
    wall = ['bottom', 'top'],
    uLines,
    skin,
  },
) {
  const { cape } = mageCharts(kit);
  return plate(kit, {
    chart: cape,
    closed: a[1] - a[0] >= 360,
    a,
    h: [(u) => low(lerp(a[0], a[1], u)), high],
    nu,
    nv,
    gap,
    thick,
    crease: 65,
    zone,
    cell,
    scale,
    wall,
    ...(uLines ? { uLines } : {}),
    // Rolls sag in front: the cloth hangs in a U under the chin.
    relief: (u, v, ang) =>
      depth *
        (0.5 + 0.5 * Math.sin(v * rolls * 2 * Math.PI + 1.2 * Math.max(0, cosd(ang)) - 1.2)) *
        smooth(0, 0.12, v) *
        1.6 +
      stand * smooth(0.55, 1, v) +
      0.012 * (1 - v) ** 2 +
      (kit.sturdy ? 0.004 : 0.014) * Math.max(0, -cosd(ang)) ** 2,
    skin: skin ?? hoodSkin(kit),
    ...(edge ? { edge: { bottom: edge } } : {}),
    ...(lining ? { lining } : {}),
    ...(shade ? { shade } : {}),
    ...(repeat ? { repeat } : {}),
  });
}

/** Mantle (short cape) over the shoulders; `low(ang)` = elevation of the hem: 20 = shoulder point, -10 = half of the upper arm. */
export function mantle(
  kit,
  {
    chart,
    low = () => 0,
    high = 66,
    gap = 0.02,
    folds = 0,
    depth = 0.01,
    a = [0, 360],
    nu = 28,
    nv = 4,
    zone = 'cloth',
    cell = 'cloth',
    scale = 0.6,
    edge,
    lining = 'lining',
    skin,
    arm,
    flare = 0.01,
    uLines,
    shade,
    repeat,
    fit,
    thick = 0.007,
    crease = 60,
    wall,
  },
) {
  const { cape } = mageCharts(kit);
  const closed = a[1] - a[0] >= 360;
  return plate(kit, {
    chart: chart ?? cape,
    closed,
    a,
    h: [
      (u) => low(lerp(a[0], a[1], u)),
      typeof high === 'function' ? (u) => high(lerp(a[0], a[1], u)) : high,
    ],
    nu,
    nv,
    gap,
    thick,
    crease,
    zone,
    cell,
    scale,
    lining,
    relief: (u, v, ang) =>
      flare * (1 - v) ** 1.5 +
      (folds
        ? depth * (1 - v) ** 0.8 * (0.5 + 0.5 * Math.cos((ang / 360) * folds * 2 * Math.PI))
        : 0),
    skin: skin ?? mantleSkin(kit, { arm: arm ?? 0.8 }),
    wall: wall ?? ['bottom', ...(closed ? [] : ['left', 'right'])],
    ...(edge ? { edge: edge.all || edge.bottom ? edge : { bottom: edge } } : {}),
    ...(uLines ? { uLines } : {}),
    shade: (u, v) =>
      (shade ? shade(u, v) : lerp(1.06, 0.92, v)) *
      (folds ? foldShade(folds, 0, 0.26 * (1 - 0.7 * v))(lerp(a[0], a[1], u)) : 1),
    ...(repeat ? { repeat } : {}),
    ...(fit ? { fit } : {}),
  });
}

/** The upper end of the mantle, as an elevation: it closes round the neck (`gap` as in the mantle), so that nobody looks in behind it. */
export function collarTo(kit, gap) {
  const { cape } = mageCharts(kit);
  const { neck } = kit.charts;
  const { o } = kit.frames.neck;
  const steps = 48;
  let ends = Array.from({ length: steps }, (_, i) => {
    const a = (i / steps) * 360;
    for (let e = 44; e < 86; e += 0.5) {
      const { p } = spot(cape, a, e, gap);
      const [x, z] = [p.x - o.x, p.z - o.z];
      const around = (Math.atan2(x, z) * 180) / Math.PI;
      if (Math.hypot(x, z) <= neck.r(around, p.y) + 0.02 || p.y > kit.y.neck + 0.034) return e;
    }
    return 86;
  });
  for (let round = 0; round < 3; round += 1)
    ends = ends.map((e, i) => (ends[(i + 1) % steps] + ends[(i + steps - 1) % steps] + 2 * e) / 4);
  return (ang) => {
    const x = ((((ang % 360) + 360) % 360) / 360) * steps;
    const i = Math.floor(x) % steps;
    return lerp(ends[i], ends[(i + 1) % steps], x - Math.floor(x));
  };
}

/**
 * A band that hangs or runs down the body with a painted strip along it (stole, wrap edge): `from` -> `to` heights, `width(t)` m, `at(t)` angle, `tip` m of a point at
 * its lower end. u runs along the band, so the strip cells (`*_strip`) lie the right way.
 */
export function stole(
  kit,
  {
    chart,
    from,
    to,
    width = 0.1,
    at = 0,
    tip = 0,
    gap = 0.03,
    repeat,
    cell,
    zone = 'paint',
    nu = 8,
    nv = 2,
    skin,
    flare = () => 0,
    edge,
    thick = 0.006,
    relief,
    lining,
    shade,
  },
) {
  const w = typeof width === 'function' ? width : () => width;
  const mid = typeof at === 'function' ? at : () => at;
  return plate(kit, {
    chart,
    nu,
    nv,
    gap,
    thick,
    crease: 60,
    zone,
    cell,
    repeat,
    skin,
    wall: ['right', 'top', 'bottom'],
    ...(edge ? { edge } : {}),
    ...(lining ? { lining } : {}),
    ...(relief ? { relief } : {}),
    ...(shade ? { shade } : {}),
    flare: (u, v, a, h) => flare(h, a),
    map: (u, v) => {
      const h = lerp(from, to, u) - tip * (1 - Math.abs(2 * v - 1)) * smooth(0.72, 1, u);
      return [mid(u) + ((0.5 - v) * w(u)) / (chart.r(mid(u), h) + gap + flare(h, mid(u))) / RAD, h];
    },
  });
}
/** Metres a skirt with these numbers stands off at the height h: give it to `stole` and to charts that lie on the skirt. */
export const skirtOut =
  (kit, { flare = 0.13, power = 1.25, flat = 0.35, top = kit.y.waist + 0.01, base }) =>
  (h, a = 0) =>
    flare * clamp((top - h) / (top - base)) ** power * (1 - flat * Math.max(0, cosd(a)) ** 2);

/** Standing collar on the neck. `open` degrees of a gap in front. */
export function collar(
  kit,
  {
    height = 0.05,
    flare = 0.02,
    open = 0,
    zone = 'cloth',
    cell = 'cloth',
    edge,
    lining = 'lining',
    back = 0.4,
    nu = 14,
    gap = 0.012,
    base = 0.03,
  },
) {
  const { y, charts } = kit;
  const a = open > 0 ? [open / 2, 360 - open / 2] : [0, 360];
  return plate(kit, {
    chart: charts.neck,
    closed: open === 0,
    a,
    h: [
      y.neck - base,
      (u) =>
        y.neck - 0.005 + height * (1 - back + back * (0.5 - 0.5 * cosd(lerp(a[0], a[1], u))) * 2),
    ],
    nu,
    nv: 2,
    gap,
    flare: (u, v) => 0.03 * (1 - v) ** 2 + flare * v * v,
    thick: 0.006,
    zone,
    cell,
    scale: 0.4,
    skin: { spine_03: 0.55, neck_01: 0.45 },
    lining,
    wall: open > 0 ? ['top', 'left', 'right'] : ['top'],
    ...(edge ? { edge: { top: edge, ...(open > 0 ? { left: edge, right: edge } : {}) } } : {}),
  });
}

/** A square sign sewn on chest or back: `h` = its lower and upper edge, as wide as it is high. */
export function crest(
  kit,
  { cell, at = 180, h: [low, high], gap = 0.0185, wide = 1, shade, edge },
) {
  const chart = kit.charts.torso;
  const half = ((high - low) * wide) / 2 / (chart.r(at, (low + high) / 2) + gap) / RAD;
  return plate(kit, {
    chart,
    a: [at - half, at + half],
    h: [low, high],
    nu: 5,
    nv: 4,
    gap,
    zone: 'paint',
    cell,
    fit: true,
    wall: false,
    skin: 'near',
    ...(shade ? { shade } : {}),
    ...(edge ? { edge } : {}),
  });
}

/** Belt or sash around the waist; `sag` m lower in front. */
export function belt(
  kit,
  {
    h = kit.y.waist - 0.005,
    width = 0.045,
    gap = 0.024,
    zone = 'leather',
    cell = 'leather',
    edge,
    sag = 0,
    nu = 20,
    nv = 1,
    relief,
    scale = 0.4,
    repeat,
    shade,
  },
) {
  const { skirt: chart } = mageCharts(kit);
  // Its upper edge lies on the robe: seen from above a belt that stands off is a hoop.
  const upper = (a) => h + width / 2 - sag * Math.max(0, cosd(a)) - 0.002;
  const lid = {
    frame: chart.frame,
    r: (a, hh) =>
      lerp(
        chart.r(a, upper(a)) + gap - 0.003,
        kit.charts.torso.r(a, upper(a) + 0.012) + 0.012,
        clamp((hh - upper(a)) / 0.012),
      ),
  };
  const top = plate(kit, {
    chart: lid,
    closed: true,
    a: [0, 360],
    h: [(u) => upper(u * 360), (u) => upper(u * 360) + 0.012],
    nu,
    nv: 1,
    gap: 0,
    zone,
    cell,
    scale,
    wall: false,
    skin: { pelvis: 0.45, spine_01: 0.55 },
    shade: (u, v) => lerp(0.9, 0.55, v),
  });
  return top.add(
    plate(kit, {
      chart,
      closed: true,
      a: [0, 360],
      h: [
        (u) => h - width / 2 - sag * Math.max(0, cosd(u * 360)),
        (u) => h + width / 2 - sag * Math.max(0, cosd(u * 360)),
      ],
      nu,
      nv,
      gap,
      thick: 0.01,
      zone,
      cell,
      scale,
      skin: { pelvis: 0.45, spine_01: 0.55 },
      wall: ['top', 'bottom'],
      ...(edge ? { edge: { top: edge, bottom: edge } } : {}),
      ...(relief ? { relief } : {}),
      ...(repeat ? { repeat } : {}),
      ...(shade ? { shade } : {}),
    }),
  );
}
export const BELT_SKIN = { pelvis: 0.45, spine_01: 0.55 };

/**
 * A hanging panel (tabard, sash end, side panel): `at` = middle angle, `width(v)` m (v = 0 at its end), from `top` down to `hem`; end shape `tip(u)` m
 * lower. Lies on the skirt: give the same `flare` and `power` as the skirt under it and a larger `gap`.
 */
export function panel(
  kit,
  {
    at = 0,
    width = 0.16,
    top = kit.y.waist,
    hem,
    tip = () => 0,
    flare = 0.13,
    power = 1.25,
    flat = 0.35,
    gap = 0.03,
    nu = 6,
    nv = 8,
    zone = 'cloth',
    cell = 'cloth',
    edge,
    lining = 'lining',
    fit,
    repeat,
    scale = 0.6,
    skin,
    follow,
    calf,
    blend,
    lag,
    uLines,
    shade,
    base = hem,
    relief,
    thick = 0.006,
  },
) {
  const { skirt: chart } = mageCharts(kit);
  const w = typeof width === 'function' ? width : () => width;
  const radius = (h) => {
    const t = clamp((top - h) / (top - base));
    return chart.r(at, h) + gap + flare * t ** power * (1 - flat * Math.max(0, cosd(at)) ** 2);
  };
  return plate(kit, {
    chart,
    nu,
    nv,
    uLines,
    gap,
    thick,
    crease: 60,
    zone,
    cell,
    scale,
    map: (u, v) => {
      const h = lerp(hem - tip(u), top, v);
      return [at + ((u - 0.5) * w(v)) / radius(h) / RAD, h];
    },
    flare: (u, v, ang, h) =>
      flare * clamp((top - h) / (top - base)) ** power * (1 - flat * Math.max(0, cosd(ang)) ** 2),
    ...(relief ? { relief } : {}),
    skin: skin ?? legCloth(kit, { follow, calf, blend, lag }),
    lining,
    wall: ['bottom', 'left', 'right'],
    ...(edge ? { edge } : {}),
    ...(fit ? { fit } : {}),
    ...(repeat ? { repeat } : {}),
    ...(shade ? { shade } : {}),
  });
}

// ---- small things -----------------------------------------------------------------------------

function weightsOf(kit, skin, p) {
  const own = typeof skin === 'function' ? skin(p) : skin;
  const list = Object.entries(own)
    .filter(([, w]) => w > 1e-3)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);
  const sum = list.reduce((s, [, w]) => s + w, 0);
  const joint = [0, 0, 0, 0];
  const weight = [0, 0, 0, 0];
  list.forEach(([name, w], k) => {
    joint[k] = kit.rig.index.get(name);
    weight[k] = w / sum;
  });
  return { joint, weight };
}
/** Free triangles: `tris` = [[a, b, c], ...] of Vector3, `uv(p, tri, corner)` = cell coordinates. */
export function mesh(
  kit,
  tris,
  { zone, cell = 'metal', skin, crease = 30, uv = () => [0.5, 0.5], shade = () => 1 },
) {
  const soup = new Soup();
  for (const tri of tris) {
    for (const [k, p] of tri.entries()) {
      const { joint, weight } = weightsOf(kit, skin, p);
      soup.pos.push(p.x, p.y, p.z);
      soup.nrm.push(0, 0, 1);
      soup.uv.push(...kit.atlas.at(cell, ...uv(p, tri, k)));
      soup.joint.push(...joint);
      soup.weight.push(...weight);
      soup.zone.push(zoneId(zone));
      soup.shade.push(shade(p));
    }
    soup.group.push(0);
    soup.pair.push(0);
  }
  return computeNormals(soup, crease);
}
/** Point and outward normal on a chart with `gap`. */
export function spot(chart, a, h, gap = 0) {
  const p = pointOn(chart, a, h, gap);
  const d = chart.dome ? 1.2 : 0.004;
  const du = pointOn(chart, a + 1.2, h, gap).sub(pointOn(chart, a - 1.2, h, gap));
  const dv = pointOn(chart, a, h + d, gap).sub(pointOn(chart, a, h - d, gap));
  const n = du.cross(dv).normalize();
  if (n.dot(p.clone().sub(pointOn(chart, a, h, gap - 0.02))) < 0) n.negate();
  return { p, n };
}
const basis = (n, up = new Vector3(0, 1, 0)) => {
  const y = up.clone().addScaledVector(n, -up.dot(n)).normalize();
  return { x: new Vector3().crossVectors(y, n).normalize(), y };
};
/** Hanging crystal or stone: six sides, points above and below. `r` half width, `long` m. */
export function gem(
  kit,
  {
    at,
    r = 0.012,
    long = 0.04,
    deep = 0.6,
    zone = 'gem',
    cell = 'metal',
    skin,
    sides = 6,
    drop = 0.5,
  },
) {
  const n = at.n ?? new Vector3(0, 0, 1);
  const { x, y } = basis(n);
  const c = at.p.clone().addScaledVector(n, r * deep);
  const ring = Array.from({ length: sides }, (_, k) =>
    c
      .clone()
      .addScaledVector(x, Math.cos((k / sides) * 2 * Math.PI) * r)
      .addScaledVector(n, Math.sin((k / sides) * 2 * Math.PI) * r * deep),
  );
  const top = c.clone().addScaledVector(y, long * (1 - drop));
  const low = c.clone().addScaledVector(y, -long * drop);
  const tris = [];
  for (let k = 0; k < sides; k += 1) {
    const [p, q] = [ring[k], ring[(k + 1) % sides]];
    tris.push([q, p, low], [p, q, top]);
  }
  return outward(
    mesh(kit, tris, {
      zone,
      cell,
      skin,
      crease: 5,
      uv: (p) => [0.3 + (p.x % 0.2), 0.5],
      shade: (p) => (p === top ? 1.25 : p === low ? 0.8 : 1),
    }),
    c,
    5,
  );
}
/** Turns triangles so that they face away from `c`, then the normals again. */
function outward(soup, c, crease) {
  for (let t = 0; t < soup.triangles; t += 1) {
    const [a, b, d] = [0, 1, 2].map((k) => new Vector3().fromArray(soup.pos, t * 9 + k * 3));
    const n = b.clone().sub(a).cross(d.clone().sub(a));
    if (
      n.dot(
        a
          .clone()
          .add(b)
          .add(d)
          .multiplyScalar(1 / 3)
          .sub(c),
      ) >= 0
    )
      continue;
    for (const [key, size] of [
      ['pos', 3],
      ['uv', 2],
      ['joint', 4],
      ['weight', 4],
      ['shade', 1],
    ]) {
      const i = t * 3 * size;
      for (let k = 0; k < size; k += 1)
        [soup[key][i + size + k], soup[key][i + 2 * size + k]] = [
          soup[key][i + 2 * size + k],
          soup[key][i + size + k],
        ];
    }
  }
  return computeNormals(soup, crease);
}
/** Pearl or bead: 20 triangles (8 with `rough`). */
export function pearl(kit, { p, r = 0.009, zone = 'pearl', skin, rough = false }) {
  const base = rough ? new THREE.OctahedronGeometry(r, 0) : new THREE.IcosahedronGeometry(r, 0);
  const flat = base.index ? base.toNonIndexed() : base;
  const q = flat.getAttribute('position');
  const tris = [];
  for (let i = 0; i < q.count; i += 3)
    tris.push(
      [0, 1, 2].map((k) => new Vector3(q.getX(i + k), q.getY(i + k), q.getZ(i + k)).add(p)),
    );
  return mesh(kit, tris, { zone, skin, crease: 90, shade: (v) => 1 + ((v.y - p.y) / r) * 0.18 });
}
/** Round badge: painted face (`cell`, fit) in a raised rim. */
export function disc(
  kit,
  { at, r = 0.026, high = 0.008, zone = 'paint', cell, rim = 'trim', sides = 14, skin, tall = 1 },
) {
  const { x, y } = basis(at.n);
  const ring = (k, radius, up) =>
    at.p
      .clone()
      .addScaledVector(x, Math.cos((k / sides) * 2 * Math.PI) * radius)
      .addScaledVector(y, Math.sin((k / sides) * 2 * Math.PI) * radius * tall)
      .addScaledVector(at.n, up);
  const face = [];
  const rimTris = [];
  const c = at.p.clone().addScaledVector(at.n, high * 1.05);
  for (let k = 0; k < sides; k += 1) {
    const [a0, a1] = [ring(k, r * 0.8, high * 0.8), ring(k + 1, r * 0.8, high * 0.8)];
    const [b0, b1] = [ring(k, r * 0.9, high * 1.25), ring(k + 1, r * 0.9, high * 1.25)];
    const [d0, d1] = [ring(k, r, -0.002), ring(k + 1, r, -0.002)];
    face.push([c, a0, a1]);
    rimTris.push([a0, b0, b1], [a0, b1, a1], [b0, d0, d1], [b0, d1, b1]);
  }
  const uv = (p) => {
    const d = p.clone().sub(at.p);
    return [0.5 + d.dot(x) / (r * 1.66), 0.5 + d.dot(y) / (r * tall * 1.66)];
  };
  return mesh(kit, face, { zone, cell, skin, uv, crease: 40 }).add(
    mesh(kit, rimTris, { zone: rim, skin, crease: 35 }),
  );
}
/** Cord along 3D points: `sides` 4 = 8 triangles a segment. */
export function cord(
  kit,
  {
    points,
    r = 0.005,
    sides = 4,
    zone = 'rope',
    cell = 'rope',
    skin,
    twist = 0.06,
    closed = false,
    taper = 0,
  },
) {
  const n = points.length;
  let normal = null;
  let run = 0;
  const rings = points.map((p, i) => {
    const before = closed ? points[(i + n - 1) % n] : points[Math.max(i - 1, 0)];
    const after = closed ? points[(i + 1) % n] : points[Math.min(i + 1, n - 1)];
    const dir = after.clone().sub(before).normalize();
    if (!normal) normal = new Vector3(0.3, 0.2, 1).cross(dir).normalize();
    normal.addScaledVector(dir, -normal.dot(dir)).normalize();
    const side = dir.clone().cross(normal);
    if (i > 0) run += p.distanceTo(points[i - 1]);
    const rr = r * (1 - taper * (i / (n - 1)));
    return {
      run,
      list: Array.from({ length: sides }, (_, k) =>
        p
          .clone()
          .addScaledVector(normal, Math.cos((k / sides) * 2 * Math.PI) * rr)
          .addScaledVector(side, Math.sin((k / sides) * 2 * Math.PI) * rr),
      ),
    };
  });
  const tris = [];
  const uvs = [];
  for (let i = 0; i + 1 < n + (closed ? 1 : 0); i += 1) {
    const [A, B] = [rings[i % n], rings[(i + 1) % n]];
    const v0 = (A.run / twist) % 1;
    const step = Math.min(Math.max(A.list[0].distanceTo(B.list[0]), 0.002) / twist, 1);
    const s0 = Math.min(v0, 1 - step);
    for (let k = 0; k < sides; k += 1) {
      const m = (k + 1) % sides;
      tris.push([A.list[k], A.list[m], B.list[m]], [A.list[k], B.list[m], B.list[k]]);
      const [u0, u1] = [k / sides, (k + 1) / sides];
      uvs.push(
        [
          [s0, u0],
          [s0, u1],
          [s0 + step, u1],
        ],
        [
          [s0, u0],
          [s0 + step, u1],
          [s0 + step, u0],
        ],
      );
    }
  }
  const index = new Map(tris.map((t, i) => [t, uvs[i]]));
  return mesh(kit, tris, { zone, cell, skin, crease: 80, uv: (_, tri, k) => index.get(tri)[k] });
}
/** Tassel or tied cord end: a bead and a brush of threads. */
export function tassel(kit, { p, long = 0.05, r = 0.01, zone = 'rope', skin }) {
  const tris = [];
  const sides = 6;
  const ring = (y, rr) =>
    Array.from(
      { length: sides },
      (_, k) =>
        new Vector3(
          p.x + Math.cos((k / sides) * 2 * Math.PI) * rr,
          p.y - y,
          p.z + Math.sin((k / sides) * 2 * Math.PI) * rr,
        ),
    );
  const levels = [
    ring(0, r * 0.35),
    ring(long * 0.16, r * 0.9),
    ring(long * 0.26, r * 0.55),
    ring(long, r * 1.15),
  ];
  for (let l = 0; l + 1 < levels.length; l += 1)
    for (let k = 0; k < sides; k += 1) {
      const m = (k + 1) % sides;
      tris.push(
        [levels[l][k], levels[l][m], levels[l + 1][m]],
        [levels[l][k], levels[l + 1][m], levels[l + 1][k]],
      );
    }
  return outwardTube(
    mesh(kit, tris, {
      zone,
      cell: 'fur',
      skin,
      crease: 50,
      uv: (q) => [0.5 + (q.x - p.x) * 12, clamp((p.y - q.y) / long)],
      shade: (q) => lerp(1.1, 0.8, (p.y - q.y) / long),
    }),
    p,
  );
}
function outwardTube(soup, p) {
  let sum = 0;
  for (let t = 0; t < soup.triangles; t += 1) {
    const [a, b, d] = [0, 1, 2].map((k) => new Vector3().fromArray(soup.pos, t * 9 + k * 3));
    const n = b.clone().sub(a).cross(d.clone().sub(a));
    sum += n.x * (a.x - p.x) + n.z * (a.z - p.z);
  }
  if (sum < 0) {
    for (let t = 0; t < soup.triangles; t += 1)
      for (const [key, size] of [
        ['pos', 3],
        ['uv', 2],
        ['joint', 4],
        ['weight', 4],
        ['shade', 1],
      ]) {
        const i = t * 3 * size;
        for (let k = 0; k < size; k += 1)
          [soup[key][i + size + k], soup[key][i + 2 * size + k]] = [
            soup[key][i + 2 * size + k],
            soup[key][i + size + k],
          ];
      }
  }
  return computeNormals(soup, 50);
}

/** Shoe of the pack without its gaiters, straps and buckles. `kind`: `Ranger_Feet_Boots` | `Peasant_Feet`. */
export async function shoe(
  kit,
  { zone = 'leather', triangles = 240, kind = 'Ranger_Feet_Boots' } = {},
) {
  const parts = kit.pieces(kit.leftOf(await kit.vendor(kind)));
  return kit.simplify(
    parts.find((piece) => piece.bounds().min[1] < 0.02).paint({ zone }),
    triangles,
  );
}
/** Fingers and hand of the pack as a glove (`zone`) or as bare skin (`null`: use it as `skin` of the slot). */
export async function glove(kit, zone = 'leather', triangles = 230) {
  const arms = await kit.vendor('Ranger_Arms');
  const hand = await kit.simplify(
    kit.leftOf(kit.byJoint(arms, (joint) => /^(hand|index|middle|ring|pinky|thumb)/.test(joint))),
    triangles,
  );
  return zone ? hand.paint({ zone }) : hand;
}
/** Tight sleeve of the shirt under a robe, elbow to wrist. */
export const foreSleeve = (
  kit,
  { from = 0.58, to = 0.99, zone = 'shirt', gap = 0.007, cell = 'cloth', edge, flare = 0 } = {},
) => {
  const { arm } = mageCharts(kit);
  return plate(kit, {
    chart: arm,
    closed: true,
    a: [0, 360],
    h: [arm.length * from, arm.length * to],
    nu: 8,
    nv: 3,
    gap,
    flare: (u, v) => flare * v,
    zone,
    cell,
    scale: 0.4,
    skin: armSkin(kit),
    crease: 70,
    wall: ['top'],
    ...(edge ? { edge: { top: edge } } : {}),
  });
};
export const trousers = async (
  kit,
  { zone = 'trousers', gap = 0.009, triangles = 620, whole = false } = {},
) =>
  (await kit.skinTight((joint) => /^(pelvis|thigh|calf)/.test(joint), gap, triangles, whole)).paint(
    { zone },
  );

/** One leaf (or feather, scale, torn strip) on a chart: root at (a, h), `long` in units of the chart's h downwards, `wide` m. Midrib raised, sides fall. */
export function leaf(
  kit,
  {
    chart,
    a,
    h,
    long,
    wide,
    gap = 0.02,
    lift = 0.012,
    bend = 0,
    zone = 'leaf',
    cell = 'leaf',
    skin,
    nu = 2,
    nv = 5,
    saw = 0.16,
    shape: profile,
    fold = 0.007,
    shade,
    edge,
    lining,
    thick = 0.003,
    wall = false,
    flare,
  },
) {
  const w = profile ?? ((v) => Math.sin(Math.PI * (0.13 + 0.87 * v) ** 0.8) ** 0.75);
  return plate(kit, {
    chart,
    nu,
    nv,
    gap,
    thick,
    crease: 24,
    zone,
    cell,
    fit: true,
    skin,
    wall,
    ...(edge ? { edge } : {}),
    ...(lining ? { lining } : {}),
    ...(flare ? { flare } : {}),
    map: (u, v) => {
      const hh = h - long * v;
      const k = Math.max(chart.r(a, hh) * (chart.dome ? Math.cos(hh * RAD) : 1), 0.03) * RAD;
      const teeth = 1 + saw * (Math.round(v * nv) % 2 ? 1 : -0.3);
      return [a + bend * v + ((u - 0.5) * wide * Math.max(w(v), 0) * teeth) / k, hh];
    },
    relief: (u, v) => lift * v ** 1.4 + fold * (1 - Math.abs(2 * u - 1)),
    shade: (u, v) => (shade ? shade(u, v) : 1) * lerp(0.78, 1.12, v),
  });
}
/** Spike: a cone from `p` along `d`, bent towards `bend`. */
export function spike(
  kit,
  {
    p,
    d,
    long,
    r,
    bend = new Vector3(),
    sides = 5,
    zone = 'iron',
    cell = 'stone',
    skin,
    levels = 3,
  },
) {
  const dir = d.clone().normalize();
  const x = new Vector3(0.2, 1, 0.1).cross(dir).normalize();
  const y = dir.clone().cross(x);
  const ring = (t) =>
    Array.from({ length: sides }, (_, k) =>
      p
        .clone()
        .addScaledVector(dir, long * t)
        .addScaledVector(bend, t * t)
        .addScaledVector(x, Math.cos((k / sides) * 2 * Math.PI) * r * (1 - t))
        .addScaledVector(y, Math.sin((k / sides) * 2 * Math.PI) * r * (1 - t)),
    );
  const tris = [];
  for (let l = 0; l < levels; l += 1) {
    const [A, B] = [ring(l / levels), ring((l + 1) / levels)];
    for (let k = 0; k < sides; k += 1) {
      const m = (k + 1) % sides;
      tris.push([A[k], A[m], B[k]]);
      if (l + 1 < levels) tris.push([A[m], B[m], B[k]]);
    }
  }
  return mesh(kit, tris, {
    zone,
    cell,
    skin,
    crease: 30,
    uv: (q) => [clamp(0.5 + q.clone().sub(p).dot(x) * 4), clamp(q.clone().sub(p).dot(dir) / long)],
    shade: (q) => lerp(0.75, 1.35, clamp(q.clone().sub(p).dot(dir) / long)),
  });
}
/**
 * Fur in overlapping rings with fine pointed locks (the fur of lib/ has three wide tiles a ring, too coarse for a collar). `h` = [root, tip] on the
 * chart, `teeth` a multiple of 3 locks a ring, `ragged` in units of h.
 */
export function pelt(
  kit,
  {
    chart,
    h: [from, to],
    a = [0, 360],
    teeth = 24,
    rings = 2,
    puff = 0.022,
    gap = 0.014,
    zone = 'fur',
    cell = 'down',
    skin = 'near',
    ragged: rag = 0.024,
    tip = 1.12,
    root = 0.76,
    nv = 2,
    lift = 0.35,
    sway = 0.45,
  },
) {
  const out = new Soup();
  const down = to > from ? 1 : -1;
  const closed = a[1] - a[0] >= 360;
  for (let r = 0; r < rings; r += 1) {
    const start = lerp(from, to, (r * 0.72) / rings);
    const end = lerp(from, to, rings === 1 ? 1 : 0.6 + (0.4 * r) / (rings - 1));
    // Every lock has its own length, width and lean, else fur reads as feathers.
    const long = Array.from({ length: teeth }, () => 0.35 + 1.15 * kit.random() ** 1.3);
    const lean = Array.from({ length: teeth }, () => (kit.random() - 0.5) * 2 * sway);
    const phase = r % 2 ? 0.5 : 0;
    const at = (u) => {
      const x = u * teeth + phase;
      const k = Math.floor(x + 1e-6);
      return { k: k % teeth, t: 1 - Math.abs(2 * (x - k) - 1) };
    };
    const lock = (u) => {
      const { k, t } = at(u);
      return rag * long[k] * t;
    };
    out.add(
      plate(kit, {
        chart,
        closed,
        a,
        uLines: Array.from({ length: teeth * 2 - 1 }, (_, i) => (i + 1) / (teeth * 2)),
        nv,
        gap: gap + (rings - 1 - r) * 0.004,
        map: (u, v) => {
          const { k, t } = at(u);
          return [
            lerp(a[0], a[1], u) + ((a[1] - a[0]) / teeth) * lean[k] * t * v * v,
            lerp(start, end + down * (lock(u) - rag * 0.35), v),
          ];
        },
        relief: (u, v) =>
          puff *
          (Math.sin(Math.PI * Math.min(v * 0.72 + 0.14, 1)) * 0.85 + lift * v * (lock(u) / rag)),
        zone,
        cell,
        repeat: [Math.max(1, Math.round(teeth / 12)), 1],
        crease: 80,
        wall: false,
        skin,
        shade: (u, v) => lerp(root, tip, v ** 0.8) * (0.93 + 0.14 * (lock(u) / rag)),
      }),
    );
  }
  return out;
}
/** Torn edge: `ragged(12, 0.05, seed)` = metres (or degrees) to add to a hem, function of the angle; pair it with `raggedLines`. */
export const ragged = (count, depth, seed = 1) => {
  const n = Math.round(count);
  const rnd = (i) =>
    Math.abs(Math.sin((((i % (n * 2)) + n * 2) % (n * 2)) * 127.1 + seed * 311.7) * 43758.5453) % 1;
  return (ang) => {
    const x = ((((ang % 360) + 360) % 360) / 360) * n * 2;
    const i = Math.floor(x);
    const at = (k) => (k % 2 ? 0.55 + 0.45 * rnd(k) : 0.3 * rnd(k));
    return depth * lerp(at(i), at(i + 1), x - i);
  };
};
/** Net of cords on a chart: rhombs, `n` around, `rows` high between the heights `h`; `low` = extra sag of the lowest knots. */
export function net(
  kit,
  {
    chart,
    n = 14,
    rows = 2,
    h: [from, to],
    a = [0, 360],
    r = 0.0035,
    sides = 3,
    gap = 0.03,
    skin,
    zone = 'rope',
    dip = () => 0,
    knots = false,
  },
) {
  const out = new Soup();
  const closed = a[1] - a[0] >= 360;
  const P = (i, j) =>
    spot(
      chart,
      lerp(a[0], a[1], (i + (j % 2) / 2) / n),
      lerp(from, to, j / rows) - dip(lerp(a[0], a[1], (i + (j % 2) / 2) / n)) * (1 - j / rows),
      gap,
    ).p;
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const p = P(i, j);
      const q = j % 2 ? [P(i, j + 1), P(i + 1, j + 1)] : [P(i - 1, j + 1), P(i, j + 1)];
      for (const [k, e] of q.entries()) {
        if (
          !closed &&
          ((i === 0 && k === 0 && j % 2 === 0) || (i === n - 1 && k === 1 && j % 2 === 1))
        )
          continue;
        out.add(cord(kit, { points: [p, e], r, sides, zone, skin }));
      }
      if (knots) out.add(pearl(kit, { p, r: r * 2, zone, skin, rough: true }));
    }
  }
  out.lowest = Array.from({ length: n }, (_, i) => P(i, 0));
  return out;
}

export { clamp, curve, lerp, plate, pointOn, shape, smooth, tent, Soup, Vector3 };
