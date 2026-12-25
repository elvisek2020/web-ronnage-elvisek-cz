// The sturdy version of a pack part laid onto the slender one: same triangles, same uvs, the shape of the slender part.
// 1. every joint carries its surroundings over (turned like the joint, sized like the bone), blended by the weights;
// 2. a vertex with the same texture coordinate in both parts goes exactly to its twin, the others to the nearest surface;
// 3. three rounds of evening out the way they move, so no triangle folds.
import { THREE } from './env.js';
import { computeNormals, Tree } from './geo.js';
import { lock } from './lock.js';

const { Matrix4, Vector3 } = THREE;
const CHILD = {
  upperarm: 'lowerarm',
  lowerarm: 'hand',
  thigh: 'calf',
  calf: 'foot',
  foot: 'ball',
  spine_01: 'spine_02',
  spine_02: 'spine_03',
  spine_03: 'neck_01',
  neck_01: 'Head',
  clavicle: 'upperarm',
  hand: 'middle_01',
};
export function register(part, from, target, to) {
  const size = (rig, name) => {
    const side = /_[lr]$/.exec(name)?.[0] ?? '';
    const child =
      CHILD[side ? name.slice(0, -2) : name] ??
      name.replace(/_0([12])_/, (_, k) => `_0${Number(k) + 1}_`);
    const other = rig.index.has(`${child}${side}`) ? `${child}${side}` : child;
    return other !== name && rig.index.has(other) ? rig.at(name).distanceTo(rig.at(other)) : 0;
  };
  const carry = from.joints.map((name, j) => {
    const k = to.index.get(name);
    const [a, b] = [size(from, name), size(to, name)];
    const s = a > 0 && b > 0 ? Math.min(Math.max(b / a, 0.85), 1.12) : 1;
    const A = from.pose[j].clone().multiply(from.rest[j]);
    const B = to.pose[k].clone().multiply(to.rest[k]);
    return B.multiply(new Matrix4().makeScale(s, s, s)).multiply(A.invert());
  });
  const out = part.clone();
  const place = (soup, c) => [0, 1, 2].map((k) => soup.pos[c * 3 + k]);
  // Welded vertices.
  const ids = new Map();
  const vert = part.zone.map((_, c) => {
    const key = place(part, c)
      .map((x) => Math.round(x * 2e4))
      .join();
    if (!ids.has(key)) ids.set(key, ids.size);
    return ids.get(key);
  });
  const n = ids.size;
  const start = Array(n);
  const uv = Array.from({ length: n }, () => new Set());
  const uvKey = (soup, c) =>
    `${Math.round(soup.uv[c * 2] * 8192)},${Math.round(soup.uv[c * 2 + 1] * 8192)}`;
  const near = Array.from({ length: n }, () => new Set());
  const normal = Array.from({ length: n }, () => new Vector3());
  const v = new Vector3();
  vert.forEach((id, c) => {
    uv[id].add(uvKey(part, c));
    const t = Math.floor(c / 3) * 3;
    for (let k = 0; k < 3; k += 1) if (vert[t + k] !== id) near[id].add(vert[t + k]);
    normal[id].add(v.fromArray(part.nrm, c * 3));
    if (start[id]) return;
    const p = new Vector3();
    let sum = 0;
    for (let k = 0; k < 4; k += 1) {
      const w = part.weight[c * 4 + k];
      if (!(w > 0)) continue;
      p.addScaledVector(v.fromArray(part.pos, c * 3).applyMatrix4(carry[part.joint[c * 4 + k]]), w);
      sum += w;
    }
    start[id] = p.divideScalar(sum);
  });
  const twins = new Map();
  for (let c = 0; c < target.zone.length; c += 1) {
    const key = uvKey(target, c);
    (twins.get(key) ?? twins.set(key, []).get(key)).push(
      Object.assign(new Vector3().fromArray(target.pos, c * 3), {
        n: new Vector3().fromArray(target.nrm, c * 3),
      }),
    );
  }
  const tree = new Tree(target);
  const exact = new Uint8Array(n);
  const move = start.map((p, id) => {
    let best = null;
    let least = Infinity;
    const own = normal[id].clone().normalize();
    // The pack paints inner and outer side of a boot with one piece of texture: the normal tells which is meant.
    for (const key of uv[id])
      for (const q of twins.get(key) ?? []) {
        const d = q.distanceTo(p) + 0.05 * (1 - q.n.dot(own));
        if ((Math.abs(q.x) < 0.01 || q.x > 0 === p.x > 0) && d < least) [best, least] = [q, d];
      }
    if (best && best.distanceTo(p) < 0.15) {
      exact[id] = 1;
      return best.clone().sub(p);
    }
    return null;
  });
  const project = (p, nrm) => {
    const hit = tree.closest(p.x, p.y, p.z);
    const face = new Vector3()
      .crossVectors(
        new Vector3()
          .fromArray(target.pos, hit.tri * 9 + 3)
          .sub(v.fromArray(target.pos, hit.tri * 9)),
        new Vector3()
          .fromArray(target.pos, hit.tri * 9 + 6)
          .sub(v.fromArray(target.pos, hit.tri * 9)),
      )
      .normalize();
    return hit.d < 0.04 && face.dot(nrm) > 0.25 ? new Vector3(...hit.p) : null;
  };
  const face = (at, t) => {
    const [a, b, c] = [0, 1, 2].map((k) => at(vert[t * 3 + k]));
    return b.clone().sub(a).cross(c.clone().sub(a)).normalize();
  };
  const moved = (id) => start[id].clone().add(move[id] ?? new Vector3());
  const even = (ids, share) => {
    const old = move.map((m) => m?.clone() ?? null);
    for (const id of ids) {
      const list = [...near[id]].map((k) => old[k]).filter(Boolean);
      if (!list.length) continue;
      const mean = list.reduce((s, m) => s.add(m), new Vector3()).divideScalar(list.length);
      move[id] = old[id] ? old[id].lerp(mean, share) : mean;
    }
  };
  const land = (ids) => {
    for (const id of ids) {
      const q = project(moved(id), normal[id].clone().normalize());
      if (q) move[id] = q.sub(start[id]);
    }
  };
  // A triangle that turned more than 60 degrees against the carried one has folded.
  const folded = () => {
    const loose = new Set();
    let bad = 0;
    for (let t = 0; t * 3 < vert.length; t += 1) {
      const [x, y] = [face((id) => start[id], t), face(moved, t)];
      if (x.lengthSq() > 0 && x.dot(y) < 0.5) {
        bad += 1;
        for (let k = 0; k < 3; k += 1) loose.add(vert[t * 3 + k]);
      }
    }
    return { bad, loose };
  };
  const free = Array.from({ length: n }, (_, id) => id).filter((id) => !exact[id]);
  // Loose at first, then firmer: the whole limb finds its place before the single vertex does.
  for (const turns of [12, 8, 5, 3, 2, 1]) {
    land(free);
    for (let k = 0; k < turns; k += 1) even(free, 0.5);
  }
  land(free);
  const first = folded().bad;
  let bad = 0;
  for (let round = 0; round < 12; round += 1) {
    const now = folded();
    bad = now.bad;
    if (!bad) break;
    const ids = new Set(
      [...now.loose].flatMap((id) => [id, ...near[id]]).filter((id) => !exact[id]),
    );
    for (let k = 0; k < 4; k += 1) even(ids, 0.7);
    if (round < 8) land(ids);
  }
  const off = free
    .map((id) => {
      const p = moved(id);
      return tree.closest(p.x, p.y, p.z).d * 1000;
    })
    .sort((x, y) => x - y);
  vert.forEach((id, c) =>
    start[id]
      .clone()
      .add(move[id] ?? new Vector3())
      .toArray(out.pos, c * 3),
  );
  register.report.push({
    n,
    exact: exact.reduce((a, b) => a + b, 0),
    lost: move.filter((m) => !m).length,
    folded: [first, bad],
    off: [0.5, 0.9, 0.99].map((x) => +(off[Math.floor(off.length * x)] ?? 0).toFixed(1)),
  });
  const { mode } = lock;
  lock.mode = 'off';
  computeNormals(out, 60);
  lock.mode = mode;
  return out;
}
register.report = [];
