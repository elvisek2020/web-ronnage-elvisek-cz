// Lumps of broken rock: convex bodies cut by planes, every face with a piece of painted rock of its own (so no seam, no mirror and no net), and
// straps that lie taut around whatever is there.
import { Tree } from '../lib/geo.js';
import { add, clamp, cross, dot, lerp, mix, rnd, unit } from './geo.js';

/** Polygon of plane `i` inside of all the others: planes = [{ n, d }], n . x <= d. */
function face(planes, i) {
  const { n, d } = planes[i];
  const u = unit(cross(Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], n));
  const v = cross(n, u);
  const o = n.map((x) => x * d);
  let list = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([a, b]) => add(add(o, u, a), v, b));
  for (let k = 0; k < planes.length && list.length > 2; k += 1) {
    if (k === i) continue;
    const h = (p) => dot(planes[k].n, p) - planes[k].d;
    const next = [];
    for (let j = 0; j < list.length; j += 1) {
      const [p, q] = [list[j], list[(j + 1) % list.length]];
      const [a, b] = [h(p), h(q)];
      if (a <= 0) next.push(p);
      if (a * b < 0) next.push(p.map((x, m) => lerp(x, q[m], a / (a - b))));
    }
    list = next;
  }
  // Corners closer than 3 mm become one.
  list = list.filter((p, j) => Math.hypot(...add(p, list[(j + 1) % list.length], -1)) > 0.003);
  return { list, u, v };
}

/**
 * `c` centre, `r` = [rx, ry, rz], `count` planes, `seed`, `chips` = [{ n, k }] corners broken off (k = share of the radius that stays),
 * `skin(n, i)` -> { cell, s: [lo, hi], t: [lo, hi], size (m the patch covers), shade? }.
 */
export function lump(
  piece,
  {
    c,
    r,
    count,
    seed,
    spread = 0.13,
    loose = 0.22,
    chips = [],
    skin,
    rim = 1.32,
    bevel = 0.16,
    seam,
  },
) {
  const support = (n) => Math.hypot(...n.map((x, k) => x * r[k]));
  const planes = Array.from({ length: count }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / count;
    const w = i * 2.399963 + seed;
    const q = Math.sqrt(1 - y * y);
    const n = unit([
      Math.cos(w) * q + loose * rnd(i, seed, 1),
      y + loose * rnd(i, seed, 2),
      Math.sin(w) * q + loose * rnd(i, seed, 3),
    ]);
    return { n, d: support(n) * (0.92 + spread * rnd(i, seed, 4)) };
  });
  for (const { n, k } of chips) planes.push({ n: unit(n), d: support(unit(n)) * k, chip: true });
  planes.forEach((plane, i) => {
    const { list, u, v } = face(planes, i);
    if (list.length < 3) return;
    const mid = list.reduce((m, p) => add(m, p, 1 / list.length), [0, 0, 0]);
    const patch = skin(plane.n, i);
    const turn = rnd(i, seed, 5) * 0.6;
    const uv = (p) => {
      const q = add(p, mid, -1);
      const [a, b] = [dot(q, u), dot(q, v)];
      const [x, y] = [
        a * Math.cos(turn) - b * Math.sin(turn),
        a * Math.sin(turn) + b * Math.cos(turn),
      ];
      const centre = [patch.s, patch.t].map(([lo, hi], k) =>
        lerp(lo, hi, 0.5 + 0.18 * rnd(i, seed, 6 + k)),
      );
      return piece.atlas.at(
        patch.cell,
        clamp(centre[0] + (x / patch.size) * (patch.s[1] - patch.s[0]), ...patch.s),
        clamp(
          centre[1] + (y / (patch.size * (patch.tall ?? 1))) * (patch.t[1] - patch.t[0]),
          ...patch.t,
        ),
      );
    };
    const tone = (patch.shade ?? 1) * (0.94 + 0.12 * rnd(i, seed, 8)) * (plane.chip ? 1.16 : 1);
    const at = (p, shade) => ({ p: add(p, c), uv: uv(p), shade });
    if (seam) {
      // Slabs over fire: a glowing gap between the edge of the face and the slab that stands on it. Every edge is broken in its middle and the
      // gap is wide here and thin there; both neighbours read that from the place, so they fit.
      const hash = (p, k) => 0.5 + 0.5 * rnd(...p.map((x) => Math.round(x * 2500)), k);
      const broken = list.flatMap((p, j) => {
        const q = list[(j + 1) % list.length];
        const m = mix(p, q, 0.5);
        const len = Math.hypot(...add(q, p, -1));
        if (len < 0.02) return [p];
        const e = [0, 1, 2].map((k) => q[k] - p[k]);
        const first = e.find((x) => Math.abs(x) > 1e-4) > 0 ? 1 : -1;
        const t = unit(
          cross(
            unit(m),
            e.map((x) => x * first),
          ),
        );
        return [p, add(m, t, (hash(m, 1) - 0.5) * 0.5 * len)];
      });
      const far = Math.max(...list.map((p) => Math.hypot(...add(p, mid, -1))));
      const inset = (p, k) => {
        const w = add(mid, p, -1);
        return add(p, w, Math.min(k / Math.hypot(...w), 0.5));
      };
      const wide = (p) => seam.wide * (0.3 + 1.7 * hash(p, 2) ** 1.6);
      const glowUv = piece.atlas.at('gem', 0.5, 0.5);
      const hot = (p) => piece.zone(wide(p) > seam.wide ? seam.hot : seam.warm);
      const deep = piece.zone(seam.deep);
      const stone = (p, shade) => ({ p: add(p, c), uv: uv(p), shade: shade * tone });
      const r0 = broken.map((p) => ({ p: add(p, c), uv: glowUv, zone: hot(p) }));
      const r1 = broken.map((p) => ({ p: add(inset(p, wide(p)), c), uv: glowUv, zone: deep }));
      const w0 = broken.map((p) => stone(inset(p, wide(p)), 0.4));
      const w1 = broken.map((p) =>
        stone(add(inset(p, wide(p) + 0.004), plane.n, seam.high * (0.6 + 0.8 * hash(p, 3))), 1.45),
      );
      const top = stone(add(mid, plane.n, seam.high + 0.07 * far), 0.85);
      const [g1, g2] = [piece.group(), piece.group()];
      for (let j = 0; j < broken.length; j += 1) {
        const k = (j + 1) % broken.length;
        piece.quad(r0[j], r0[k], r1[k], r1[j], 'paint', g1);
        piece.quad(w0[j], w0[k], w1[k], w1[j], 'paint', g2);
        piece.tri(w1[j], w1[k], top, 'paint', piece.group());
      }
      return;
    }
    const group = piece.group();
    const [outer, inner] = [
      list.map((p) => at(p, tone * rim)),
      list.map((p) => {
        const w = add(mid, p, -1);
        const l = Math.hypot(...w);
        return at(add(p, w, Math.min(0.012 / l, bevel * 1.6)), tone);
      }),
    ];
    for (let j = 0; j < list.length; j += 1) {
      const k = (j + 1) % list.length;
      piece.quad(outer[j], outer[k], inner[k], inner[j], 'paint', group);
    }
    for (let j = 1; j + 1 < inner.length; j += 1)
      piece.tri(inner[0], inner[j], inner[j + 1], 'paint', group);
  });
}

/** Points of a taut loop around the present surface in the plane of `e1`, `e2` through `c`; for `piece.strap({ closed: true })`. */
export function loop(piece, { c, e1, e2, steps = 18, lift = 0, from = 0, to = 360 }) {
  const tree = new Tree(piece.soup);
  const a1 = unit(e1);
  const a2 = unit(add(e2, a1, -dot(e2, a1)));
  const dirAt = (w) =>
    add(
      a1.map((x) => x * Math.cos(w)),
      a2,
      Math.sin(w),
    );
  const pts = [];
  for (let i = 0; i < 72; i += 1) {
    const w = (i / 72) * 2 * Math.PI;
    const d = dirAt(w);
    const o = add(c, d, 1);
    const hit = tree.ray(...o, -d[0], -d[1], -d[2]);
    const r = hit ? 1 - hit.t : 0;
    if (r > 0.01) pts.push([Math.cos(w) * r, Math.sin(w) * r]);
  }
  // Convex hull (monotone chain): leather does not follow a hollow.
  pts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const half = (list) =>
    list.reduce((h, p) => {
      while (
        h.length > 1 &&
        (h[h.length - 1][0] - h[h.length - 2][0]) * (p[1] - h[h.length - 2][1]) -
          (h[h.length - 1][1] - h[h.length - 2][1]) * (p[0] - h[h.length - 2][0]) <=
          0
      )
        h.pop();
      h.push(p);
      return h;
    }, []);
  const hull = [...half(pts).slice(0, -1), ...half([...pts].reverse()).slice(0, -1)];
  const full = to - from >= 360;
  return Array.from({ length: steps }, (_, i) => {
    const w = ((from + ((to - from) * i) / (full ? steps : steps - 1)) * Math.PI) / 180;
    const d = [Math.cos(w), Math.sin(w)];
    let best = { r: 0, n: d };
    for (let j = 0; j < hull.length; j += 1) {
      const [p, q] = [hull[j], hull[(j + 1) % hull.length]];
      const e = [q[0] - p[0], q[1] - p[1]];
      const det = d[0] * e[1] - d[1] * e[0];
      if (Math.abs(det) < 1e-9) continue;
      const r = (p[0] * e[1] - p[1] * e[0]) / det;
      const s = (p[0] * d[1] - p[1] * d[0]) / det;
      const l = Math.hypot(...e);
      if (r > 0 && s >= -1e-6 && s <= 1 + 1e-6 && r > best.r)
        best = { r, n: unit([e[1] / l + d[0], -e[0] / l + d[1]]) };
    }
    // Not over every hollow in the air: at most 7 mm above the stone.
    const o3 = add(
      c,
      add(
        a1.map((x) => x * d[0]),
        a2,
        d[1],
      ),
      1,
    );
    const back = add(
      a1.map((x) => -x * d[0]),
      a2,
      -d[1],
    );
    const hit = tree.ray(...o3, ...back);
    if (hit) best.r = Math.max(1 - hit.t, best.r - 0.007);
    const n = add(
      a1.map((x) => x * best.n[0]),
      a2,
      best.n[1],
    );
    return {
      p: add(
        add(
          c,
          add(
            a1.map((x) => x * d[0]),
            a2,
            d[1],
          ),
          best.r,
        ),
        n,
        lift,
      ),
      n,
    };
  });
}
