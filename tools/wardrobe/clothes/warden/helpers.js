/**
 * Building blocks of the warden's families on top of lib/: emblems cut out of plates, tubes (horns, ropes, spikes), leaves,
 * fins, and the parts of a suit of armour with sizes that ridge has proven on both bodies. A family overrides what makes it
 * different: every function takes the fields of `plate` in its options.
 */
import { lock } from '../../lib/lock.js';
import { backCloth, legCloth } from '../../lib/cloth.js';
import { THREE } from '../../lib/env.js';
import { computeNormals, Soup, zoneId } from '../../lib/geo.js';
import {
  clamp,
  curve,
  furBand,
  lerp,
  plate,
  pointOn,
  shape,
  smooth,
  strap,
  tent,
} from '../../lib/plate.js';

export {
  backCloth,
  clamp,
  curve,
  furBand,
  legCloth,
  lerp,
  plate,
  pointOn,
  shape,
  smooth,
  Soup,
  strap,
  tent,
};
export const { Vector3 } = THREE;
const RAD = Math.PI / 180;
export const cos = (a) => Math.cos(a * RAD);
export const sin = (a) => Math.sin(a * RAD);

// ---- weights and free meshes --------------------------------------------------------------------

function weights(kit, skin, p, u, v, tree) {
  const plain = typeof skin === 'function' ? skin(p, u, v) : skin;
  let mix;
  if (plain === 'near' || plain?.near) {
    const own = tree ?? kit.trees.torso;
    const hit = own.closest(p.x, p.y, p.z);
    mix = new Map();
    for (let c = 0; c < 3; c += 1) {
      for (let k = 0; k < 4; k += 1) {
        const at = (hit.tri * 3 + c) * 4 + k;
        const w = own.soup.weight[at] * hit.b[c];
        if (w > 0) mix.set(own.soup.joint[at], (mix.get(own.soup.joint[at]) ?? 0) + w);
      }
    }
  } else {
    mix = new Map(Object.entries(plain).map(([name, w]) => [kit.rig.index.get(name), w]));
  }
  const list = [...mix]
    .filter(([j, w]) => j !== undefined && w > 1e-4)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);
  const sum = list.reduce((s, [, w]) => s + w, 0);
  const joint = [0, 0, 0, 0];
  const weight = [0, 0, 0, 0];
  list.forEach(([j, w], k) => {
    joint[k] = j;
    weight[k] = w / sum;
  });
  return { joint, weight };
}

/** Triangles of vertices `{ p, uv, joint, weight, s }` into one soup. */
function pour(faces, { zone, crease = 38, group = () => 0 }) {
  const soup = new Soup();
  lock.batch += 1;
  const name = `w${lock.batch}`;
  faces.forEach((face, f) => {
    const [x, y, z] = face;
    if (y.p.clone().sub(x.p).cross(z.p.clone().sub(x.p)).lengthSq() < 1e-16) return;
    for (const c of face) {
      soup.pos.push(c.p.x, c.p.y, c.p.z);
      soup.nrm.push(0, 0, 1);
      soup.uv.push(...c.uv);
      soup.joint.push(...c.joint);
      soup.weight.push(...c.weight);
      soup.zone.push(zoneId(c.zone ?? zone));
      soup.shade.push(c.s ?? 1);
    }
    soup.group.push(group(f));
    soup.pair.push(0);
    soup.tag.push(`${name}.${f}`);
    soup.cut.push(0);
  });
  return computeNormals(soup, crease);
}

/**
 * A free sheet `at(u, v) => Vector3` of nu x nv quads. `out(p, u, v)` = roughly outward (default: away from the middle),
 * `two: true` draws the other side as well (`backZone`), `tile` = how often the cell repeats along v (nv must be a multiple).
 */
export function sheet(
  kit,
  {
    at,
    nu = 6,
    nv = 4,
    closed = false,
    out,
    two = false,
    backZone,
    zone = 'steel',
    cell = 'steel',
    uv,
    tile = 1,
    crease = 38,
    shade,
    skin = 'near',
    tree,
    uLines,
    vLines,
  },
) {
  const us = uLines ?? Array.from({ length: nu + 1 }, (_, i) => i / nu);
  const vs = vLines ?? Array.from({ length: nv + 1 }, (_, j) => j / nv);
  const verts = vs.map((v) =>
    us.map((u) => {
      const p = at(closed && u === 1 ? 0 : u, v);
      return { p, u, v, s: shade ? shade(u, v) : 1, ...weights(kit, skin, p, u, v, tree) };
    }),
  );
  const middle = new Vector3();
  for (const row of verts)
    for (const x of row) middle.addScaledVector(x.p, 1 / (us.length * vs.length));
  let sum = 0;
  for (let j = 0; j + 1 < vs.length; j += 1) {
    for (let i = 0; i + 1 < us.length; i += 1) {
      const [a, b, c] = [verts[j][i], verts[j][i + 1], verts[j + 1][i + 1]];
      const n = b.p.clone().sub(a.p).cross(c.p.clone().sub(a.p));
      sum += n.dot(out ? out(a.p, a.u, a.v) : a.p.clone().sub(middle));
    }
  }
  const mapUv = uv ?? ((u, v) => [u, v]);
  const faces = [];
  const back = [];
  for (let j = 0; j + 1 < vs.length; j += 1) {
    const row = Math.floor(((vs[j] + vs[j + 1]) / 2) * tile);
    for (let i = 0; i + 1 < us.length; i += 1) {
      const midU = (us[i] + us[i + 1]) / 2;
      const q = [verts[j][i], verts[j][i + 1], verts[j + 1][i + 1], verts[j + 1][i]].map((x) => ({
        ...x,
        uv: kit.atlas.at(cell, ...mapUv(x.u, clamp(x.v * tile - row), midU)),
      }));
      const order =
        sum >= 0
          ? [
              [0, 1, 2],
              [0, 2, 3],
            ]
          : [
              [0, 2, 1],
              [0, 3, 2],
            ];
      for (const tri of order) {
        faces.push(tri.map((k) => q[k]));
        if (two)
          back.push(
            [tri[0], tri[2], tri[1]].map((k) => ({
              ...q[k],
              zone: backZone ?? zone,
              s: q[k].s * (backZone ? 0.7 : 1),
            })),
          );
      }
    }
  }
  return pour([...faces, ...back], { zone, crease, group: (f) => (f < faces.length ? 0 : 1) });
}

/** A tube along `path(t) => Vector3` with radius `r(t)`: horns, spikes, ropes, straps of a cape. `squash` = flat side. */
export function tube(
  kit,
  { path, r, sides = 6, segs = 6, up = new Vector3(0, 1, 0), squash = 1, ...rest },
) {
  const radius = typeof r === 'function' ? r : () => r;
  const frame = (t) => {
    const p = path(t);
    const dir = path(Math.min(t + 0.02, 1))
      .sub(path(Math.max(t - 0.02, 0)))
      .normalize();
    const x = new Vector3().crossVectors(up, dir);
    if (x.lengthSq() < 1e-4) x.set(1, 0, 0);
    x.normalize();
    return { p, x, y: new Vector3().crossVectors(dir, x) };
  };
  return sheet(kit, {
    nu: sides,
    nv: segs,
    closed: true,
    at: (u, v) => {
      const f = frame(v);
      return f.p
        .clone()
        .addScaledVector(f.x, Math.cos(u * 2 * Math.PI) * radius(v))
        .addScaledVector(f.y, Math.sin(u * 2 * Math.PI) * radius(v) * squash);
    },
    out: (p, u, v) => p.clone().sub(frame(v).p),
    crease: 70,
    ...rest,
  });
}
/** Smooth curve through points (Catmull-Rom). */
export const through = (points) => {
  const c = new THREE.CatmullRomCurve3(points.map((p) => (p.isVector3 ? p : new Vector3(...p))));
  return (t) => c.getPoint(clamp(t));
};
/** Path on a chart: [[angle, h, extra], ...]. */
export const onChart = (chart, points) =>
  through(points.map(([a, h, extra = 0]) => pointOn(chart, a, h, extra)));

/** A round pearl or stud ball. */
export function ball(
  kit,
  p,
  r,
  { zone = 'pearl', cell = 'trim', skin, sides = 6, segs = 4, tree } = {},
) {
  return sheet(kit, {
    nu: sides,
    nv: segs,
    closed: true,
    zone,
    cell,
    skin,
    tree,
    crease: 80,
    uv: () => [0.5, 0.5],
    shade: (u, v) => 0.75 + 0.45 * v,
    at: (u, v) =>
      new Vector3(
        Math.cos(u * 2 * Math.PI) * Math.sin(v * Math.PI) * r,
        -Math.cos(v * Math.PI) * r,
        Math.sin(u * 2 * Math.PI) * Math.sin(v * Math.PI) * r,
      ).add(p),
  });
}

// ---- emblems ------------------------------------------------------------------------------------

/** Outline and holes -> triangles no edge of which is longer than `max`; `border` = the edges of the rim. */
function cutShape({ outline, holes = [], size = 1, turn = 0, max = 0.03 }) {
  const spin = (list) =>
    list.map(
      ([x, y]) =>
        new THREE.Vector2(
          (x * cos(turn) - y * sin(turn)) * size,
          (x * sin(turn) + y * cos(turn)) * size,
        ),
    );
  const contour = spin(outline);
  const inner = holes.map(spin);
  if (THREE.ShapeUtils.isClockWise(contour)) contour.reverse();
  for (const h of inner) if (!THREE.ShapeUtils.isClockWise(h)) h.reverse();
  let tris = THREE.ShapeUtils.triangulateShape(contour, inner);
  const pts = [contour, ...inner].flat().map((p) => ({ x: p.x, y: p.y }));
  const key = (i, j) => (i < j ? `${i},${j}` : `${j},${i}`);
  let border = new Set();
  let start = 0;
  for (const loop of [contour, ...inner]) {
    loop.forEach((_, i) => border.add(key(start + i, start + ((i + 1) % loop.length))));
    start += loop.length;
  }
  // Long edges are halved until the shape can follow the curve of the plate.
  for (let round = 0; round < 6; round += 1) {
    const mid = new Map();
    const need = (i, j) => Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) > max;
    const middle = (i, j) => {
      const k = key(i, j);
      if (!mid.has(k)) {
        pts.push({ x: (pts[i].x + pts[j].x) / 2, y: (pts[i].y + pts[j].y) / 2 });
        mid.set(k, pts.length - 1);
        if (border.has(k)) {
          border.delete(k);
          border.add(key(i, pts.length - 1));
          border.add(key(j, pts.length - 1));
        }
      }
      return mid.get(k);
    };
    const next = [];
    const marks = tris.map(([a, b, c]) => [need(a, b), need(b, c), need(c, a)]);
    if (!marks.flat().some(Boolean)) break;
    tris.forEach(([a, b, c], t) => {
      // Rotate so that the marked edges come first.
      const [ab, bc, ca] = marks[t];
      const n = ab + bc + ca;
      if (n === 0) next.push([a, b, c]);
      else if (n === 3) {
        const [x, y, z] = [middle(a, b), middle(b, c), middle(c, a)];
        next.push([a, x, z], [x, b, y], [z, y, c], [x, y, z]);
      } else {
        let [p, q, r] = [a, b, c];
        if (n === 1) {
          if (bc) [p, q, r] = [b, c, a];
          else if (ca) [p, q, r] = [c, a, b];
          const x = middle(p, q);
          next.push([p, x, r], [x, q, r]);
        } else {
          // The unmarked edge is r-p.
          if (!ab) [p, q, r] = [b, c, a];
          else if (!bc) [p, q, r] = [c, a, b];
          const [x, y] = [middle(p, q), middle(q, r)];
          next.push([x, q, y], [p, x, y], [p, y, r]);
        }
      }
    });
    tris = next;
  }
  return { pts, tris, border };
}
/**
 * A flat shape cut out and laid on a chart: `outline` = [[x, y], ...] in metres around `at` = [angle, height or elevation],
 * x to the figure's left when seen from outside is mirrored (x grows with the angle). `high` m thick, bevelled to the rim.
 */
export function emblem(
  kit,
  {
    chart,
    at: [a0, h0] = [0, 0],
    outline,
    holes = [],
    size = 1,
    turn = 0,
    gap = 0.02,
    high = 0.007,
    rim = 0.45,
    max = 0.03,
    follow,
    on,
    zone = 'gold',
    cell = 'trim',
    scale = 0.2,
    crease = 24,
    skin = 'near',
    shade,
  },
) {
  const { pts, tris, border } = cutShape({ outline, holes, size, turn, max });
  // `on` = the plate it lies on (a soup): the emblem is dropped onto its real surface, `gap` counts from there.
  const ground = on && kit.vendorTree(on);
  const edgeIds = new Set([...border].flatMap((k) => k.split(',').map(Number)));
  const reach = (h) => {
    const p = pointOn(chart, a0, h, 0.16);
    const d = pointOn(chart, a0, h, 1).sub(pointOn(chart, a0, h, 0));
    const hit = ground.ray(p.x, p.y, p.z, -d.x, -d.y, -d.z, 0.2);
    return chart.r(a0, h) + (hit ? 0.16 - hit.t : 0.02);
  };
  const place = ({ x, y }, lift) => {
    let a;
    let h;
    if (chart.dome) {
      h = h0 + y / (chart.r(a0, h0) * RAD);
      a = a0 + x / Math.max(chart.r(a0, h) * cos(Math.min(h, 80)) * RAD, 1e-3);
    } else {
      h = h0 + y;
      // The plate stands further out than the body: the shape keeps its width.
      a = a0 + x / ((ground ? Math.max(reach(h), 0.03) : chart.r(a0, h)) * RAD);
    }
    if (ground) {
      const inner = pointOn(chart, a, h, 0);
      const dir = pointOn(chart, a, h, 1).sub(inner);
      const from = inner.clone().addScaledVector(dir, 0.16);
      const hit = ground.ray(from.x, from.y, from.z, -dir.x, -dir.y, -dir.z, 0.2);
      if (hit) return inner.addScaledVector(dir, 0.16 - hit.t + gap + lift);
    }
    return pointOn(chart, a, h, (on ? 0.02 : 0) + gap + (follow ? follow(a, h, x, y) : 0) + lift);
  };
  const vert = (i, lift, s) => {
    const p = place(pts[i], lift);
    return {
      p,
      s: s * (shade ? shade(pts[i].x, pts[i].y) : 1),
      uv: kit.atlas.at(cell, 0.5 + pts[i].x / scale, 0.5 + pts[i].y / scale),
      ...(ground ? weights(kit, 'near', p, 0, 0, ground) : weights(kit, skin, p, 0, 0, chart.tree)),
    };
  };
  const face = [];
  for (const tri of tris) face.push(tri.map((i) => vert(i, edgeIds.has(i) ? high * rim : high, 1)));
  // Outward winding: contour counter-clockwise in (x = angle, y = height) looks inwards or outwards depending on the frame.
  const [q0, q1, q2] = face[0].map((x) => x.p);
  const outward = q0
    .clone()
    .sub(chart.frame.o)
    .addScaledVector(
      chart.frame.up,
      chart.dome ? 0 : -q0.clone().sub(chart.frame.o).dot(chart.frame.up),
    );
  const flip = q1.clone().sub(q0).cross(q2.clone().sub(q0)).dot(outward) < 0;
  if (flip) for (const f of face) f.reverse();
  const wall = [];
  const seen = new Map();
  for (const [a, b, c] of tris)
    for (const [i, j] of [
      [a, b],
      [b, c],
      [c, a],
    ])
      seen.set(`${i},${j}`, true);
  for (const k of border) {
    let [i, j] = k.split(',').map(Number);
    if (!seen.has(`${i},${j}`)) [i, j] = [j, i];
    const quad = [
      vert(j, high * rim, 0.85),
      vert(i, high * rim, 0.85),
      vert(i, -0.003, 0.6),
      vert(j, -0.003, 0.6),
    ];
    for (const t of [
      [0, 1, 2],
      [0, 2, 3],
    ])
      wall.push((flip ? [...t].reverse() : t).map((n) => quad[n]));
  }
  return pour([...face, ...wall], { zone, crease, group: (f) => (f < face.length ? 0 : 1) });
}
/** Mirrors a half outline (x >= 0, from the bottom to the top) to a full one. */
export const both2 = (half) => [
  ...half,
  ...half
    .filter(([x]) => x > 1e-6)
    .reverse()
    .map(([x, y]) => [-x, y]),
];
export const ringOf = (n, r = 1) =>
  Array.from({ length: n }, (_, i) => [
    Math.sin((i / n) * 2 * Math.PI) * r,
    Math.cos((i / n) * 2 * Math.PI) * r,
  ]);

/**
 * A fin that stands in the middle plane: `outline` = [[z, y], ...] in metres (author space), sharp rim, `thick` m in the middle.
 * `at(z, y, x) => Vector3` puts it elsewhere. Both sides are drawn.
 */
export function fin(
  kit,
  {
    outline,
    holes = [],
    thick = 0.008,
    max = 0.04,
    zone = 'gold',
    cell = 'trim',
    scale = 0.25,
    crease = 28,
    skin = HEAD,
    at = (z, y, x) => new Vector3(x, y, z),
    side = new Vector3(1, 0, 0),
    shade,
    ribs,
  },
) {
  const { pts, tris, border } = cutShape({ outline, holes, max });
  const rim = new Set([...border].flatMap((k) => k.split(',').map(Number)));
  const faces = [];
  for (const sign of [1, -1]) {
    const vert = (i) => {
      const { x: z, y } = pts[i];
      const p = at(z, y, sign * (rim.has(i) ? 0.0012 : thick * (ribs ? ribs(z, y) : 1)));
      return {
        p,
        s: shade ? shade(z, y) : rim.has(i) ? 1.12 : 0.92,
        uv: kit.atlas.at(cell, 0.5 + z / scale, 0.5 + (y - pts[0].y) / scale),
        ...weights(kit, skin, p, 0, 0),
      };
    };
    for (const tri of tris) {
      const f = tri.map(vert);
      const n = f[1].p.clone().sub(f[0].p).cross(f[2].p.clone().sub(f[0].p));
      if (n.dot(side) * sign < 0) f.reverse();
      faces.push(f);
    }
  }
  return pour(faces, { zone, crease, group: (f) => (f < faces.length / 2 ? 0 : 1) });
}
/** Closed smooth outline through control points; a point with a third value `true` stays sharp. */
export function smoothOutline(points, step = 3) {
  const n = points.length;
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const p0 = points[(i + n - 1) % n],
      p1 = points[i],
      p2 = points[(i + 1) % n],
      p3 = points[(i + 2) % n];
    const t1 = p1[2] ? [0, 0] : [(p2[0] - p0[0]) / 2, (p2[1] - p0[1]) / 2];
    const t2 = p2[2] ? [0, 0] : [(p3[0] - p1[0]) / 2, (p3[1] - p1[1]) / 2];
    for (let k = 0; k < step; k += 1) {
      const t = k / step,
        t_2 = t * t,
        t_3 = t_2 * t;
      out.push(
        [0, 1].map(
          (c) =>
            (2 * t_3 - 3 * t_2 + 1) * p1[c] +
            (t_3 - 2 * t_2 + t) * t1[c] +
            (-2 * t_3 + 3 * t_2) * p2[c] +
            (t_3 - t_2) * t2[c],
        ),
      );
    }
  }
  return out;
}

// ---- leaves -------------------------------------------------------------------------------------

/**
 * One leaf on a chart: root at [a, h], pointing down (`turn` degrees to the left), `long`, `wide` m, its tip lifted. 10 triangles.
 */
export function leaf(
  kit,
  {
    chart,
    a,
    h,
    long = 0.12,
    wide = 0.075,
    turn = 0,
    gap = 0.012,
    lift = 0.02,
    bend = 0.012,
    zone = 'leaf',
    cell = 'leaf',
    skin = 'near',
    down = -1,
    s = 1,
  },
) {
  const rows = [
    [0, 0.12],
    [0.3, 0.86],
    [0.55, 1],
    [0.8, 0.55],
    [1, 0],
  ];
  const put = (x, y, up) => {
    // x across, y along the leaf (m) -> chart
    const dx = x * cos(turn) + y * sin(turn);
    const dy = -x * sin(turn) + y * cos(turn);
    const hh = chart.dome ? h + (down * dy) / (chart.r(a, h) * RAD) : h + down * dy;
    const rr = chart.dome ? chart.r(a, hh) * Math.max(cos(hh), 0.25) : chart.r(a, hh);
    return pointOn(chart, a + dx / (rr * RAD), hh, gap + up);
  };
  return sheet(kit, {
    uLines: [0, 0.5, 1],
    vLines: rows.map(([t]) => t),
    zone,
    cell,
    crease: 60,
    tree: chart.tree,
    skin,
    at: (u, v) => {
      const w = rows.find(([t]) => t === v)[1] * wide * 0.5;
      const side = (u - 0.5) * 2;
      return put(
        side * w,
        v * long,
        lift * v ** 1.4 + bend * (1 - Math.abs(side)) * Math.sin(Math.PI * Math.min(v + 0.15, 1)),
      );
    },
    uv: (u, v) => [0.5 + (u - 0.5) * (rows.find(([t]) => t === v)?.[1] ?? 1), v],
    out: (p) =>
      p
        .clone()
        .sub(chart.frame.o)
        .addScaledVector(
          chart.frame.up,
          chart.dome ? 0 : -p.clone().sub(chart.frame.o).dot(chart.frame.up),
        ),
    shade: (u, v) => s * lerp(0.72, 1.12, v),
  });
}

// ---- suit of armour, sizes proven by ridge ------------------------------------------------------

const keelOf =
  (depth, power = 1.6) =>
  (u) =>
    depth * (1 - Math.abs(2 * u - 1)) ** power;
const SIDE = [
  [0, 88],
  [0.35, 90],
  [0.62, 73],
  [1, 50],
];

/** The torso a little fuller at the chest: plates stand off it. */
export const cuirassChart = (kit) =>
  shape(kit.charts.torso, (r, a, h) => r + 0.004 * smooth(kit.y.waist, kit.y.chest, h));

/** Relief of the breastplate that other plates and emblems lie on. */
const breastRelief =
  ({ keel = 0.02, power = 1.6, swell = 0 } = {}) =>
  (u, v) =>
    keelOf(keel, power)(u) * smooth(-0.1, 0.5, v) * (1 - 0.75 * smooth(0.72, 1, v)) +
    swell * Math.exp(-(((v - 0.6) / 0.24) ** 2)) * (1 - Math.abs(2 * u - 1) ** 4);

export function breast(
  kit,
  {
    keel = 0.02,
    power,
    swell = 0,
    side = SIDE,
    low,
    top,
    drop = 0.03,
    neckDrop = 0.062,
    ends = 0,
    edge,
    ...o
  } = {},
) {
  const { y } = kit;
  const s = curve(side);
  const neck = curve([
    [0, -ends],
    [0.22, -0.002],
    [0.5, -neckDrop],
    [0.78, -0.002],
    [1, -ends],
  ]);
  const lowAt = low ?? y.waist - 0.035;
  const topAt = top ?? y.shoulder + 0.03;
  const e = edge ?? { w: 0.011, h: 0.004 };
  return plate(kit, {
    chart: cuirassChart(kit),
    a: [(v) => -s(v), s],
    h: [(u) => lowAt - drop * tent(u), (u) => topAt + neck(u)],
    nu: 10,
    nv: 6,
    gap: 0.018,
    relief: breastRelief({ keel, power, swell }),
    thick: 0.01,
    crease: 34,
    zone: 'steel',
    cell: 'steel',
    scale: 0.42,
    skin: { near: true, stiff: 0.55 },
    edge: { left: e, right: e },
    wall: ['left', 'right'],
    ...o,
  });
}
export function backplate(kit, { keel = 0.012, side = SIDE, low, top, edge, ...o } = {}) {
  const { y } = kit;
  const s = curve(side);
  const e = edge ?? { w: 0.01, h: 0.004 };
  return plate(kit, {
    chart: cuirassChart(kit),
    a: [(v) => 180 - s(v) - 4, (v) => 180 + s(v) + 4],
    h: [low ?? y.belly - 0.055, (u) => (top ?? y.shoulder + 0.042) - 0.02 * tent(u)],
    nu: 8,
    nv: 4,
    gap: 0.013,
    relief: (u, v) => keelOf(keel)(u) * smooth(0, 0.4, v),
    thick: 0.009,
    crease: 34,
    zone: 'steel',
    cell: 'steel',
    scale: 0.42,
    edge: { left: e, right: e },
    wall: ['left', 'right'],
    skin: { near: true, stiff: 0.5 },
    ...o,
  });
}
/** Lames under the breastplate (front) and the back plate. */
export function lames(
  kit,
  {
    count = 3,
    from,
    to,
    half = 78,
    drop = 0.05,
    high = 0.067,
    gap = 0.026,
    step = 0.004,
    keel = 0.02,
    back = false,
    uLines = [0.14, 0.32, 0.5, 0.68, 0.86],
    ...o
  } = {},
) {
  const { y } = kit;
  const out = new Soup();
  const a0 = from ?? (back ? y.belly - 0.035 : y.belly - 0.005);
  const a1 = to ?? (back ? y.belly - 0.09 : y.waist - 0.045);
  for (let k = 0; k < count; k += 1) {
    const at = lerp(a0, a1, count > 1 ? k / (count - 1) : 0);
    const c = back ? 180 : 0;
    out.add(
      plate(kit, {
        chart: cuirassChart(kit),
        a: [c - half - k * 3, c + half + k * 3],
        h: [(u) => at - high + 0.012 - drop * tent(u), (u) => at + 0.012 - drop * tent(u)],
        uLines,
        nv: 1,
        gap: gap - k * step,
        relief: (u, v) => keelOf(keel)(u) + 0.008 * (1 - v),
        thick: 0.008,
        bevel: 0.004,
        crease: 25,
        zone: 'steel',
        cell: 'steel',
        scale: 0.4,
        shade: (u, v) => lerp(1.12, 0.8, v),
        skin: { near: true, stiff: back ? 0.3 : 0.35 },
        wall: ['bottom', 'left', 'right'],
        ...o,
      }),
    );
  }
  return out;
}
/** The two charts around the neck: `collar` (close) and `yoke` (over the collar bones). */
export function neckCharts(kit) {
  const { charts, y } = kit;
  const bones = kit.field(kit.trees.torso, kit.frames.neck, {
    h: [y.neck - 0.17, y.neck + 0.07],
    reach: 0.26,
    nh: 32,
    rounds: 5,
  });
  const yoke = shape(charts.neck, (r, a, h) => {
    const front = Math.max(0, cos(a));
    return Math.max(
      r + 0.036 + 0.8 * Math.max(0, y.neck - 0.02 - h),
      Math.min(bones.r(a, h), lerp(0.165, 0.21, front)) + lerp(0.014, 0.03, front),
    );
  });
  /** Close to the collar bones and the neck, for cloth. */
  const close = shape(charts.neck, (r, a, h) =>
    Math.max(r, Math.min(bones.r(a, h), lerp(0.17, 0.2, Math.max(0, cos(a))))),
  );
  return { collar: charts.neck, yoke, close };
}
/** Standing collar and the yoke under it. `false` for one of them leaves it out. */
export function gorget(
  kit,
  { ring = {}, yoke = {}, ringUp = 0.022, yokeLow = 0.045, yokeDrop = 0.065 } = {},
) {
  const { y } = kit;
  const c = neckCharts(kit);
  const out = new Soup();
  if (ring)
    out.add(
      plate(kit, {
        chart: c.collar,
        closed: true,
        a: [0, 360],
        h: [y.neck - 0.035, (u) => y.neck + ringUp + 0.014 * Math.cos((u - 0.5) * 2 * Math.PI)],
        nu: 14,
        nv: 1,
        gap: 0.012,
        flare: (u, v) => 0.03 * (1 - v) ** 2 + 0.006 * v,
        thick: 0.007,
        zone: 'steel',
        cell: 'steel',
        edge: { top: { w: 0.009, h: 0.0035 } },
        skin: { spine_03: 0.55, neck_01: 0.45 },
        lining: 'lining',
        wall: ['top'],
        ...ring,
      }),
    );
  if (yoke)
    out.add(
      plate(kit, {
        chart: c.yoke,
        closed: true,
        a: [0, 360],
        h: [
          (u) => y.neck - yokeLow - yokeDrop * Math.abs(Math.cos(u * 2 * Math.PI)) ** 1.3,
          y.neck - 0.002,
        ],
        nu: 18,
        nv: 3,
        gap: 0.004,
        thick: 0.007,
        zone: 'steel',
        cell: 'steel',
        edge: { bottom: { w: 0.013, h: 0.006, step: true } },
        skin: { spine_03: 0.9, neck_01: 0.1 },
        wall: ['bottom', 'top'],
        ...yoke,
      }),
    );
  return out;
}
/** Shoulder ellipsoid (left). `size` = factor on top of the body's. */
export function shoulderChart(kit, { size = 1, out = 0.012, up = 0, fwd = 0.006 } = {}) {
  const s = kit.at('upperarm_l');
  const b = kit.big * size;
  return kit.dome([s.x + out * b, s.y - 0.03 + up, s.z + fwd], {
    x: 0.098 * b,
    up: 0.1 * b,
    down: 0.16 * b,
    front: 0.112 * b,
    back: 0.105 * b,
  });
}
const SLABS = [
  { e: [22, 90], a: [-38, 218], gap: 0.03, out: 0.016, arm: 0.5 },
  { e: [-6, 34], a: [-24, 204], gap: 0.021, out: 0.02, arm: 0.66 },
  { e: [-32, 6], a: [-14, 194], gap: 0.013, out: 0.02, arm: 0.8 },
  { e: [-54, -20], a: [-6, 186], gap: 0.006, out: 0.018, arm: 0.92 },
];
const armSkin = (arm) => ({
  clavicle_l: (1 - arm) * 0.8,
  spine_03: (1 - arm) * 0.2,
  upperarm_l: arm,
});
/** Lames of a pauldron (left). `slabs` as SLABS, each may carry its own plate fields in `plate`. */
export function pauldron(
  kit,
  {
    chart,
    slabs = SLABS,
    ridge = 0.017,
    power = 1.25,
    point = 11,
    edge = { w: 0.011, h: 0.004 },
    ...o
  } = {},
) {
  const c = chart ?? shoulderChart(kit);
  const crest = (u) => (1 - Math.abs(2 * u - 1)) ** power;
  const out = new Soup();
  slabs.forEach(({ e, a, gap, out: lift, arm, plate: own = {} }, k) => {
    out.add(
      plate(kit, {
        chart: c,
        a,
        h: [
          (u) => e[0] - point * crest(u) + 9 * (1 - tent(u)),
          (u) => e[1] - (k === 0 ? 0 : 6 * crest(u)),
        ],
        uLines: k === 0 ? [0.12, 0.25, 0.4, 0.5, 0.6, 0.75, 0.88] : [0.16, 0.36, 0.5, 0.64, 0.84],
        nv: k === 0 ? 3 : 1,
        gap,
        relief: (u, v) =>
          ridge * crest(u) * (1 - 0.6 * v) +
          lift * (1 - v) ** 1.5 -
          (k === 0 ? 0.014 * smooth(0.6, 1, v) : 0),
        thick: 0.009,
        crease: 30,
        zone: 'steel',
        cell: 'steel',
        scale: 0.32,
        shade: (u, v) => lerp(1.1, 0.88, v),
        edge: { bottom: edge },
        skin: armSkin(arm),
        lining: k === 0 || k === slabs.length - 1 ? 'lining' : undefined,
        wall: ['bottom', 'left', 'right'],
        ...o,
        ...own,
      }),
    );
  });
  return out;
}
/** Sleeve of mail or cloth on the upper arm (left), `to` = share of the arm. */
export const sleeve = (kit, { to = 1.05, from = 0.035, ...o } = {}) =>
  plate(kit, {
    chart: kit.charts.upperarm,
    closed: true,
    a: [0, 360],
    h: [from, kit.len.upperarm * to],
    nu: 10,
    nv: 3,
    gap: 0.011,
    flare: (u, v) => 0.004 * v,
    thick: 0.007,
    zone: 'mail',
    cell: 'mail',
    repeat: [2, 1],
    skin: 'near',
    wall: ['top'],
    ...o,
  });
export function elbow(kit, o = {}) {
  const e = kit.at('lowerarm_l');
  return plate(kit, {
    chart: kit.dome([e.x, e.y, e.z], { x: 0.05, up: 0.056, down: 0.056, front: 0.05, back: 0.056 }),
    a: [60, 235],
    h: [-50, 50],
    uLines: [0.25, 0.5, 0.75],
    nv: 2,
    gap: 0.003,
    relief: (u, v) => 0.018 * tent(u) * tent(v),
    thick: 0.007,
    crease: 28,
    zone: 'steel',
    cell: 'steel',
    edge: { top: { w: 0.008, h: 0.003 }, bottom: { w: 0.008, h: 0.003 } },
    skin: { upperarm_l: 0.5, lowerarm_l: 0.5 },
    wall: false,
    ...o,
  });
}
/** Torso chart with room for the seat: a thigh that swings back never cuts the cloth. */
export const seat = (kit, room = 0.022) =>
  shape(
    kit.charts.torso,
    (r, a, h) =>
      r +
      room *
        smooth(kit.y.waist, kit.y.hip, h) *
        (0.45 * Math.abs(sin(a)) + smooth(0.3, -0.5, cos(a))),
  );
/** Cloth that hangs from the hips behind: it lies over the cleft like a sheet instead of following it. */
export const bridged = (chart) =>
  shape(chart, (r, a, h) => {
    if (cos(a) > -0.3) return r;
    let out = r;
    for (const d of [10, 18, 26, 34])
      out = Math.max(out, ((chart.r(a - d, h) + chart.r(a + d, h)) / 2) * cos(d));
    return out;
  });
/** Torso chart that widens over the hips, for tassets and belts. */
export const hipChart = (kit, wide = 0.03) =>
  shape(seat(kit), (r, a, h) => r + wide * smooth(kit.y.waist, kit.y.hip - 0.08, h));
/** Chart of the thigh over real trousers (a left half): straps and knee pads lie on the cloth. */
export const trouserChart = (kit, soup) =>
  kit.field(kit.vendorTree(soup), kit.frames.thigh, {
    h: [0.02, kit.len.thigh + 0.04],
    reach: 0.19,
  });
/**
 * Trousers tucked into boots: from the knee down they close in on the shin, what is deep inside the boot is dropped. So wide trousers
 * of one family fit into the boots of every other one.
 */
export function tucked(kit, soup, { from = 0.03, to = -0.05, end = -0.14, room = 0.006 } = {}) {
  const { knee } = kit.y;
  const chart = kit.charts.shin;
  const out = soup.filter(([, cy]) => cy > knee + end);
  for (let c = 0; c < out.zone.length; c += 1) {
    const p = new Vector3(...out.pos.slice(c * 3, c * 3 + 3));
    const k = smooth(knee + from, knee + to, p.y);
    if (k === 0) continue;
    const { o, up, fwd, side } = chart.frame;
    const d = p.clone().sub(o);
    const h = d.dot(up);
    const axis = o.clone().addScaledVector(up, h);
    const flat = p.clone().sub(axis);
    const r = flat.length();
    const want = Math.min(r, chart.r(Math.atan2(flat.dot(side), flat.dot(fwd)) / RAD, h) + room);
    const q = axis.addScaledVector(flat, lerp(r, want, k) / r);
    for (const [i, v] of q.toArray().entries()) out.pos[c * 3 + i] = v;
  }
  return out;
}
/**
 * Close trousers under everything else: at the hips they lie a little closer, so that no skirt of another set lets them through in a blow; inside of a
 * boot, from half of the shin down, too, and there they take the zone `booted` and end above the ankle.
 */
export function booted(kit, soup) {
  const { knee, ankle, hip } = kit.y;
  const thigh = kit.charts.thigh.frame;
  const half = knee - kit.len.shin * 0.42;
  const { o, up } = kit.charts.shin.frame;
  const out = soup.filter(([, cy]) => cy > ankle + 0.085);
  for (let t = 0; t < out.triangles; t += 1)
    if ([1, 4, 7].some((k) => out.pos[t * 9 + k] < half))
      out.zone.fill(zoneId('booted'), t * 3, t * 3 + 3);
  for (let c = 0; c < out.zone.length; c += 1) {
    const p = new Vector3(...out.pos.slice(c * 3, c * 3 + 3));
    const f = p.y > knee ? thigh : { o, up };
    const axis = f.o.clone().addScaledVector(f.up, p.clone().sub(f.o).dot(f.up));
    p.sub(axis);
    const r = p.length();
    const closer =
      0.009 * smooth(half + 0.04, half - 0.06, axis.y) +
      0.01 * smooth(hip - 0.28, hip - 0.12, p.y + axis.y);
    if (r > 0) p.multiplyScalar((r - closer) / r);
    p.add(axis);
    for (const [i, v] of p.toArray().entries()) out.pos[c * 3 + i] = v;
  }
  return out;
}
/**
 * `legCloth` of a short closed skirt: the thighs take it over just below the belt. Any later, and the hip of a leg that steps back in a
 * blow comes out through it as a dark patch, seen from 17 m.
 */
export const SHORT_SKIRT = { lag: 0, from: 0.1, to: -0.06 };
/** Hip plate (left). */
export function tasset(kit, { hang, low = 0.115, point = 0.04, half = [28, 86], ...o } = {}) {
  const { y } = kit;
  return plate(kit, {
    chart: hipChart(kit),
    a: [(v) => lerp(half[0], half[0] - 6, v), (v) => lerp(half[1], half[1] - 4, v)],
    h: [(u) => y.hip - low - point * tent(u), y.waist - 0.048],
    uLines: [0.25, 0.5, 0.75],
    nv: 2,
    gap: 0.024,
    relief: (u, v) => 0.013 * tent(u) ** 1.2 * (1 - smooth(0.6, 1, v)),
    thick: 0.009,
    crease: 28,
    zone: 'steel',
    cell: 'steel',
    scale: 0.3,
    edge: {
      bottom: { w: 0.012, h: 0.0045 },
      left: { w: 0.009, h: 0.0035 },
      right: { w: 0.009, h: 0.0035 },
    },
    lining: 'lining',
    skin: hang ?? legCloth(kit, { follow: 0.78, calf: 0, blend: 0.05, lag: 0 }),
    ...o,
  });
}
const WAIST = { pelvis: 0.7, spine_01: 0.3 };
export const belt = (kit, { at = -0.051, wide = 0.042, ...o } = {}) =>
  plate(kit, {
    chart: hipChart(kit),
    closed: true,
    a: [0, 360],
    h: [kit.y.waist + at - wide / 2, kit.y.waist + at + wide / 2],
    nu: 20,
    nv: 1,
    gap: 0.03,
    flare: (u) => 0.022 * Math.max(0, Math.cos(u * 2 * Math.PI)) ** 2,
    thick: 0.01,
    zone: 'strap',
    cell: 'leather',
    scale: 0.4,
    skin: WAIST,
    wall: ['top', 'bottom'],
    ...o,
  });
/** Straight strap around the limb with a buckle. */
export const limbStrap = (kit, chart, h, a, o = {}) => {
  const n = 4;
  return strap(kit, {
    chart,
    path: Array.from({ length: n }, (_, i) => [lerp(a[0], a[1], i / (n - 1)), h]),
    width: 0.026,
    zone: 'strap',
    nu: 6,
    bevel: 0,
    gap: 0.02,
    wall: false,
    ...o,
  });
};
/** Glove of the pack, a left half that is mirrored. */
export async function glove(kit, { zone = 'leather', triangles = 260 } = {}) {
  const arms = await kit.vendor('Ranger_Arms');
  return kit.simplify(
    kit
      .leftOf(kit.byJoint(arms, (j) => /^(hand|index|middle|ring|pinky|thumb)/.test(j)))
      .paint({ zone }),
    triangles,
  );
}
/**
 * A glove whose fingers are cut off halfway: what comes out of them is skin (zone `bare`, `family-file.js`), with a dark hem in between. Every finger
 * hangs on one joint, so the place along it decides.
 */
export function cutFingers(kit, soup, { at = 0.4, hem = 'dark' } = {}) {
  const out = soup.clone();
  const { joints } = kit.rig;
  const name = (t) => {
    const sum = new Map();
    for (let k = t * 12; k < t * 12 + 12; k += 1)
      sum.set(out.joint[k], (sum.get(out.joint[k]) ?? 0) + out.weight[k]);
    return joints[[...sum].sort((a, b) => b[1] - a[1])[0][0]];
  };
  const names = Array.from({ length: out.triangles }, (_, t) => name(t));
  for (const finger of new Set(
    names.filter((n) => /^(index|middle|ring|pinky)_01|^thumb_02/.test(n)),
  )) {
    const own = names.flatMap((n, t) => (n === finger ? [t] : []));
    const from = kit.at(finger);
    const corner = (c) => new Vector3(...out.pos.slice(c * 3, c * 3 + 3)).sub(from);
    let tip = new Vector3();
    for (const t of own)
      for (const c of [0, 1, 2])
        if (corner(t * 3 + c).lengthSq() > tip.lengthSq()) tip = corner(t * 3 + c);
    const far = tip.length();
    const along = tip.normalize();
    const start = finger.startsWith('thumb') ? at * 0.6 : at;
    for (const t of own) {
      const share = [0, 1, 2].reduce((sum, c) => sum + corner(t * 3 + c).dot(along), 0) / 3 / far;
      if (share > start) out.zone.fill(zoneId('bare'), t * 3, t * 3 + 3);
      else if (share > start - 0.13) out.zone.fill(zoneId(hem), t * 3, t * 3 + 3);
    }
    out.add(fingertip(out, own, along));
  }
  return out;
}
/** The end of a finger: the gloves of the pack are open there. A low cap over the open edges of the triangles `own`, a little on along the finger. */
function fingertip(soup, own, along) {
  const at = (c) => new Vector3(...soup.pos.slice(c * 3, c * 3 + 3));
  const key = (c) => [0, 1, 2].map((k) => Math.round(soup.pos[c * 3 + k] * 1e4)).join();
  const open = new Map();
  for (const t of own)
    for (const k of [0, 1, 2]) {
      const [a, b] = [t * 3 + k, t * 3 + ((k + 1) % 3)];
      const id = [key(a), key(b)].sort().join('|');
      if (open.has(id)) open.set(id, null);
      else open.set(id, { a, b, tag: `${soup.tag[t]}/${k}` });
    }
  const reach = Math.max(...own.flatMap((t) => [0, 1, 2].map((k) => at(t * 3 + k).dot(along))));
  // The other open edges are where the finger grows out of the hand.
  const rim = [...open.values()].filter((e) => e && at(e.a).dot(along) > reach - 0.014);
  const out = new Soup();
  if (rim.length < 3) return out;
  const top = rim
    .reduce((sum, { a }) => sum.add(at(a)), new Vector3())
    .divideScalar(rim.length)
    .addScaledVector(along, 0.004);
  const corner = (c, p) => ({
    p,
    uv: soup.uv.slice(c * 2, c * 2 + 2),
    joint: soup.joint.slice(c * 4, c * 4 + 4),
    weight: soup.weight.slice(c * 4, c * 4 + 4),
    s: soup.shade[c],
  });
  const caps = rim.map(({ a, b }) => [corner(b, at(b)), corner(a, at(a)), corner(a, top)]);
  out.add(pour(caps, { zone: 'bare', crease: 80 }));
  // The same names on both bodies, whatever else differs (lib/lock.js).
  out.tag = rim.map(({ tag }) => `tip.${tag}`);
  out.pair.fill(1);
  return out;
}
/** Long sleeves of the pack. */
export async function sleeves(kit, { zone = 'cloth', triangles = 150 } = {}) {
  const arms = await kit.vendor('Ranger_Arms');
  return kit.simplify(
    kit
      .leftOf(kit.byJoint(arms, (j) => /^(clavicle|upperarm|lowerarm|spine)/.test(j)))
      .paint({ zone }),
    triangles,
  );
}
export const shirt = async (kit, { zone = 'cloth', gap = 0.006, triangles = 420 } = {}) =>
  (await kit.skinTight((j) => /^(spine|clavicle|pelvis)/.test(j), gap, triangles)).paint({ zone });
/** Cuff of a gauntlet: a ring that opens towards the elbow. */
export const cuff = (kit, { flare = 0.013, from = 0.24, to = 0.98, peak = 0.024, ...o } = {}) => {
  const L = kit.len.forearm;
  return plate(kit, {
    chart: kit.charts.forearm,
    closed: true,
    a: [0, 360],
    h: [(u) => L * from - peak * Math.max(0, Math.sin(u * 2 * Math.PI)), L * to],
    nu: 10,
    nv: 2,
    gap: 0.012,
    flare: (u, v) => flare * (1 - v) ** 1.5 + 0.004 * v,
    thick: 0.007,
    zone: 'steel',
    cell: 'steel',
    edge: { bottom: { w: 0.011, h: 0.004 }, top: { w: 0.009, h: 0.004 } },
    skin: { near: true, stiff: 0.6 },
    lining: 'lining',
    wall: ['bottom', 'top'],
    ...o,
  });
};
export function handSlabs(kit, { count = 3, ...o } = {}) {
  const H = kit.len.hand;
  const out = new Soup();
  for (let k = 0; k < count; k += 1) {
    out.add(
      plate(kit, {
        chart: kit.charts.hand,
        a: [28 + k * 4, 152 - k * 4],
        h: [H * (0.05 + k * 0.3), H * (0.42 + k * 0.32) + 0.004],
        uLines: [0.25, 0.5, 0.75],
        nv: 1,
        gap: 0.013 - k * 0.003,
        relief: (u, v) => 0.006 * tent(u) + 0.004 * v,
        thick: 0.007,
        crease: 25,
        zone: 'steel',
        cell: 'steel',
        skin: { hand_l: 1 },
        wall: ['top', 'left', 'right'],
        ...(typeof o.each === 'function' ? o.each(k) : {}),
        ...o,
      }),
    );
  }
  return out;
}
/** Thigh plates (left): `rows` of [from, to, half angle]. */
export function thighs(
  kit,
  {
    rows = [
      [0.3, 0.68, 82],
      [0.58, 0.9, 74],
    ],
    front = 24,
    ...o
  } = {},
) {
  const T = kit.len.thigh;
  const out = new Soup();
  rows.forEach(([from, to, half], k) =>
    out.add(
      plate(kit, {
        chart: kit.charts.thigh,
        a: [(v) => front - half + 6 * v, (v) => front + half - 6 * v],
        h: [(u) => T * from + 0.012 * tent(u), (u) => T * to + 0.022 * tent(u)],
        uLines: [0.14, 0.32, 0.5, 0.68, 0.86],
        nv: k === 0 ? 2 : 1,
        gap: 0.019 - k * 0.005,
        relief: (u, v) => 0.013 * tent(u) ** 1.2 + 0.004 * v,
        thick: 0.008,
        crease: 28,
        zone: 'steel',
        cell: 'steel',
        scale: 0.36,
        edge:
          k === 0
            ? { bottom: { w: 0.01, h: 0.004 }, top: { w: 0.01, h: 0.004 } }
            : { top: { w: 0.008, h: 0.003 } },
        skin: { thigh_l: 1 },
        wall: k === 0 ? true : ['left', 'right'],
        ...o,
      }),
    ),
  );
  return out;
}
export function kneeChart(kit, size = 1) {
  const k = kit.at('calf_l');
  return kit.dome([k.x + 0.004, k.y + 0.002, k.z + 0.004], {
    x: 0.074 * size,
    up: 0.08 * size,
    down: 0.085 * size,
    front: 0.076 * size,
    back: 0.07 * size,
  });
}
/** Knee cop (left), `wings` = the lames above and below it. */
export function knee(kit, { wings = {}, size = 1, point = 16, spike = 0.024, ...o } = {}) {
  const chart = kneeChart(kit, size);
  const out = new Soup();
  if (wings) {
    for (const [h, skin, wall] of [
      [[18, 60], { thigh_l: 0.75, calf_l: 0.25 }, 'top'],
      [[-62, -18], { thigh_l: 0.25, calf_l: 0.75 }, 'bottom'],
    ]) {
      out.add(
        plate(kit, {
          chart,
          a: [-72, 92],
          h,
          uLines: [0.25, 0.5, 0.75],
          nv: 1,
          gap: 0.006,
          relief: (u) => 0.012 * tent(u),
          thick: 0.007,
          crease: 28,
          zone: 'steel',
          cell: 'steel',
          skin,
          wall: ['left', 'right', wall],
          ...wings,
        }),
      );
    }
  }
  out.add(
    plate(kit, {
      chart,
      a: [(v) => -84 + 22 * Math.abs(2 * v - 1), (v) => 112 - 26 * Math.abs(2 * v - 1)],
      h: [(u) => -26 - 0.75 * point * tent(u), (u) => 26 + point * tent(u)],
      uLines: [0.25, 0.5, 0.75],
      nv: 2,
      gap: 0.014,
      relief: (u, v) => spike * tent(u) ** 1.3 * tent(v),
      thick: 0.009,
      crease: 24,
      zone: 'steel',
      cell: 'steel',
      edge: { all: { w: 0.009, h: 0.004 } },
      skin: { thigh_l: 0.5, calf_l: 0.5 },
      ...o,
    }),
  );
  return out;
}
/** Shin plate (left). */
export const greave = (
  kit,
  { from = 0.2, to = 0.9, half = [78, 62], point = 0.034, ...o } = {},
) => {
  const S = kit.len.shin;
  return plate(kit, {
    chart: kit.charts.shin,
    a: [(v) => 8 - lerp(half[0], half[1], v), (v) => 8 + lerp(half[0], half[1], v)],
    h: [(u) => S * from - point * tent(u), S * to],
    uLines: [0.25, 0.5, 0.75],
    nv: 2,
    gap: 0.028,
    flare: (u, v) => 0.012 * (1 - v) ** 2,
    relief: (u) => 0.013 * tent(u) ** 1.2,
    thick: 0.01,
    crease: 24,
    zone: 'steel',
    cell: 'steel',
    scale: 0.4,
    edge: { all: { w: 0.012, h: 0.005 } },
    skin: { calf_l: 1 },
    ...o,
  });
};
/** Calf plate behind the greave: the back of the leg is no longer bare. */
export const calfPlate = (kit, { from = 0.16, to = 0.8, half = 118, ...o } = {}) => {
  const S = kit.len.shin;
  return plate(kit, {
    chart: kit.charts.shin,
    a: [188 - half, 188 + half],
    h: [S * from, S * to],
    uLines: [0.18, 0.34, 0.5, 0.66, 0.82],
    nv: 2,
    gap: 0.0265,
    relief: (u) => 0.008 * tent(u),
    thick: 0.008,
    crease: 28,
    zone: 'steel',
    cell: 'steel',
    scale: 0.4,
    edge: { top: { w: 0.01, h: 0.004 }, bottom: { w: 0.01, h: 0.004 } },
    skin: { calf_l: 1 },
    wall: ['top', 'bottom'],
    ...o,
  });
};
/** The pack's boot: shoe with a high shaft (`Ranger_Feet_Boots`, left half). */
export async function shoe(kit, { zone = 'leather', triangles = 260 } = {}) {
  const boots = kit.pieces(kit.leftOf(await kit.vendor('Ranger_Feet_Boots')));
  return kit.simplify(
    boots.find((piece) => piece.bounds().min[1] < 0.02).paint({ zone }),
    triangles,
  );
}
/** Only the shoe: the shaft above `up` m is gone where greave and calf plate cover it. */
export const lowShoe = (boot, up) => boot.filter(([, cy]) => cy < up);
/** Chart along the foot: angle 0 = up, h = metres from the ankle to the toes. */
function footChart(kit, boot) {
  const ankle = kit.at('foot_l');
  const toe = kit.at('ball_l');
  const chart = kit.field(
    kit.vendorTree(kit.byJoint(boot, (j) => /^(foot|ball)_l/.test(j))),
    kit.boneFrame(ankle.clone().setY(0.03), toe.clone().setY(0.03), [0, 1, 0]),
    { h: [-0.02, 0.24], reach: 0.2 },
  );
  return { chart, R: toe.z - ankle.z };
}
export function footSlabs(kit, boot, { count = 4, each = () => ({}), ...o } = {}) {
  const { chart, R } = footChart(kit, boot);
  const out = new Soup();
  for (let k = 0; k < count; k += 1) {
    const f = 4 / count;
    out.add(
      plate(kit, {
        chart,
        map: (u, v) => [
          lerp(-74, 74, u),
          lerp(R * (0.18 + (k * 1.2) / count), R * (0.25 + ((k + 1) * 1.2) / count), v) +
            0.018 * tent(u),
        ],
        uLines: [0.25, 0.5, 0.75],
        nv: 1,
        gap: 0.012 - k * 0.0018,
        relief: (u, v) => 0.007 * tent(u) + 0.005 * v,
        thick: 0.008,
        crease: 25,
        zone: 'steel',
        cell: 'steel',
        skin: k * f >= 2 ? { ball_l: 0.8, foot_l: 0.2 } : { foot_l: 1 },
        wall: ['top', 'left', 'right'],
        ...o,
        ...each(k),
      }),
    );
  }
  return out;
}

/**
 * A roll of fur around a limb or the shoulders: `rows` of locks [from, to, puff] on the chart, `locks` of them around, hair never
 * stretched (the painted hair repeats every fourth lock). `h` may be a function of the angle.
 */
export function furRoll(
  kit,
  {
    chart,
    rows,
    locks = 20,
    gap = 0.012,
    ragged = 0.026,
    a = [0, 360],
    zone = 'fur',
    skin = 'near',
    under = 0.006,
    lines = 2,
  },
) {
  const out = new Soup();
  const closed = a[1] - a[0] >= 360;
  rows.forEach(([from, to, puff, own], r) => {
    const f = typeof from === 'function' ? from : () => from;
    const t = typeof to === 'function' ? to : () => to;
    const long = Array.from({ length: locks }, () => 0.45 + 0.55 * kit.random());
    const at = (u) => {
      const x = u * locks + (r % 2) * 0.5;
      const k = Math.floor(x);
      return [long[k % locks], 1 - Math.abs(2 * (x - k) - 1)];
    };
    const ang = (u) => lerp(a[0], a[1], u);
    out.add(
      plate(kit, {
        chart,
        closed,
        a,
        h: [
          (u) => f(ang(u)),
          (u) => t(ang(u)) + Math.sign(t(ang(u)) - f(ang(u))) * ragged * at(u)[0] * at(u)[1],
        ],
        uLines: Array.from({ length: locks * 2 - 1 }, (_, i) => (i + 1) / (locks * 2)),
        nv: lines,
        gap: gap - r * 0.002,
        repeat: [Math.max(Math.round(locks / 4), 1), 1],
        relief: (u, v) =>
          puff *
            Math.sin(Math.PI * Math.min(0.22 + v * 0.74, 1)) *
            (0.86 + 0.28 * at(u)[1] * at(u)[0]) -
          under * v,
        zone: own ?? zone,
        cell: 'fur',
        crease: 80,
        wall: false,
        skin,
        shade: (u, v) => lerp(0.74, 1.12, v) * (0.9 + 0.14 * at(u)[1]),
      }),
    );
  });
  return out;
}
/** Moves a part `by` metres along its normals (welded corners stay together). */
export function grow(soup, by) {
  const out = soup.clone();
  const sum = new Map();
  const key = (c) => [0, 1, 2].map((k) => Math.round(soup.pos[c * 3 + k] * 1e4)).join();
  for (let c = 0; c < soup.zone.length; c += 1) {
    const n = sum.get(key(c)) ?? new Vector3();
    sum.set(key(c), n.add(new Vector3(...soup.nrm.slice(c * 3, c * 3 + 3))));
  }
  for (let c = 0; c < soup.zone.length; c += 1) {
    const n = sum.get(key(c)).clone().normalize();
    for (const [k, v] of n.toArray().entries()) out.pos[c * 3 + k] += v * by;
  }
  return out;
}
/**
 * The cloth of the trunk between breastplate and back plate, from the belt to the armpit: an arm that reaches forward opens the
 * plates there, and without the cloth the whole body can be seen through (`Soup.stay`).
 */
export const flank =
  (kit) =>
  ([x, cy, z]) => {
    const { o } = kit.charts.torso.frame;
    const a = Math.abs(Math.atan2(x - o.x, z - o.z)) / RAD;
    return cy > kit.y.waist - 0.05 && cy < kit.y.shoulder && a > 45 && a < 135;
  };
/**
 * Cloth under plates: what the plates hide is dropped, what they half cover is pushed `by` metres inwards, so a stretched
 * shoulder never comes out through a stiff plate.
 */
export function tuck(kit, under, over, by = 0.016, { whole = false } = {}) {
  const cover = kit.vendorTree(kit.expand(over));
  // `whole`: nothing is left out, for a cloth whose edge can be looked under.
  const out = whole ? under.clone() : kit.cull(under, over);
  const sum = new Map();
  const key = (c) => [0, 1, 2].map((k) => Math.round(out.pos[c * 3 + k] * 1e4)).join();
  // Triangles this body does not show have no say, but follow.
  const seen = new Set();
  for (let c = 0; c < out.zone.length; c += 1) if (!out.cut[Math.floor(c / 3)]) seen.add(key(c));
  for (let c = 0; c < out.zone.length; c += 1) {
    if (out.cut[Math.floor(c / 3)] && seen.has(key(c))) continue;
    sum.set(
      key(c),
      (sum.get(key(c)) ?? new Vector3()).add(new Vector3(...out.nrm.slice(c * 3, c * 3 + 3))),
    );
  }
  const move = new Map();
  for (const [k, n] of sum) {
    const [x, y, z] = k.split(',').map((v) => v / 1e4);
    n.normalize();
    const hit = cover.ray(x - n.x * 0.02, y - n.y * 0.02, z - n.z * 0.02, n.x, n.y, n.z, 0.075);
    move.set(k, hit ? n.clone().multiplyScalar(-by) : null);
  }
  const keys = Array.from({ length: out.zone.length }, (_, c) => key(c));
  keys.forEach((k, c) => {
    const d = move.get(k);
    if (d) for (const [i, v] of d.toArray().entries()) out.pos[c * 3 + i] += v;
  });
  return out;
}
/** `skin` of a plate that lies on another one and must move with it. */
export const riding = (kit, ...soups) => ({
  near: true,
  tree: kit.vendorTree(soups.reduce((all, one) => all.add(one), new Soup())),
});
/** Dome chart measured on a soup from `centre` (hoods, caps): angle and elevation, holes filled from an ellipsoid. */
export function castDome(kit, soup, centre) {
  const tree = kit.vendorTree(soup);
  const { min, max } = soup.bounds();
  const plain = kit.dome(centre, {
    x: max[0],
    up: max[1] - centre[1],
    down: centre[1] - min[1],
    front: max[2] - centre[2],
    back: centre[2] - min[2],
  });
  const memo = new Map();
  const one = (a, e) => {
    const key = `${((a % 360) + 360) % 360},${e}`;
    if (!memo.has(key)) {
      const d = [sin(a) * cos(e), sin(e), cos(a) * cos(e)];
      const hit = tree.ray(
        centre[0] + d[0] * 0.4,
        centre[1] + d[1] * 0.4,
        centre[2] + d[2] * 0.4,
        -d[0],
        -d[1],
        -d[2],
        0.4,
      );
      memo.set(key, hit ? 0.4 - hit.t : plain.r(a, e));
    }
    return memo.get(key);
  };
  const step = 10;
  return {
    ...plain,
    tree,
    r: (a, e) => {
      const [i, j] = [Math.floor(a / step), Math.floor(e / step)];
      const [x, y] = [a / step - i, e / step - j];
      const at = (p, q) => one((i + p) * step, clamp((j + q) * step, -80, 90));
      return lerp(lerp(at(0, 0), at(1, 0), x), lerp(at(0, 1), at(1, 1), x), y);
    },
  };
}
/** New atlas coordinates for a part of the pack: `at(p) => [s, t]` in tiles; a triangle stays in the tile of its middle. */
export function remap(kit, soup, cell, at) {
  const out = soup.clone();
  for (let t = 0; t < out.triangles; t += 1) {
    const st = [0, 1, 2].map((c) =>
      at(new Vector3(...out.pos.slice(t * 9 + c * 3, t * 9 + c * 3 + 3))),
    );
    // The angle jumps at the seam.
    for (const c of [1, 2])
      st[c][0] -= Math.round((st[c][0] - st[0][0]) / (at.wrap ?? 1e9)) * (at.wrap ?? 1e9);
    const tile = [0, 1].map((k) => Math.floor((st[0][k] + st[1][k] + st[2][k]) / 3));
    st.forEach(([x, y], c) => {
      const [uu, vv] = kit.atlas.at(cell, clamp(x - tile[0]), clamp(y - tile[1]));
      out.uv[(t * 3 + c) * 2] = uu;
      out.uv[(t * 3 + c) * 2 + 1] = vv;
    });
  }
  return out;
}

// ---- helmets ------------------------------------------------------------------------------------

export const HEAD = { Head: 1 };
/**
 * Two charts that meet: `skull` = the crown (dome, elevation in degrees, 0 = level of `cy`), `wall` = the sides below and a
 * little above it (h in metres from `cy`). `nose: true` makes room for nose and beard (closed helmets).
 */
export function helm(
  kit,
  { nose = false, wide = 0.004, high = 0.122, taper = 0.06, deep = 0 } = {},
) {
  const { headBox } = kit;
  const cz = (headBox.min[2] + headBox.max[2]) / 2 - 0.012;
  const cy = headBox.max[1] - 0.105;
  const size = {
    x: headBox.max[0] + wide,
    up: high,
    down: 0.2,
    front: headBox.max[2] - cz + (nose ? 0.01 : -0.016),
    back: cz - headBox.min[2] + 0.006 + deep,
  };
  const skull = kit.dome([0, cy, cz], size);
  const wall = {
    frame: kit.yFrame([0, cy, cz]),
    r: (a, h) =>
      (1 / Math.hypot(sin(a) / size.x, cos(a) / (cos(a) > 0 ? size.front : size.back))) *
      (h > 0 ? Math.sqrt(Math.max(1 - (h / high) ** 2, 0.05)) : 1 - taper * smooth(0, -0.13, h)),
  };
  /** Elevation on the skull of a height (m) above cy, in front. */
  const elev = (h, a = 0) => Math.atan2(h, wall.r(a, h)) / RAD;
  return { skull, wall, cy, cz, size, elev };
}

/**
 * A closed helmet with a T-shaped opening. Heights in metres from the level of the eyes' upper edge (`cy`): `brow(a)`, `cheek(a)`, `chin(a)`;
 * `slit(v)` = half width of the opening in degrees (v 0 = chin). `skin` colours by zone: dome, face, back, edge.
 */
export function closedHelm(
  kit,
  {
    h = helm(kit, { nose: true }),
    brow,
    cheek,
    chin,
    slit = (v) => lerp(7, 9, v),
    keel = 0.014,
    point = 0.03,
    zones = {},
    cell = 'steel',
    scale = 0.45,
    edge = { w: 0.011, h: 0.005 },
    dome = {},
    face = {},
    nape = {},
    neck = 2,
    coif = {},
  },
) {
  const z = { dome: 'steel', face: 'steel', back: 'steel', edge: 'trim', ...zones };
  const e = { ...edge, zone: z.edge };
  const fold = (a) => Math.max(0, cos(a)) ** 10 + 0.5 * Math.max(0, -cos(a)) ** 10;
  const fwd = (a) => 0.018 * Math.max(0, cos(a)) ** 12;
  const out = new Soup();
  const ang = (u) => ((u * 360 + 180) % 360) - 180;
  const lines = [0, 0.03, 0.07, 0.12, 0.18, 0.25, 0.33, 0.42, 0.5];
  const around = [
    ...lines,
    ...lines
      .slice(0, -1)
      .reverse()
      .map((u) => 1 - u),
  ].filter((u) => u > 0 && u < 1);
  out.add(
    plate(kit, {
      chart: h.skull,
      closed: true,
      a: [0, 360],
      h: [(u) => h.elev(brow(Math.abs(ang(u))), ang(u)), 90],
      uLines: around,
      nv: 4,
      gap: 0.014,
      relief: (u, v, a, el) =>
        keel * fold(a) * smooth(92, 55, el) +
        fwd(a) * (1 - v) ** 2 +
        point * smooth(48, 90, el) ** 2,
      thick: 0.009,
      crease: 30,
      zone: z.dome,
      cell,
      scale,
      skin: HEAD,
      edge: { bottom: { ...e, step: true } },
      wall: ['bottom'],
      ...dome,
    }),
  );
  // Face: from the opening to behind the ears.
  const half = plate(kit, {
    chart: h.wall,
    a: [(v) => slit(v), 112],
    h: [(u) => chin(lerp(slit(0), 112, u)), (u) => cheek(lerp(slit(1), 112, u))],
    uLines: [0.14, 0.3, 0.48, 0.66, 0.82],
    nv: 3,
    gap: 0.012,
    relief: (u, v, a) => fwd(a) * (0.6 + 0.7 * v) + 0.004 * tent(clamp(u), 0.35),
    thick: 0.009,
    crease: 26,
    zone: z.face,
    cell,
    scale,
    skin: HEAD,
    lining: 'lining',
    edge: { left: e, bottom: e, top: e },
    wall: ['left', 'bottom', 'top'],
    ...face,
  });
  out.add(kit.both(half));
  // Mail or cloth between the helmet and the collar.
  if (coif)
    out.add(
      plate(kit, {
        chart: h.wall,
        closed: true,
        a: [0, 360],
        h: [-0.215, -0.085],
        nu: 12,
        nv: 2,
        gap: -0.007,
        flare: (u, v) => 0.026 * (1 - v) ** 1.5 - 0.003,
        zone: 'mail',
        cell: 'mail',
        repeat: [2, 1],
        skin: (p) =>
          p.y < h.cy - 0.13 ? { neck_01: 0.8, Head: 0.2 } : { Head: 0.8, neck_01: 0.2 },
        wall: false,
        crease: 80,
        ...coif,
      }),
    );
  // Behind: the wall down to the nape and the lames of the neck.
  out.add(
    plate(kit, {
      chart: h.wall,
      a: [93, 267],
      h: [-0.085, (u) => brow(180 - Math.abs(lerp(-87, 87, u))) + 0.006],
      nu: 7,
      vLines: [0.26, 0.82],
      gap: 0.01,
      thick: 0.007,
      zone: z.back,
      cell,
      scale,
      skin: HEAD,
      wall: false,
      lining: 'lining',
      ...nape,
    }),
  );
  for (let k = 0; k < neck; k += 1) {
    out.add(
      plate(kit, {
        chart: h.wall,
        a: [100 - k * 6, 260 + k * 6],
        h: [(u) => -0.105 - k * 0.03 - 0.008 * tent(u), -0.07 - k * 0.032],
        nu: 7,
        nv: 1,
        gap: 0.016 - k * 0.003,
        relief: (u, v) => (0.014 + k * 0.016) * (1 - v) ** 1.5 * Math.min(0.15 + tent(u) * 2.4, 1),
        thick: 0.005,
        zone: z.back,
        cell,
        scale,
        edge: { bottom: { w: 0.009, h: 0.0035, zone: z.edge } },
        skin: HEAD,
        lining: 'lining',
        wall: ['bottom', 'left', 'right'],
        ...nape,
      }),
    );
  }
  return out;
}

// ---- cloth on the back --------------------------------------------------------------------------

/**
 * A cape from the shoulders: `low` = height of the hem (m), `half` = half width in degrees at the top and hem. Two-sided.
 */
function cape(
  kit,
  {
    low,
    top,
    half = [70, 58],
    fold = 5,
    depth = 0.02,
    trail = 0.13,
    zone = 'cloth',
    backZone = 'lining',
    cell = 'cloth',
    rag,
    nu = 12,
    nv = 6,
    hem,
    sway = 0.5,
    gap = 0.05,
    flat = false,
  },
) {
  const { y, charts } = kit;
  const t = top ?? y.shoulder + 0.045;
  // Below the shoulder blades the cloth hangs free: it never follows the small of the back.
  const back = shape(charts.torso, (r, a, h) => {
    const at = Math.max(h, y.chest);
    return Math.max(charts.torso.r(a, at), 0.1) * 1;
  });
  const skin = backCloth(kit, { sway });
  const at = (u, v) => {
    const down = 1 - v;
    const end = rag ? low + rag(u) : low;
    const h = lerp(end, t, v);
    const w = lerp(half[1], half[0], v);
    const a = 180 - w + 2 * w * u;
    const f = depth * down ** 0.7 * Math.cos((u - 0.5) * fold * 2 * Math.PI);
    return pointOn(back, a, h, gap + trail * down ** 1.5 + f);
  };
  const body = {
    nu,
    nv,
    zone,
    cell,
    two: true,
    backZone,
    skin,
    crease: 80,
    out: (p) => new Vector3(p.x * 0.4, 0, p.z - 0.05),
    uv: (u, v) => [u, flat && rag ? clamp((lerp(low + rag(u), t, v) - low) / (t - low)) : v],
    shade: (u, v) => 0.86 + 0.2 * Math.cos((u - 0.5) * fold * 2 * Math.PI) * (1 - v) ** 0.7,
  };
  if (!hem) return sheet(kit, { ...body, at });
  const cut = hem.w / (t - low);
  const soup = sheet(kit, {
    ...body,
    at,
    vLines: [cut, ...Array.from({ length: nv }, (_, j) => lerp(cut, 1, (j + 1) / nv))],
  });
  soup.add(
    sheet(kit, {
      ...body,
      at,
      vLines: [0, cut],
      zone: hem.zone,
      cell: hem.cell ?? 'trim',
      shade: undefined,
      backZone: hem.zone,
      uv:
        hem.cell === 'hem'
          ? (u, v, m) => [clamp(u * 3 - Math.floor(m * 3)), v / cut]
          : (u, v) => [u, v],
    }),
  );
  return soup;
}

// ---- second round: paintings, closed necks, signs --------------------------------------------------

/** Colour that shows a painted cell as it is painted. */
const PAINT = { zone: 'paint', fit: true };
/** A breastplate or vest whose front is the project's own painting of the item (cells `chest_*`). */
export const paintedBreast = (kit, name, o = {}) =>
  breast(kit, {
    ...PAINT,
    cell: `chest_${name}`,
    nu: 12,
    nv: 7,
    keel: 0.018,
    swell: 0.01,
    drop: 0.02,
    low: kit.y.waist - 0.085,
    ...o,
  });
/** Closed neck of cloth or mail from under the collar up to the jaw: no bare skin behind a collar. `up` = share of the way to the head. */
export function neckCloth(kit, { up = 0.72, front = 0.45, ...o } = {}) {
  const { y } = kit;
  // Below it lies on the slope of the shoulders, above it is tight around the neck.
  const throat = shape(neckCharts(kit).close, (r, a, h) =>
    lerp(r, kit.charts.neck.r(a, h) + 0.002, smooth(y.neck + 0.0, y.neck + 0.045, h)),
  );
  const top = (a) => lerp(y.neck, y.head + 0.02, lerp(up, front, Math.max(0, cos(a)) ** 1.5));
  return plate(kit, {
    chart: throat,
    closed: true,
    a: [0, 360],
    h: [y.neck - 0.014, (u) => top(u * 360)],
    nu: 14,
    nv: 3,
    gap: 0.007,
    relief: (u, v) => 0.004 * Math.sin(v * 8 + 4 * u),
    zone: 'mail',
    cell: 'mail',
    repeat: [2, 1],
    skin: 'near',
    smoothSkin: 1,
    wall: ['top'],
    thick: 0.006,
    crease: 70,
    ...o,
  });
}
/** Where hair may stay under a hood: ellipsoid just inside the cloth, everything behind the ears and below the jaw is left out. */
export function hoodFit(
  kit,
  {
    wide = 0.004,
    front = -0.008,
    high = -0.003,
    back = 0.0,
    low = 0.115,
    from = -1,
    top = 0.046,
  } = {},
) {
  const { min, max } = kit.headBox;
  const cz = (min[2] + max[2]) / 2 - 0.012;
  const cy = max[1] - 0.105;
  return [
    0,
    cy,
    cz,
    max[0] + wide,
    0.105 + high,
    max[2] - cz + front,
    cz + back,
    cy - low,
    from < 0 ? -9 : cy + from,
    cy + top,
  ].map((x) => Math.round(x * 1e4) / 1e4);
}
/** Cape whose whole face is one painted cell (`cape_*`). */
export const paintedCape = (kit, name, o) =>
  cape(kit, { zone: 'paint', cell: `cape_${name}`, ...o });
/**
 * A mantle that lies on the chest, the back and out over both shoulders in one piece: cone chart (h = height above ground) and its weights.
 * `out` m beyond the shoulder joint, `rise` m above the shoulders.
 */
export function mantleChart(kit, { out = 0.085, rise = 0.052, gap = 0.0 } = {}) {
  const { y } = kit;
  const { yoke } = neckCharts(kit);
  const s = kit.at('upperarm_l');
  const top = y.neck + 0.03;
  const wide = s.x + out * kit.big;
  const chart = {
    ...yoke,
    r: (a, h) => {
      const side = Math.abs(sin(a)) ** 2.2;
      const body = yoke.r(a, Math.min(h, top)) + gap;
      // Over the shoulder: flat on top, then it falls.
      const edge = s.y + rise * kit.big;
      const t = clamp((top - h) / (top - edge));
      const over =
        h > edge
          ? lerp(0.08, wide * 0.8, t ** 0.8)
          : lerp(wide * 0.8, wide, Math.sqrt(clamp((edge - h) / 0.09)));
      return lerp(body, Math.max(over + gap, body), side);
    },
  };
  const skin = (p) => {
    const arm = smooth(s.x * 0.62, wide, Math.abs(p.x)) * 0.62;
    const neck = smooth(y.neck - 0.03, y.neck + 0.05, p.y) * 0.35 * (1 - arm);
    const [clavicle, upper] = p.x > 0 ? ['clavicle_l', 'upperarm_l'] : ['clavicle_r', 'upperarm_r'];
    return {
      spine_03: (1 - arm) * (1 - neck) * 0.8,
      [clavicle]: (1 - arm) * (1 - neck) * 0.2,
      [upper]: arm,
      neck_01: neck,
    };
  };
  return { chart, skin };
}
/**
 * A cloth laid over the shoulders: from its `top` edge round the neck it is drawn tight to its hem and lies on whatever is in between, like
 * cloth and not like a chart (radius over height), which makes a shelf of every shoulder. `top(a)`, `low(a)` heights, `inner(a, h)`, `outer(a, h)` radius
 * at both ends, `clear` m above the body. Returns `chart` and `map` of a `plate`.
 */
export function drape(kit, { top, low, inner, outer, clear = 0.02 }) {
  const { y } = kit;
  const upper = kit.vendorTree(
    kit.byJoint(kit.naked, (j) => /^(spine|clavicle|neck|upperarm)/.test(j)),
  );
  const body = kit.field(upper, kit.frames.neck, {
    h: [y.neck - 0.2, y.neck + 0.05],
    reach: 0.4,
    nh: 48,
    rounds: 2,
  });
  const [turns, steps, rounds] = [60, 24, 260];
  const lines = Array.from({ length: turns }, (_, i) => {
    const a = (i / turns) * 360;
    const [from, to] = [
      [outer(a, low(a)), low(a)],
      [Math.max(inner(a, top(a)), body.r(a, top(a)) + 0.011), top(a)],
    ];
    return Array.from({ length: steps + 1 }, (__, k) => [
      lerp(from[0], to[0], k / steps),
      lerp(from[1], to[1], k / steps),
    ]);
  });
  // The neck is skin and stands out of the top edge: there the cloth keeps a finger's breadth of it.
  const least = (a, h, k) => body.r(a, h) + lerp(0.011, clear, smooth(1, 0.75, k / steps));
  for (let round = 0; round < rounds; round += 1) {
    for (let i = 0; i < turns; i += 1) {
      const line = lines[i];
      const sides = [lines[(i + 1) % turns], lines[(i + turns - 1) % turns]];
      for (let k = 1; k < steps; k += 1) {
        for (const c of [0, 1]) {
          const along = (line[k - 1][c] + line[k + 1][c]) / 2;
          const across = (sides[0][k][c] + sides[1][k][c]) / 2;
          line[k][c] = lerp(line[k][c], lerp(along, across, 0.35), 0.8);
        }
        line[k][0] = Math.max(line[k][0], least((i / turns) * 360, line[k][1], k));
      }
    }
  }
  /** Radius and height at an angle, `v` = 0 the hem. */
  const at = (a, v) => {
    const x = ((((a % 360) + 360) % 360) / 360) * turns;
    const z = clamp(v) * steps;
    const [i, k] = [Math.floor(x) % turns, Math.min(Math.floor(z), steps - 1)];
    const mix = (c) =>
      lerp(
        lerp(lines[i][k][c], lines[(i + 1) % turns][k][c], x - Math.floor(x)),
        lerp(lines[i][k + 1][c], lines[(i + 1) % turns][k + 1][c], x - Math.floor(x)),
        z - k,
      );
    return [mix(0), mix(1)];
  };
  const chart = {
    ...body,
    r: (a, h) => {
      // Heights grow from the hem to the neck.
      let [from, to] = [0, 1];
      for (let i = 0; i < 18; i += 1) {
        const middle = (from + to) / 2;
        if (at(a, middle)[1] < h) from = middle;
        else to = middle;
      }
      return at(a, (from + to) / 2)[0];
    },
  };
  return { chart, map: (u, v) => [u * 360, at(u * 360, v)[1]] };
}
/** The end of a sleeve at the shoulder drawn in under the cloth that lies there: closed, and nothing comes out of it when the arm moves. */
export function drawnIn(kit, sleeve, { from = -0.045, to = 0.07, least = 0.45 } = {}) {
  const { o, up } = kit.frames.upperarm;
  const down = (p) => p.clone().sub(o).dot(up);
  const out = sleeve.filter((c) => down(new Vector3(...c)) > from);
  for (let c = 0; c < out.zone.length; c += 1) {
    const p = new Vector3(...out.pos.slice(c * 3, c * 3 + 3));
    const d = down(p);
    if (d >= to) continue;
    const axis = o.clone().addScaledVector(up, d);
    p.sub(axis)
      .multiplyScalar(lerp(least, 1, smooth(from, to, d)))
      .add(axis);
    for (const [i, v] of p.toArray().entries()) out.pos[c * 3 + i] = v;
  }
  return out;
}
/** Linen shirt: tight on the trunk, long sleeves of the pack, gathered under the glove. `over` hides what it covers. */
export async function shirtOf(kit, over, { zone = 'linen', cowl = true, drawn = false } = {}) {
  const trunk = (await kit.skinTight((j) => /^(spine|clavicle|pelvis)/.test(j), 0.002, 420)).paint({
    zone,
  });
  if (!cowl)
    return tuck(kit, trunk.stay(flank(kit)), over).add(
      tuck(kit, await sleeves(kit, { zone, triangles: 340 }), over, 0.01),
    );
  // `drawn`: under a cloth over the shoulders the sleeve ends drawn in, and the trunk lies deeper than that cloth.
  const own = await sleeves(kit, { zone, triangles: 340 });
  const arms = drawn ? drawnIn(kit, own) : own;
  // A folded linen band ends the shirt at the neck.
  const band = neckCloth(kit, {
    zone,
    cell: 'cloth',
    repeat: [1, 1],
    h: [kit.y.neck - 0.05, (u) => kit.y.neck + 0.034 - 0.03 * Math.max(0, cos(u * 360)) ** 2],
    gap: drawn ? 0.003 : 0.012,
    thick: drawn ? 0.005 : 0.008,
    relief: (u, v) => 0.004 * Math.sin(v * Math.PI),
  });
  const under = trunk.filter(([, cy]) => cy < kit.y.neck + (drawn ? -0.005 : 0.005));
  return (drawn ? tuck(kit, under, over, 0.028, { whole: true }) : tuck(kit, under, over))
    .add(tuck(kit, arms, over, 0.01, { whole: drawn }))
    .add(band);
}

/** A garment hangs over the chest instead of clinging to it: in front a wide round form without a point, above it and behind as the body is. */
export const loose = (kit, chart, room = 0.012) =>
  shape(chart, (r, a, h) => {
    const share = smooth(-0.1, 0.5, cos(a)) * smooth(kit.y.chest + 0.09, kit.y.chest + 0.01, h);
    if (share === 0) return r;
    let sum = 0;
    for (const da of [-18, -9, 0, 9, 18])
      for (const dh of [-0.06, -0.03, 0, 0.03, 0.06]) sum += chart.r(a + da, h + dh);
    return lerp(r, Math.max(r, sum / 25 + room), share);
  });
/** Cloth under a girdle `by` metres closer to the body, from its upper edge (`top`) down: no corner of it comes over the leather. */
export function girded(kit, soup, top, by = 0.007) {
  const { o } = kit.charts.torso.frame;
  const out = soup.clone();
  for (let c = 0; c < out.zone.length; c += 1) {
    const [x, y, z] = out.pos.slice(c * 3, c * 3 + 3);
    const share = smooth(top + 0.025, top, y);
    const r = Math.hypot(x - o.x, z - o.z);
    if (share === 0 || r < 0.02) continue;
    const k = 1 - (by * share) / r;
    out.pos[c * 3] = o.x + (x - o.x) * k;
    out.pos[c * 3 + 2] = o.z + (z - o.z) * k;
  }
  return out;
}
/**
 * How bright the cloth of a sleeve and round the arm pit is at least (`ao.least`): the rest pose shuts the pit, and the end of the sleeve lies under its
 * hem; the dark corners there would show as wedges and drops on a lowered or lifted arm.
 */
export function brightSleeve(kit, [x, y, z]) {
  const { o, up } = kit.frames.upperarm;
  const d = [Math.abs(x) - o.x, y - o.y, z - o.z];
  const h = d[0] * up.x + d[1] * up.y + d[2] * up.z;
  const off = Math.hypot(d[0] - h * up.x, d[1] - h * up.y, d[2] - h * up.z);
  return (
    0.84 *
    smooth(-0.075, 0.0, h) *
    smooth(kit.len.upperarm * 0.85, kit.len.upperarm * 0.6, h) *
    (off < 0.14 ? 1 : 0)
  );
}
/**
 * The upper arm in its sleeve a share slimmer than the body in the files: under cloth nobody draws the arm itself. From the shoulder seam (`from` m from the
 * joint) to the elbow, where it is as thick as before, so that everything below still fits.
 */
export function slimArm(kit, soup, share, { from = -0.01 } = {}) {
  const { o, up } = kit.frames.upperarm;
  const L = kit.len.upperarm;
  const out = soup.clone();
  for (let c = 0; c < out.zone.length; c += 1) {
    const p = new Vector3(...out.pos.slice(c * 3, c * 3 + 3));
    if (p.x < 0) continue;
    const h = p.clone().sub(o).dot(up);
    const axis = o.clone().addScaledVector(up, h);
    p.sub(axis);
    // The arm pit stays where it is, only the round of the shoulder gets less.
    const pit = lerp(smooth(-0.1, 0.5, p.y / Math.max(p.length(), 1e-6)), 1, smooth(0.07, 0.13, h));
    const by = share * pit * smooth(from, from + 0.07, h) * smooth(L * 1.02, L * 0.7, h);
    if (by === 0) continue;
    p.multiplyScalar(1 - by).add(axis);
    for (const [i, v] of p.toArray().entries()) out.pos[c * 3 + i] = v;
  }
  return out;
}
/**
 * What another sleeve covers lies `by` metres deeper there, or a bent elbow presses it through: nothing at `open`, all of it at `shut`, both shares of the
 * way from the shoulder to the wrist (`arm` = that chart, `mageCharts(kit).arm`).
 */
export function inSleeve(arm, soup, by, [open, shut]) {
  const { o, up } = arm.frame;
  const out = soup.clone();
  for (let c = 0; c < out.zone.length; c += 1) {
    const d = out.pos.slice(c * 3, c * 3 + 3).map((v, k) => v - o.getComponent(k));
    const h = d[0] * up.x + d[1] * up.y + d[2] * up.z;
    const off = d.map((v, k) => v - h * up.getComponent(k));
    const r = Math.hypot(...off);
    const less = (by * smooth(open, shut, h / arm.length)) / Math.max(r, 0.02);
    for (let k = 0; k < 3; k += 1) out.pos[c * 3 + k] -= off[k] * less;
  }
  return out;
}
/**
 * Weights of one layer evened out round the shoulder joint: a lowered arm then bends the cloth in one soft fold. As sharp as on the body, the few long
 * triangles of a garment turn over in the arm pit and leave black splinters.
 */
export function softFold(kit, soup, rounds = 3) {
  const { o, up } = kit.frames.upperarm;
  const out = soup.clone();
  const key = (c) => [0, 1, 2].map((k) => Math.round(out.pos[c * 3 + k] * 1e4)).join();
  const keys = Array.from({ length: out.zone.length }, (_, c) => key(c));
  let own = new Map();
  const near = new Map();
  keys.forEach((k, c) => {
    if (!own.has(k))
      own.set(k, new Map([0, 1, 2, 3].map((i) => [out.joint[c * 4 + i], out.weight[c * 4 + i]])));
    if (!near.has(k)) near.set(k, new Set());
    for (const d of [1, 2]) near.get(k).add(keys[c - (c % 3) + ((c + d) % 3)]);
  });
  const share = new Map();
  keys.forEach((k, c) => {
    const p = new Vector3(...out.pos.slice(c * 3, c * 3 + 3));
    const h = Math.abs(p.x) < 1e-3 ? -1 : p.sub(o).dot(up);
    share.set(k, smooth(-0.1, -0.05, h) * smooth(0.13, 0.08, h));
  });
  for (let round = 0; round < rounds; round += 1) {
    const next = new Map();
    for (const [k, mix] of own) {
      const by = share.get(k) * 0.7;
      const sum = new Map([...mix].map(([j, w]) => [j, w * (1 - by)]));
      const list = [...near.get(k)];
      for (const other of list)
        for (const [j, w] of own.get(other)) sum.set(j, (sum.get(j) ?? 0) + (w * by) / list.length);
      next.set(k, sum);
    }
    own = next;
  }
  keys.forEach((k, c) => {
    if (share.get(k) === 0) return;
    const top = [...own.get(k)].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 4);
    const all = top.reduce((sum, [, w]) => sum + w, 0);
    for (let i = 0; i < 4; i += 1) {
      out.joint[c * 4 + i] = top[i]?.[0] ?? 0;
      out.weight[c * 4 + i] = (top[i]?.[1] ?? 0) / all;
    }
  });
  // The baked shade takes the rest pose, where the pit sees no light at all: brighter there, or a lifted arm shows a black hollow.
  const pit = o.clone().addScaledVector(up, 0.07);
  pit.x -= 0.05;
  for (let c = 0; c < out.zone.length; c += 1)
    out.shade[c] *=
      1 +
      0.45 * smooth(0.13, 0.04, pit.distanceTo(new Vector3(...out.pos.slice(c * 3, c * 3 + 3))));
  // In the rest pose the pit sees nothing, yet a raised arm opens it.
  return out.stay(([x, y, z]) => Math.hypot(x - o.x, y - o.y, z - o.z) < 0.22);
}
/** `y` not above `lid`, with a round bend of `soft` metres instead of an edge. */
const under = (y, lid, soft) => {
  const over = y - lid + soft;
  if (over <= 0) return y;
  return over >= 2 * soft ? lid : y - over ** 2 / (4 * soft);
};
/**
 * A garment cut to the figure, one layer from the belt (`low`) over breast, back and shoulders to `armTo` m down the arm: the body itself, eased in
 * front to one round form (`loose`). One layer has nothing under it that could come through. A left half that is mirrored.
 */
export async function fitted(
  kit,
  { zone, low, gap = 0.0095, ease = 0.003, triangles = 1080, armTo = 0.055, notch = 0 },
) {
  const { o, up } = kit.frames.upperarm;
  const torso = kit.charts.torso.frame;
  const cut = loose(kit, kit.charts.torso, ease);
  const whole = await kit.skinTight(
    (j) => /^(spine|clavicle|upperarm|pelvis|neck)/.test(j),
    gap,
    triangles,
    // Closed along sharp folds: a hairline crack in the arm pit opens when the arm moves.
    true,
  );
  const names = kit.rig.joints;
  const down = ([x, y, z]) => (x - o.x) * up.x + (y - o.y) * up.y + (z - o.z) * up.z;
  /** Share of a corner that belongs to the arm: only there the cloth ends. */
  const armOf = (soup, c) => {
    let sum = 0;
    for (let k = c * 4; k < c * 4 + 4; k += 1)
      if (/^(upper|lower)arm/.test(names[soup.joint[k]])) sum += soup.weight[k];
    return sum;
  };
  /** Metres a corner has to go back up the arm. */
  const beyond = (soup, c) => {
    const far = down(soup.pos.slice(c * 3, c * 3 + 3)) - armTo;
    return far > 0 ? far * smooth(0.25, 0.55, armOf(soup, c)) : 0;
  };
  /** Metres a place lies outside of a standing collar round the neck. */
  const outside = (x, z) => {
    const { o: n } = kit.charts.neck.frame;
    const around = Math.atan2(x - n.x, z - n.z) / RAD;
    return Math.hypot(x - n.x, z - n.z) - kit.charts.neck.r(around, kit.y.neck) - 0.012;
  };
  /**
   * Height the cloth ends at round the neck, with a notch at the throat; from the collar outwards it is only a lid that eases the slope of the shoulder.
   * Nothing is left out there: strong shoulders rise above the neck joint far outside of the collar.
   */
  const top = (x, z) => {
    const ahead = cos(Math.atan2(x - torso.o.x, z - torso.o.z) / RAD);
    return (
      kit.y.neck +
      0.006 +
      // Behind the collar stands higher, there the cloth goes up into it.
      0.01 * smooth(0.2, -0.2, ahead) +
      0.018 * smooth(0, 0.06, outside(x, z)) -
      notch * smooth(0.86, 0.985, ahead)
    );
  };
  const out = whole
    .filter(
      ([, y], t) =>
        y > low &&
        [0, 1, 2].some((k) => {
          const [px, py, pz] = whole.pos.slice((t * 3 + k) * 3, (t * 3 + k) * 3 + 3);
          return py < top(px, pz) || outside(px, pz) > 0;
        }) &&
        [0, 1, 2].some((k) => beyond(whole, t * 3 + k) < 0.012),
    )
    .paint({ zone });
  // One even edge round the arm and the neck instead of the teeth of the triangles.
  for (let c = 0; c < out.zone.length; c += 1) {
    const [px, py, pz] = out.pos.slice(c * 3, c * 3 + 3);
    out.pos[c * 3 + 1] = under(py, top(px, pz), 0.01);
    const far = beyond(out, c);
    const p = new Vector3(px, out.pos[c * 3 + 1], pz);
    if (far > 0) {
      p.addScaledVector(up, -far);
      // It came from near the elbow and must not bend with it any more.
      for (let k = c * 4; k < c * 4 + 4; k += 1)
        if (names[out.joint[k]] === 'lowerarm_l') out.joint[k] = names.indexOf('upperarm_l');
    }
    // It ends inside of the sleeve that comes out of it, so a raised arm never lifts the edge.
    const share =
      smooth(0.4, 0.8, armOf(out, c)) * smooth(armTo - 0.03, armTo - 0.004, down([p.x, p.y, p.z]));
    if (share > 0) {
      const axis = o.clone().addScaledVector(up, down([p.x, p.y, p.z]));
      p.sub(axis);
      p.multiplyScalar(1 - (0.009 * share) / Math.max(p.length(), 0.02)).add(axis);
    } else if (far <= 0) continue;
    // Back up the arm is upwards, too: the height goes along, or a tongue of cloth hangs out under the sleeve.
    for (const [i, v] of p.toArray().entries()) out.pos[c * 3 + i] = v;
  }
  for (let c = 0; c < out.zone.length; c += 1) {
    const [x, y, z] = out.pos.slice(c * 3, c * 3 + 3);
    const [dx, dz] = [x - torso.o.x, z - torso.o.z];
    const r = Math.hypot(dx, dz);
    const share =
      smooth(o.x * 0.95, o.x * 0.7, Math.abs(x)) *
      smooth(kit.y.shoulder + 0.02, kit.y.shoulder - 0.05, y);
    const want = cut.r(Math.atan2(dx, dz) / RAD, y) + gap;
    if (share === 0 || want <= r) continue;
    const k = lerp(r, want, share) / r;
    out.pos[c * 3] = torso.o.x + dx * k;
    out.pos[c * 3 + 2] = torso.o.z + dz * k;
  }
  return kit.computeNormals(out.stay(), 75);
}
/** Pulls the front edge of a hood down over the forehead by `by` metres: no bald brow under it. */
export function brow(kit, hood, by = 0.024) {
  const { min, max } = kit.headBox;
  const cz = (min[2] + max[2]) / 2 - 0.012;
  const out = hood.clone();
  for (let c = 0; c < out.zone.length; c += 1) {
    const [x, y, z] = out.pos.slice(c * 3, c * 3 + 3);
    const k =
      smooth(cz + 0.055, cz + 0.105, z) *
      smooth(max[1] - 0.115, max[1] - 0.06, y) *
      smooth(max[1] + 0.012, max[1] - 0.012, y);
    out.pos[c * 3 + 1] = y - by * k * (1 - 0.5 * smooth(0.04, 0.1, Math.abs(x)));
  }
  return out;
}
/** Planar coordinates of a head piece seen from the front, its own outline fills the cell; the back keeps its cell. */
export function faceOn(kit, soup, cell, { zone = 'paint', back = -0.25 } = {}) {
  const out = soup.clone();
  const { min, max } = soup.bounds();
  const bands = Array.from({ length: 24 }, () => 0.02);
  const band = (y) => clamp(((y - min[1]) / (max[1] - min[1])) * 23.999, 0, 23.999);
  for (let c = 0; c < soup.zone.length; c += 1)
    bands[Math.floor(band(soup.pos[c * 3 + 1]))] = Math.max(
      bands[Math.floor(band(soup.pos[c * 3 + 1]))],
      Math.abs(soup.pos[c * 3]),
    );
  const wide = (y) => {
    const b = band(y) - 0.5;
    const i = clamp(Math.floor(b), 0, 22);
    return lerp(bands[i], bands[i + 1], clamp(b - i));
  };
  for (let t = 0; t < out.triangles; t += 1) {
    if ((soup.nrm[t * 9 + 2] + soup.nrm[t * 9 + 5] + soup.nrm[t * 9 + 8]) / 3 < back) continue;
    for (let c = t * 3; c < t * 3 + 3; c += 1) {
      const [x, y] = soup.pos.slice(c * 3, c * 3 + 2);
      const [u, v] = kit.atlas.at(
        cell,
        0.5 + 0.49 * clamp(x / wide(y), -1, 1),
        (y - min[1]) / (max[1] - min[1]),
      );
      out.uv[c * 2] = u;
      out.uv[c * 2 + 1] = v;
      out.zone[c] = zoneId(zone);
    }
  }
  return out;
}
/** Chart for a low cloth collar: on the collar bones below, close around the neck above. */
export function collarChart(kit) {
  const { close } = neckCharts(kit);
  const { neck } = kit.charts;
  const y = kit.y.neck;
  return shape(close, (r, a, h) => lerp(r, neck.r(a, h) + 0.012, smooth(y - 0.045, y + 0.018, h)));
}
/** Cut of a vest: covers the shoulders (a breastplate leaves them to the pauldrons). */
export const VEST = [
  [0, 88],
  [0.35, 90],
  [0.6, 80],
  [1, 68],
];
