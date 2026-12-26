// Own geometry: charts around the body and the plate that lives on a chart. All in the AUTHOR space (rig.js).
//
//   const torso = field(bodyTree, yFrame([0, 1.2, -0.02]), { h: [-0.35, 0.4] });      // measures the body once
//   out.add(plate(kit, { chart: torso, a: [-80, 80], h: [-0.2, 0.25], zone: 'steel', ... }));
//
// Angles: 0 = forward (+Z), 90 = the figure's left (+X), 180 = back. Heights h: metres along the chart's axis.
import { THREE } from './env.js';
import { computeNormals, Soup, zoneId } from './geo.js';
import { lock } from './lock.js';

const { Vector3 } = THREE;
const RAD = Math.PI / 180;
export const clamp = (x, a = 0, b = 1) => Math.min(Math.max(x, a), b);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Tent 0..1..0 with its top at `at`. */
export const tent = (x, at = 0.5) => (x < at ? x / at : (1 - x) / (1 - at));
/** Piecewise linear curve through `[[x, y], ...]`. */
export const curve = (points) => (x) => {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i += 1) {
    if (x <= points[i][0]) {
      return lerp(
        points[i - 1][1],
        points[i][1],
        (x - points[i - 1][0]) / (points[i][0] - points[i - 1][0]),
      );
    }
  }
  return points[points.length - 1][1];
};

// ---- frames and charts ------------------------------------------------------------------------

/** Vertical axis through `origin`. */
export function yFrame(origin) {
  return {
    o: new Vector3(...origin),
    up: new Vector3(0, 1, 0),
    fwd: new Vector3(0, 0, 1),
    side: new Vector3(1, 0, 0),
  };
}

/** Axis from joint position `from` to `to` (h grows that way); angle 0 stays the body's `front`, 90 its left (+X). */
export function boneFrame(from, to, front = [0, 0, 1]) {
  const up = to.clone().sub(from).normalize();
  const fwd = new Vector3(...front);
  fwd.addScaledVector(up, -fwd.dot(up)).normalize();
  const side = new Vector3(1, 0, 0).addScaledVector(up, -up.x);
  side.addScaledVector(fwd, -side.dot(fwd)).normalize();
  return { o: from.clone(), up, fwd, side, length: to.distanceTo(from) };
}

/** Direction of an angle (degrees) in a frame. */
const dirOf = (frame, a) =>
  frame.fwd
    .clone()
    .multiplyScalar(Math.cos(a * RAD))
    .addScaledVector(frame.side, Math.sin(a * RAD));

/**
 * Cylindrical chart measured on a surface: r(angle, h) = the outermost point of `tree` around the frame's axis, holes
 * filled, smoothed `rounds` times but never below the surface. `reach` keeps other limbs out.
 */
export function field(tree, frame, { h: [h0, h1], reach = 0.45, na = 72, nh = 40, rounds = 3 }) {
  const grid = new Float64Array(na * nh).fill(NaN);
  for (let j = 0; j < nh; j += 1) {
    const h = lerp(h0, h1, j / (nh - 1));
    for (let i = 0; i < na; i += 1) {
      const d = dirOf(frame, (i / na) * 360);
      const p = frame.o.clone().addScaledVector(frame.up, h).addScaledVector(d, reach);
      const hit = tree.ray(p.x, p.y, p.z, -d.x, -d.y, -d.z, reach);
      if (hit) grid[j * na + i] = reach - hit.t;
    }
  }
  const at = (i, j) => grid[clamp(j, 0, nh - 1) * na + (((i % na) + na) % na)];
  // Holes: mean of the known neighbours, ring by ring.
  for (let round = 0; round < na && grid.some(Number.isNaN); round += 1) {
    const next = grid.slice();
    for (let j = 0; j < nh; j += 1) {
      for (let i = 0; i < na; i += 1) {
        if (!Number.isNaN(at(i, j))) continue;
        const near = [at(i - 1, j), at(i + 1, j), at(i, j - 1), at(i, j + 1)].filter(
          (v) => !Number.isNaN(v),
        );
        if (near.length > 0) next[j * na + i] = near.reduce((a, b) => a + b, 0) / near.length;
      }
    }
    grid.set(next);
  }
  const raw = grid.slice();
  for (let round = 0; round < rounds; round += 1) {
    const next = grid.slice();
    for (let j = 0; j < nh; j += 1) {
      for (let i = 0; i < na; i += 1) {
        const mean = (at(i - 1, j) + at(i + 1, j) + at(i, j - 1) + at(i, j + 1) + at(i, j)) / 5;
        next[j * na + i] = Math.max(mean, raw[j * na + i]);
      }
    }
    grid.set(next);
  }
  const r = (a, h) => {
    const x = ((((a % 360) + 360) % 360) / 360) * na;
    const y = clamp((h - h0) / (h1 - h0)) * (nh - 1);
    const i = Math.floor(x);
    const j = Math.min(Math.floor(y), nh - 2);
    const fx = x - i;
    const fy = y - j;
    return lerp(lerp(at(i, j), at(i + 1, j), fx), lerp(at(i, j + 1), at(i + 1, j + 1), fx), fy);
  };
  return { frame, r, h: [h0, h1], tree };
}

/** A chart with its radius changed: `shape(chart, (r, a, h) => r + 0.01)`. */
export const shape = (chart, change) => ({ ...chart, r: (a, h) => change(chart.r(a, h), a, h) });

/** Dome chart for helmets: "h" is the elevation in degrees (0 = level with the centre, 90 = top), r from an ellipsoid. */
export function dome(centre, { x, up, front, back, down = up }) {
  const frame = yFrame(centre);
  return {
    frame,
    dome: true,
    r: (a, e) => {
      const c = Math.cos(e * RAD);
      const d = [Math.sin(a * RAD) * c, Math.sin(e * RAD), Math.cos(a * RAD) * c];
      return (
        1 / Math.hypot(d[0] / x, d[1] / (d[1] > 0 ? up : down), d[2] / (d[2] > 0 ? front : back))
      );
    },
  };
}

/** Point of a chart: angle, height (or elevation), extra distance from the axis. */
export function pointOn(chart, a, h, extra = 0) {
  const { frame } = chart;
  const d = dirOf(frame, a);
  const r = chart.r(a, h) + extra;
  if (chart.dome) {
    return frame.o
      .clone()
      .addScaledVector(d, r * Math.cos(h * RAD))
      .addScaledVector(frame.up, r * Math.sin(h * RAD));
  }
  return frame.o.clone().addScaledVector(frame.up, h).addScaledVector(d, r);
}

// ---- skin -------------------------------------------------------------------------------------

/**
 * Weights of a point. `skin`: `'near'` = the nearest point of the chart's limb (cloth, soft leather); `{ spine_03: 1 }` = rigid
 * or a fixed mix; `(p, u, v) => ({ joint: weight })`; `{ near: true, stiff: 0.7 }` = near, pulled to the piece's mean.
 */
function weightsAt(kit, skin, p, u, v, own) {
  const plain = typeof skin === 'function' ? skin(p, u, v) : skin;
  if (plain === 'near' || plain?.near) {
    const tree = plain.tree ?? own ?? kit.trees.torso;
    const hit = tree.closest(p.x, p.y, p.z);
    const mix = new Map();
    for (let c = 0; c < 3; c += 1) {
      for (let k = 0; k < 4; k += 1) {
        const at = (hit.tri * 3 + c) * 4 + k;
        const w = tree.soup.weight[at] * hit.b[c];
        if (w > 0) mix.set(tree.soup.joint[at], (mix.get(tree.soup.joint[at]) ?? 0) + w);
      }
    }
    return mix;
  }
  return new Map(
    Object.entries(plain).map(([name, w]) => {
      const joint = kit.rig.index.get(name);
      if (joint === undefined) throw new Error(`no joint ${name}`);
      return [joint, w];
    }),
  );
}
function top4(mix) {
  const list = [...mix]
    .filter(([, w]) => w > 1e-4)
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
const mixMaps = (list) => {
  const out = new Map();
  for (const [map, share] of list)
    for (const [j, w] of map) out.set(j, (out.get(j) ?? 0) + w * share);
  return out;
};

// ---- the plate --------------------------------------------------------------------------------

/**
 * A patch of armour or cloth on a chart.
 *
 * Outline: `a: [from, to]` degrees and `h: [from, to]` metres; each end a number or a function (a-ends of v, h-ends of
 *   u), so edges can be curved, pointed or zigzag. Or `map(u, v) => [a, h]` for straps. u runs with the angle, v with h.
 * Form: `nu`, `nv` cells, `gap` m above the surface, `relief(u, v, a, h) => m` on top, `flare` = relief along the
 *   chart's radius instead of the surface normal, `thick` m of the visible edge, `crease` degrees of sharp edges.
 * Edges: `edge: { top|bottom|left|right|all: { w, h, zone, step } }` = trim `w` m wide that rises to `h` m at the rim
 *   (`step: true` = a flat raised band, one more row of triangles; `cell` = the rim and its wall take the middle of this
 *   cell instead of the trim: a line that glows, `ember`). `bevel` m = a bright bevel on the other edges.
 *   `closed: true` = a full ring (no left and right edge). `wall` = the edges that show the plate's thickness (`true`,
 *   `false` or `['bottom', ...]`): leave out what another plate hides.
 * `lining`: zone of an inner side (tassets, skirts, pauldrons that show it).
 * Look: `zone`, `cell` (atlas material), `scale` m that one cell covers, or `fit: true` = the cell stretched over the
 *   plate, `repeat: [nu, nv]` = the cell tiled, `shade(u, v)`.
 * `skin`: see weightsAt. `rivets: [[u, v], ...]` with `rivet: { r, zone }`.
 */
export function plate(kit, spec) {
  const {
    chart,
    a = [0, 360],
    h = [0, 0.1],
    map,
    nu = 8,
    nv = 4,
    gap = 0.006,
    relief,
    flare,
    thick = 0.006,
    crease = 38,
    edge = {},
    bevel = 0,
    closed = false,
    wall = true,
    lining,
    zone = 'steel',
    cell = 'steel',
    scale = 0.3,
    fit = false,
    repeat,
    shade,
    skin = 'near',
    rivets = [],
    rivet = {},
    smoothSkin = 2,
    uLines,
    vLines,
    wallShade = 1.1,
  } = spec;
  const val = (x, t) => (typeof x === 'function' ? x(t) : x);
  const chartAt =
    map ??
    ((u, v) => {
      const h0 = val(h[0], u);
      const h1 = val(h[1], u);
      return [lerp(val(a[0], v), val(a[1], v), u), lerp(h0, h1, v)];
    });
  const base = (u, v) => {
    const [ang, hh] = chartAt(u, v);
    return pointOn(chart, ang, hh, gap + (flare ? flare(u, v, ang, hh) : 0));
  };
  // Size of the plate (m) to turn metric widths into u and v.
  const length = (points) =>
    points.slice(1).reduce((sum, p, i) => sum + p.distanceTo(points[i]), 0);
  const ts = Array.from({ length: 13 }, (_, i) => i / 12);
  const sizeU = Math.max(length(ts.map((t) => base(t, 0.5))), 1e-3);
  const sizeV = Math.max(length(ts.map((t) => base(0.5, t))), 1e-3);

  const edgeOf = (name) => edge[name] ?? edge.all;
  const lines = (count, size, start, end, given) => {
    const border = (e) =>
      e
        ? e.step
          ? [0, e.w - Math.min(e.w * 0.25, 0.003), e.w]
          : [0, e.w]
        : bevel > 0
          ? [0, bevel]
          : [0];
    const lo = (start === null ? [0] : border(start)).map((m) => Math.min(m / size, 0.45));
    const hi = (end === null ? [0] : border(end))
      .map((m) => 1 - Math.min(m / size, 0.45))
      .reverse();
    const from = lo[lo.length - 1];
    const to = hi[0];
    const inner = given
      ? given.filter((t) => t > from + 1e-4 && t < to - 1e-4)
      : Array.from({ length: count - 1 }, (_, i) => lerp(from, to, (i + 1) / count));
    return { t: [...lo, ...inner, ...hi], lo: lo.length - 1, hi: hi.length - 1 };
  };
  const U = lines(
    nu,
    sizeU,
    closed ? null : edgeOf('left'),
    closed ? null : edgeOf('right'),
    uLines,
  );
  const V = lines(nv, sizeV, edgeOf('bottom'), edgeOf('top'), vLines);
  if (repeat) {
    // The tiles of a repeated cell must end on grid lines.
    for (const [axis, count] of [
      [U, repeat[0]],
      [V, repeat[1]],
    ]) {
      for (let k = 1; k < count; k += 1) {
        const t = k / count;
        const at = axis.t.findIndex((x) => x >= t - 1e-6);
        if (Math.abs(axis.t[at] - t) < 1e-6) continue;
        const near = Math.abs(axis.t[at] - t) < Math.abs(axis.t[at - 1] - t) ? at : at - 1;
        if (
          near > axis.lo &&
          near < axis.t.length - 1 - axis.hi &&
          Math.abs(axis.t[near] - t) < 0.35 / axis.t.length
        )
          axis.t[near] = t;
        else axis.t.splice(at, 0, t);
      }
    }
  }
  const NU = U.t.length;
  const NV = V.t.length;
  /** Height and zone of the border profile at line `i` of an axis. */
  const profile = (axis, i, low, high, open) => {
    if (open) return { h: 0 };
    const last = axis.t.length - 1;
    const side =
      i <= axis.lo ? [low, i, axis.lo] : i >= last - axis.hi ? [high, last - i, axis.hi] : null;
    if (!side) return { h: 0 };
    const [e, k] = side;
    if (!e) return { h: k === 0 && bevel > 0 ? -bevel * 0.8 : 0 };
    if (!e.step) return { h: k === 0 ? e.h : 0 };
    return { h: k === 0 ? e.h * 0.8 : k === 2 ? 0 : e.h };
  };
  const EPS = 1e-3;
  const normalAt = (u, v) => {
    const du = base(clamp(u + EPS), v).sub(base(clamp(u - EPS), v));
    const dv = base(u, clamp(v + EPS)).sub(base(u, clamp(v - EPS)));
    if (du.lengthSq() < 1e-14 || dv.lengthSq() < 1e-14)
      return base(u, v).sub(chart.frame.o).normalize();
    const n = du.cross(dv).normalize();
    const [ang, hh] = chartAt(u, v);
    const out = pointOn(chart, ang, hh, 1).sub(pointOn(chart, ang, hh, 0));
    return n.dot(out) < 0 ? n.negate() : n;
  };
  // Vertices.
  const verts = [];
  for (let j = 0; j < NV; j += 1) {
    for (let i = 0; i < NU; i += 1) {
      const u = U.t[i];
      const v = V.t[j];
      const [ang, hh] = chartAt(u, v);
      const n = normalAt(u, v);
      const pu = profile(U, i, edgeOf('left'), edgeOf('right'), closed);
      const pv = profile(V, j, edgeOf('bottom'), edgeOf('top'), false);
      const up = Math.abs(pu.h) > Math.abs(pv.h) ? pu.h : pv.h;
      const raised = Math.max(pu.h, pv.h) > 0 ? Math.max(pu.h, pv.h) : up;
      const p = base(u, v).addScaledVector(n, (relief ? relief(u, v, ang, hh) : 0) + raised);
      verts.push({ p, n, u, v });
    }
  }
  // Weights, smoothed over the grid, optionally pulled to their mean.
  let maps = verts.map(({ p, u, v }) => weightsAt(kit, skin, p, u, v, chart.tree));
  const near = skin === 'near' || (typeof skin === 'object' && skin.near);
  if (near) {
    for (let round = 0; round < smoothSkin; round += 1) {
      maps = maps.map((own, k) => {
        const i = k % NU;
        const j = Math.floor(k / NU);
        const list = [[own, 2]];
        const wrap = (x) => (closed ? (x + NU - 1) % (NU - 1) : x);
        for (const [x, y] of [
          [wrap(i - 1), j],
          [wrap(i + 1), j],
          [i, j - 1],
          [i, j + 1],
        ]) {
          if (x >= 0 && x < NU && y >= 0 && y < NV) list.push([maps[y * NU + x], 1]);
        }
        return mixMaps(list.map(([m, w]) => [m, w / list.reduce((s, [, q]) => s + q, 0)]));
      });
    }
    if (closed) for (let j = 0; j < NV; j += 1) maps[j * NU + NU - 1] = maps[j * NU];
  }
  if (typeof skin === 'object' && skin.stiff) {
    const mean = mixMaps(maps.map((m) => [m, 1 / maps.length]));
    maps = maps.map((m) =>
      mixMaps([
        [m, 1 - skin.stiff],
        [mean, skin.stiff],
      ]),
    );
  }
  verts.forEach((vert, k) => Object.assign(vert, top4(maps[k])));
  // A ring closes exactly: its last column is its first one.
  if (closed) for (let j = 0; j < NV; j += 1) verts[j * NU + NU - 1] = { ...verts[j * NU], u: 1 };

  const soup = new Soup();
  lock.batch += 1;
  const name = `p${lock.batch}`;
  let cell_ = 0;
  const uvOf = uvMapper(kit, { cell, fit, repeat, scale, sizeU, sizeV, seed: kit.seed() });
  const push = (list, zoneName, bright, group, uvs) => {
    list.forEach((vert, k) => {
      soup.pos.push(vert.p.x, vert.p.y, vert.p.z);
      soup.nrm.push(0, 0, 1);
      soup.uv.push(...uvs[k]);
      soup.joint.push(...vert.joint);
      soup.weight.push(...vert.weight);
      soup.zone.push(zoneId(zoneName));
      soup.shade.push(bright * (shade ? shade(vert.u, vert.v) : 1));
    });
    soup.group.push(group);
    soup.pair.push(0);
    soup.tag.push(`${name}.${cell_}`);
    soup.cut.push(0);
  };
  const degenerate = (x, y, z) =>
    new Vector3().crossVectors(y.p.clone().sub(x.p), z.p.clone().sub(x.p)).lengthSq() < 1e-16;
  // The winding that looks outward (measured once: charts and mirrored maps differ).
  const flip = (() => {
    let sum = 0;
    for (let j = 0; j + 1 < NV; j += 1) {
      for (let i = 0; i + 1 < NU; i += 1) {
        const q = verts[j * NU + i];
        const e1 = verts[j * NU + i + 1].p.clone().sub(q.p);
        const e2 = verts[(j + 1) * NU + i + 1].p.clone().sub(q.p);
        sum += e1.cross(e2).dot(q.n);
      }
    }
    return sum < 0;
  })();
  const quad = (q, zoneName, bright, group, uvs, turned = false) => {
    const order =
      flip !== turned
        ? [
            [0, 2, 1],
            [0, 3, 2],
          ]
        : [
            [0, 1, 2],
            [0, 2, 3],
          ];
    for (const tri of order) {
      const list = tri.map((k) => q[k]);
      cell_ += 1;
      if (!degenerate(...list))
        push(
          list,
          zoneName,
          bright,
          group,
          tri.map((k) => uvs[k]),
        );
    }
  };
  const trimUv = uvMapper(kit, { cell: 'trim', scale: 0.12, sizeU, sizeV, seed: kit.seed() });
  /** One point of the cell: a line has one brightness, and its triangles share their corners. */
  const lineUv = (name) => () => kit.atlas.at(name, 0.5, 0.5);
  for (let j = 0; j + 1 < NV; j += 1) {
    for (let i = 0; i + 1 < NU; i += 1) {
      const q = [
        verts[j * NU + i],
        verts[j * NU + i + 1],
        verts[(j + 1) * NU + i + 1],
        verts[(j + 1) * NU + i],
      ];
      const sides = [];
      if (!closed) {
        if (i < U.lo) sides.push(edgeOf('left') ?? 'bevel');
        if (i >= NU - 1 - U.hi) sides.push(edgeOf('right') ?? 'bevel');
      }
      if (j < V.lo) sides.push(edgeOf('bottom') ?? 'bevel');
      if (j >= NV - 1 - V.hi) sides.push(edgeOf('top') ?? 'bevel');
      const trim = sides.find((s) => s !== 'bevel');
      const mid = [(q[0].u + q[2].u) / 2, (q[0].v + q[2].v) / 2];
      if (trim) {
        const uvAt = trim.cell ? lineUv(trim.cell) : trimUv;
        quad(
          q,
          trim.zone ?? 'trim',
          trim.shade ?? 1,
          1,
          q.map((x) => uvAt(x.u, x.v, mid)),
        );
      } else {
        quad(
          q,
          zone,
          sides.length > 0 ? 1.3 : 1,
          0,
          q.map((x) => uvOf(x.u, x.v, mid)),
        );
      }
    }
  }
  // Side walls: the plate's thickness, running a little under it.
  const rim = [];
  const walls = Array.isArray(wall)
    ? new Set(wall)
    : new Set(wall ? ['top', 'bottom', 'left', 'right'] : []);
  if (closed) {
    walls.delete('left');
    walls.delete('right');
  }
  const inner = verts.map((x) => ({ ...x, p: x.p.clone().addScaledVector(x.n, -thick) }));
  const wallRun = (ids, name, turned) => {
    if (!walls.has(name)) return;
    const e = edgeOf(name);
    for (let k = 0; k + 1 < ids.length; k += 1) {
      const [x, y] = [ids[k], ids[k + 1]];
      const q = [verts[x], verts[y], inner[y], inner[x]];
      rim.push([q, e?.zone ?? zone, turned, e?.cell]);
    }
  };
  const row = (j) => Array.from({ length: NU }, (_, i) => j * NU + i);
  const column = (i) => Array.from({ length: NV }, (_, j) => j * NU + i);
  wallRun(row(0), 'bottom', true);
  wallRun(row(NV - 1), 'top', false);
  wallRun(column(0), 'left', false);
  wallRun(column(NU - 1), 'right', true);
  for (const [q, name, turned, line] of rim) {
    const uvAt = line ? lineUv(line) : uvOf;
    const mid = [(q[0].u + q[1].u) / 2, (q[0].v + q[1].v) / 2];
    quad(
      q,
      name,
      wallShade,
      2,
      q.map((x) => uvAt(x.u, x.v, mid)),
      turned,
    );
  }
  if (lining) {
    for (let j = V.lo; j + 1 < NV - V.hi; j += 1) {
      for (let i = U.lo; i + 1 < NU - U.hi; i += 1) {
        const pick = (x, y) => {
          // The outer ring of the lining reaches the edge.
          const xx = !closed && x === U.lo ? 0 : !closed && x === NU - 1 - U.hi ? NU - 1 : x;
          const yy = y === V.lo ? 0 : y === NV - 1 - V.hi ? NV - 1 : y;
          return inner[yy * NU + xx];
        };
        const q = [pick(i, j), pick(i + 1, j), pick(i + 1, j + 1), pick(i, j + 1)];
        const mid = [(q[0].u + q[2].u) / 2, (q[0].v + q[2].v) / 2];
        quad(
          q,
          lining,
          0.5,
          3,
          q.map((x) => uvOf(x.u, x.v, mid)),
          true,
        );
      }
    }
  }
  computeNormals(soup, crease);

  if (rivets.length > 0) {
    const sample = (u, v) => {
      const i = clamp(U.t.findIndex((x) => x > u) - 1, 0, NU - 2);
      const j = clamp(V.t.findIndex((x) => x > v) - 1, 0, NV - 2);
      const n = normalAt(u, v);
      const [ang, hh] = chartAt(u, v);
      const p = base(u, v).addScaledVector(n, relief ? relief(u, v, ang, hh) : 0);
      const { joint, weight } = verts[j * NU + i];
      return { p, n, joint, weight };
    };
    for (const [u, v] of rivets) soup.add(stud(kit, sample(u, v), rivet));
  }
  return soup;
}

/** A rivet: a low six-sided dome. `at` = { p, n, joint, weight }. 6 triangles. */
function stud(kit, at, { r = 0.0055, high = 0.75, zone = 'trim', sides = 6 } = {}) {
  const soup = new Soup();
  const helper = Math.abs(at.n.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
  const x = new Vector3().crossVectors(helper, at.n).normalize();
  const y = new Vector3().crossVectors(at.n, x);
  const [s, t] = kit.atlas.at('trim', 0.5, 0.5);
  const ring = Array.from({ length: sides }, (_, k) => {
    const d = x
      .clone()
      .multiplyScalar(Math.cos((k / sides) * 2 * Math.PI))
      .addScaledVector(y, Math.sin((k / sides) * 2 * Math.PI));
    return {
      p: at.p.clone().addScaledVector(d, r).addScaledVector(at.n, -0.0006),
      n: d.clone().addScaledVector(at.n, 0.55).normalize(),
      s: 0.75,
    };
  });
  const top = { p: at.p.clone().addScaledVector(at.n, r * high), n: at.n, s: 1.35 };
  for (let k = 0; k < sides; k += 1) {
    for (const c of [ring[k], ring[(k + 1) % sides], top]) {
      soup.pos.push(c.p.x, c.p.y, c.p.z);
      soup.nrm.push(c.n.x, c.n.y, c.n.z);
      soup.uv.push(s, t);
      soup.joint.push(...at.joint);
      soup.weight.push(...at.weight);
      soup.zone.push(zoneId(zone));
      soup.shade.push(c.s);
    }
    soup.group.push(0);
    soup.pair.push(0);
  }
  return soup;
}

/** (u, v, quad middle) -> atlas uv of a material cell. */
function uvMapper(kit, { cell, fit, repeat, scale, sizeU, sizeV, seed }) {
  if (repeat) {
    return (u, v, mid) => {
      const tile = [
        Math.min(Math.floor(mid[0] * repeat[0]), repeat[0] - 1),
        Math.min(Math.floor(mid[1] * repeat[1]), repeat[1] - 1),
      ];
      return kit.atlas.at(cell, clamp(u * repeat[0] - tile[0]), clamp(v * repeat[1] - tile[1]));
    };
  }
  if (fit) return (u, v) => kit.atlas.at(cell, u, v);
  // Metric: the plate cuts a window of its own size out of the cell; a bigger plate is squeezed into it.
  const wu = Math.min(sizeU / scale, 1);
  const wv = Math.min(sizeV / scale, 1);
  const su = ((seed * 0.618) % 1) * (1 - wu);
  const sv = ((seed * 0.414) % 1) * (1 - wv);
  return (u, v) => kit.atlas.at(cell, su + u * wu, sv + v * wv);
}

/**
 * A strap along a path of [angle, h] points on a chart: `width` m, slightly domed. `buckle` = u where a buckle sits.
 */
export function strap(
  kit,
  { chart, path, width = 0.03, zone = 'leather', cell = 'leather', nu = 12, buckle, ...rest },
) {
  const point = (t) => {
    const s = clamp(t) * (path.length - 1);
    const i = Math.min(Math.floor(s), path.length - 2);
    return [lerp(path[i][0], path[i + 1][0], s - i), lerp(path[i][1], path[i + 1][1], s - i)];
  };
  // Width across the path, in (degrees, metres) at the local radius.
  const map = (u, v) => {
    const [a0, h0] = point(u - 0.01);
    const [a1, h1] = point(u + 0.01);
    const [ang, hh] = point(u);
    const k = chart.r(ang, hh) * RAD;
    const dx = (a1 - a0) * k;
    const dy = h1 - h0;
    const l = Math.hypot(dx, dy) || 1;
    const off = (v - 0.5) * width;
    return [ang - ((dy / l) * off) / k, hh + (dx / l) * off];
  };
  const out = plate(kit, {
    chart,
    map,
    nu,
    nv: 2,
    zone,
    cell,
    scale: 0.16,
    thick: 0.006,
    bevel: 0.003,
    gap: 0.004,
    ...rest,
  });
  if (buckle !== undefined) {
    const s = width * 1.35;
    const half = (s * 0.42) / (chart.r(...point(buckle)) * RAD);
    const [ang, hh] = point(buckle);
    out.add(
      plate(kit, {
        chart,
        a: [ang - half, ang + half],
        h: [hh - s / 2, hh + s / 2],
        nu: 1,
        nv: 1,
        zone,
        cell,
        gap: (rest.gap ?? 0.004) + 0.003,
        edge: { all: { w: s * 0.17, h: 0.005, zone: 'trim' } },
        thick: 0.006,
        skin: rest.skin ?? 'near',
      }),
    );
  }
  return out;
}

/**
 * A fur band around a limb: rings of painted hair with a ragged lower edge, one over the other. `h` = [upper, lower]
 * on the chart; about 100-140 triangles for `rings: 2`.
 */
export function furBand(
  kit,
  {
    chart,
    h: [from, to],
    a = [0, 360],
    teeth = 14,
    rings = 2,
    puff = 0.022,
    gap = 0.012,
    zone = 'fur',
    skin = 'near',
    ragged = 0.018,
  },
) {
  const out = new Soup();
  const down = to > from ? 1 : -1;
  for (let r = 0; r < rings; r += 1) {
    const start = lerp(from, to, (r * 0.62) / rings);
    const end = lerp(from, to, rings === 1 ? 1 : 0.62 + (0.38 * r) / (rings - 1));
    const phase = r % 2 ? 0.5 : 0;
    const long = Array.from({ length: teeth + 1 }, () => 0.55 + 0.9 * kit.random());
    // Every second line is a tip.
    const rag = (u) => {
      const x = u * teeth + phase;
      const k = Math.floor(x);
      return ragged * long[k % teeth] * (1 - Math.abs(2 * (x - k) - 1));
    };
    const lines = Array.from({ length: teeth * 2 - 1 }, (_, i) => (i + 1) / (teeth * 2));
    const closed = a[1] - a[0] >= 360;
    const ring = plate(kit, {
      chart,
      closed,
      a,
      h: [
        (u) => start - down * 0.004 * long[Math.floor(u * teeth) % teeth],
        (u) => end + down * (rag(u) - ragged * 0.4),
      ],
      uLines: lines,
      nv: 2,
      gap: gap - r * 0.003,
      relief: (u, v) =>
        puff *
        (Math.sin(Math.PI * Math.min(v * 0.8 + 0.2, 1)) * 0.9 + 0.1) *
        (0.85 + 0.3 * long[Math.floor(u * teeth) % teeth]),
      zone,
      cell: 'fur',
      repeat: [3, 1],
      crease: 75,
      wall: false,
      skin,
      shade: (u, v) => lerp(0.72, 1.15, v) * (r === rings - 1 ? 0.92 : 1),
    });
    out.add(ring);
  }
  return out;
}
