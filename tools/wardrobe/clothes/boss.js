// The medallion of the keeper on both classes: a flat disc of steel with the lit fire of the lighthouse. Flat, so no facet of the plate
// under it breaks the sign; its wall goes back far enough to reach the surface everywhere.
import { THREE } from '../lib/env.js';
import { FIRE } from './lines.js';
import { mesh } from './mage/helpers.js';

const { ShapeUtils, Vector2, Vector3 } = THREE;

/**
 * Where a disc of radius `r` lies on `soup`, `a` degrees from the front and `h` m above the ground, looking up by `tilt`: just before
 * the outermost point under it, so no part of the plate comes through.
 */
export function restOn(kit, soup, chart, { a, h, r, tilt = 0, off = 0 }) {
  const tree = kit.vendorTree(soup);
  const { o } = chart.frame;
  const flat = new Vector3(Math.sin((a * Math.PI) / 180), 0, Math.cos((a * Math.PI) / 180));
  const n = flat
    .clone()
    .add(new Vector3(0, tilt, 0))
    .normalize();
  const side = new Vector3(flat.z, 0, -flat.x);
  let far = -Infinity;
  const middle = new Vector3(o.x, h, o.z);
  for (let i = -4; i <= 4; i += 1)
    for (let j = -4; j <= 4; j += 1) {
      if (Math.hypot(i, j) > 4) continue;
      const from = middle
        .clone()
        .addScaledVector(side, (i / 4) * r)
        .addScaledVector(flat, 0.6);
      from.y += (j / 4) * r;
      const hit = tree.ray(from.x, from.y, from.z, -flat.x, 0, -flat.z, 0.6);
      if (hit) far = Math.max(far, from.addScaledVector(flat, -hit.t).sub(middle).dot(n));
    }
  if (far === -Infinity) throw new Error(`boss: nothing at ${a} degrees, ${h} m`);
  // On the straight way out from the axis, as far as the plane of the disc.
  return { n, p: middle.addScaledVector(flat, (far + off) / flat.dot(n)) };
}

/** `at` = { p, n } of the middle (`restOn`), `deep` m of its wall. */
export function boss(kit, { at, r = 0.05, deep = 0.035, skin, sides = 12 }) {
  const { n } = at;
  const y = new Vector3(0, 1, 0).addScaledVector(n, -n.y).normalize();
  const x = new Vector3().crossVectors(y, n).normalize();
  const put = (u, v, up) =>
    at.p.clone().addScaledVector(x, u).addScaledVector(y, v).addScaledVector(n, up);
  const ring = (k, radius, up) => {
    const t = (k / sides) * 2 * Math.PI;
    return put(Math.cos(t) * radius, Math.sin(t) * radius, up);
  };
  const [face, rim] = [[], []];
  for (let k = 0; k < sides; k += 1) {
    const step = (radius, up) => [ring(k, radius, up), ring(k + 1, radius, up)];
    const [i0, i1] = step(r * 0.8, 0.007);
    const [t0, t1] = step(r * 0.88, 0.012);
    const [s0, s1] = step(r, 0.006);
    const [w0, w1] = step(r * 1.02, -deep);
    face.push([put(0, 0, 0.008), i0, i1]);
    rim.push([i0, t0, t1], [i0, t1, i1], [t0, s0, s1], [t0, s1, t1], [s0, w0, w1], [s0, w1, s1]);
  }
  const flat = (list) => list.map(([u, v]) => new Vector2(u * r * 1.36, v * r * 1.36));
  const [outer, hole] = [flat(FIRE.outer), flat(FIRE.inner)];
  if (ShapeUtils.isClockWise(outer)) outer.reverse();
  if (!ShapeUtils.isClockWise(hole)) hole.reverse();
  const points = [...outer, ...hole];
  const fire = ShapeUtils.triangulateShape(outer, [hole]).map((tri) =>
    tri.map((i) => put(points[i].x, points[i].y, 0.0115)),
  );
  return mesh(kit, face, { zone: 'lining', cell: 'cloth', skin })
    .add(mesh(kit, rim, { zone: 'trim', cell: 'steel', skin, crease: 20 }))
    .add(mesh(kit, fire, { zone: 'line', cell: 'ember', skin }));
}
