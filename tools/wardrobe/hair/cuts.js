// The player's hair under a head piece: cut and pressed once here, the client only picks a file (`extras.hair` of the head piece).
//   hood  fringe and side locks, nothing behind the ears     hair_<style>_hood.glb
//   cap   the whole haircut, flat under the cap, long hair comes out below     hair_<style>_cap.glb
// The files carry no texture: the client gives them the material of the haircut they are cut from, so the player's colour stays.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { folders, io, simplifier, THREE } from '../lib/env.js';
import { clamp, hood, lerp, mageCharts, norm, smooth } from '../clothes/mage/helpers.js';
import { hoodFit } from '../clothes/warden/helpers.js';
import { middleOf, outsideOf } from './fit.js';

const { Matrix4, Vector3 } = THREE;

const STYLES = {
  long: ['sturdy', 'slender'],
  buns: ['sturdy', 'slender'],
  parted: ['sturdy', 'slender'],
  short_sturdy: ['sturdy'],
  short_slender: ['slender'],
};
/** Short cuts end above the brow of a hood or cap: their hairline comes a little lower, or the player looks shaved (m). */
const LOWER = { parted: 0.03, short_sturdy: 0.024, short_slender: 0.024 };
/** At most this many indices of a cut for hoods. */
const HOOD_INDICES = 1500;
/** Hair that a rule leaves outside of a real head piece is drawn this far under its cloth (m). */
const UNDER = 0.003;

/** Hood: pressed under the cloth of the mage's plain hood, free in its opening; false = not needed. */
function hoodRule(kit) {
  const cap = hood(kit, { zone: 'cloth' });
  const { headFrame: frame, hoodBase: skull } = mageCharts(kit);
  const { chart } = cap;
  const tree = kit.trees.head;
  // Height of the opening's rim for every angle.
  const rim = Array.from({ length: 73 }, (_, i) => cap.map(i / 72, 0));
  const front = (a) => {
    let best = rim[0];
    for (const r of rim) if (Math.abs(norm(r[0] - a)) < Math.abs(norm(best[0] - a))) best = r;
    return best[1];
  };
  const centre = new Vector3(0, kit.y.head + 0.085, frame.o.z);
  return (p) => {
    const d = p.clone().sub(frame.o);
    const h = d.dot(frame.up);
    const [x, up] = [d.dot(frame.side), d.dot(frame.fwd)];
    const a = (Math.atan2(x, up) * 180) / Math.PI;
    const r = Math.hypot(x, up);
    const lip = front(a);
    const inside = chart.r(a, Math.min(h, lip)) - 0.0075;
    const bone = Math.abs(a) < 125 ? skull.r(a, clamp(h, skull.h[0], skull.h[1])) + 0.0025 : 0;
    // Under the cloth: pressed below it. In the opening: free, but not wider than the hood.
    const room = lerp(inside, inside + 0.012, smooth(lip + 0.004, lip + 0.03, h));
    const rr = Math.max(Math.min(r, room), Math.min(bone, r));
    p.copy(frame.o)
      .addScaledVector(frame.up, h)
      .addScaledVector(frame.side, (x / r) * rr)
      .addScaledVector(frame.fwd, (up / r) * rr);
    // Never in the skull: along the ray from the middle of the head out to the skin and a little further.
    const c = centre;
    const dir = p.clone().sub(c);
    const far = dir.length();
    dir.divideScalar(far);
    const hit = tree.ray(
      c.x + dir.x * 0.3,
      c.y + dir.y * 0.3,
      c.z + dir.z * 0.3,
      -dir.x,
      -dir.y,
      -dir.z,
      0.3,
    );
    if (hit && 0.3 - hit.t + 0.0045 > far) p.copy(c).addScaledVector(dir, 0.3 - hit.t + 0.0045);
    // Only the front of the head, and no lock longer than the chin.
    return !(h < lip - 0.075 || p.y < kit.y.head + 0.012);
  };
}
/** Cap: pressed into an ellipsoid just inside the leather, only above the band. */
function capRule(kit) {
  const [cx, cy, cz, rx, ry, rz, , , from] = hoodFit(kit, {
    wide: 0.012,
    front: 0.004,
    high: 0.004,
    back: -9,
    low: 9,
    from: 0.006,
    top: 9,
  });
  return (p) => {
    const d = Math.hypot((p.x - cx) / rx, (p.y - cy) / ry, (p.z - cz) / rz);
    const under = smooth(from - 0.02, from + 0.01, p.y);
    if (d > 1 && under > 0)
      p.lerp(new Vector3(cx + (p.x - cx) / d, cy + (p.y - cy) / d, cz + (p.z - cz) / d), under);
    return true;
  };
}
const RULES = { hood: hoodRule, cap: capRule };

/** The hairline of a short cut drawn down along the skin of the forehead. */
function lowerLine(p, lower, tree) {
  const w = smooth(0.02, 0.06, p.z) * smooth(0.085, 0.045, Math.abs(p.x));
  const skin = (y) => {
    const hit = tree.ray(p.x, y, p.z + 0.2, 0, 0, -1, 0.3);
    return hit ? p.z + 0.2 - hit.t : null;
  };
  const [before, after] = [skin(p.y), skin(p.y - lower * w)];
  if (w > 0 && after !== null)
    p.z = Math.max(
      p.z,
      lerp(p.z, after + clamp(before === null ? 0.004 : p.z - before, 0.003, 0.012), w),
    );
  p.y -= lower * w;
}

/**
 * Draws hair under every real head piece. A rule knows one hood; the others lie a few millimetres lower here and there, and a lock would
 * show on top of the cloth. Looks at corners, edges and middles of the triangles, moves only what stands out.
 */
function tuck(points, list, checks) {
  const p = new Vector3();
  const shares = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
    [0.5, 0.5, 0],
    [0, 0.5, 0.5],
    [0.5, 0, 0.5],
    [1 / 3, 1 / 3, 1 / 3],
  ];
  for (let round = 0; round < 12; round += 1) {
    let moved = 0;
    for (const { shift, back, outside, middle } of checks) {
      const pull = new Map();
      const here = points.map((q) => q.clone().applyMatrix4(shift));
      for (let t = 0; t < list.length; t += 3)
        for (const share of shares) {
          p.set(0, 0, 0);
          for (let k = 0; k < 3; k += 1) p.addScaledVector(here[list[t + k]], share[k]);
          const far = outside(p);
          if (far > 0)
            for (let k = 0; k < 3; k += 1)
              if (share[k] > 0) pull.set(list[t + k], Math.max(pull.get(list[t + k]) ?? 0, far));
        }
      for (const [v, far] of pull) {
        const q = here[v];
        q.addScaledVector(middle.clone().sub(q).normalize(), far + UNDER);
        points[v].copy(q).applyMatrix4(back);
      }
      moved += pull.size;
    }
    if (moved === 0) return round;
  }
  throw new Error('hair: a lock does not go under the cloth');
}

/**
 * `hair_<style>_<kind>.glb` for every style. `kits` = both bodies, `rests` = their rest poses (fit.js), `cloths` = `{ sturdy, slender }`
 * lists of head pieces (triangles) that ask for this kind.
 */
export async function buildHair(kind, { kits, rests, cloths }) {
  const rules = { sturdy: RULES[kind](kits.sturdy), slender: RULES[kind](kits.slender) };
  const out = [];
  for (const [style, bodies] of Object.entries(STYLES)) {
    const doc = await io.readBinary(
      new Uint8Array(readFileSync(join(folders.game, 'characters', `hair_${style}.glb`))),
    );
    const node = doc
      .getRoot()
      .listNodes()
      .find((n) => n.getMesh());
    const prim = node.getMesh().listPrimitives()[0];
    const skin = node.getSkin();
    // A haircut hangs on the head joint; it is worked on in the space of its first body, the heads are 5 cm apart in height.
    const { rig } = kits[bodies[0]];
    const headOf = (r) => r.rest[r.index.get('Head')];
    const joint = skin.listJoints().findIndex((j) => j.getName() === 'Head');
    const unpack = headOf(rig)
      .clone()
      .multiply(
        new Matrix4().fromArray(
          skin
            .getInverseBindMatrices()
            .getArray()
            .slice(joint * 16, joint * 16 + 16),
        ),
      );
    const pack = unpack.clone().invert();
    const shifts = bodies.map((body) => {
      const shift = headOf(kits[body].rig).clone().multiply(headOf(rig).clone().invert());
      return { body, shift, back: shift.clone().invert() };
    });
    const position = prim.getAttribute('POSITION');
    const count = position.getCount();
    const data = new Float32Array(count * 3);
    const keep = new Uint8Array(count).fill(1);
    const el = [];
    for (let i = 0; i < count; i += 1) {
      const p = new Vector3().fromArray(position.getElement(i, el)).applyMatrix4(unpack);
      if (LOWER[style]) lowerLine(p, LOWER[style], kits[bodies[0]].trees.head);
      for (const { body, shift, back } of shifts) {
        p.applyMatrix4(shift);
        if (!rules[body](p)) keep[i] = 0;
        p.applyMatrix4(back);
      }
      p.applyMatrix4(pack).toArray(data, i * 3);
    }
    const index = prim.getIndices().getArray();
    let list = [];
    for (let t = 0; t < index.length; t += 3)
      if (keep[index[t]] && keep[index[t + 1]] && keep[index[t + 2]])
        list.push(index[t], index[t + 1], index[t + 2]);
    if (kind === 'hood' && list.length > HOOD_INDICES)
      list = [
        ...(await simplifier()).simplify(Uint32Array.from(list), data, 3, HOOD_INDICES, 0.03)[0],
      ];
    // Only what stands out of a real hood is moved, everything else keeps its bytes.
    const points = Array.from({ length: count }, (_, i) =>
      new Vector3().fromArray(data, i * 3).applyMatrix4(unpack),
    );
    const before = points.map((p) => p.clone());
    const checks = shifts.flatMap(({ body, shift, back }) =>
      cloths[body].map((cloth) => ({
        shift,
        back,
        middle: middleOf(rests[body]),
        outside: outsideOf(cloth, middleOf(rests[body])),
      })),
    );
    tuck(points, list, checks);
    points.forEach((p, i) => {
      if (!p.equals(before[i])) p.applyMatrix4(pack).toArray(data, i * 3);
    });

    const ids = [...new Set(list)];
    const at = new Map(ids.map((v, i) => [v, i]));
    for (const name of prim.listSemantics()) {
      const source = prim.getAttribute(name);
      const size = source.getElementSize();
      const array = source.getArray();
      const next = new array.constructor(ids.length * size);
      ids.forEach((v, i) => {
        for (let k = 0; k < size; k += 1)
          next[i * size + k] =
            name === 'POSITION'
              ? Math.round(clamp(data[v * 3 + k], -1, 1) * 32767)
              : array[v * size + k];
      });
      source.setArray(next);
    }
    prim.getIndices().setArray(Uint16Array.from(list, (v) => at.get(v)));
    for (const texture of doc.getRoot().listTextures()) texture.dispose();
    for (const extension of doc.getRoot().listExtensionsUsed())
      if (extension.extensionName === 'EXT_texture_webp') extension.dispose();
    out.push({ style, bytes: await io.writeBinary(doc) });
  }
  return out;
}
