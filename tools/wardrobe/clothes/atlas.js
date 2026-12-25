// The shipped atlas of a class, without what nobody sees: texels that no triangle touches (plus a rim of 6 px for the mip levels)
// become a smooth fill, which costs next to nothing in the WebP file.
import { io, toWebp, vips } from '../lib/env.js';
import { SIZE as S } from '../lib/paint.js';

const RIM = 6;

/** Marks every texel under the triangles of these GLB files; bare skin does not use the atlas. */
async function touched(files) {
  const used = new Uint8Array(S * S);
  for (const bytes of files) {
    const doc = await io.readBinary(bytes);
    for (const mesh of doc.getRoot().listMeshes()) {
      if (/skin/.test(mesh.getName())) continue;
      for (const prim of mesh.listPrimitives()) markPrimitive(prim, used);
    }
  }
  return used;
}
function markPrimitive(prim, used) {
  const T = prim.getAttribute('TEXCOORD_0');
  const I = prim.getIndices().getArray();
  const e = [];
  for (let i = 0; i < I.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => T.getElement(I[i + k], e).map((x) => x * S));
    const [x0, x1] = [
      Math.floor(Math.min(a[0], b[0], c[0])) - 1,
      Math.ceil(Math.max(a[0], b[0], c[0])) + 1,
    ];
    const [y0, y1] = [
      Math.floor(Math.min(a[1], b[1], c[1])) - 1,
      Math.ceil(Math.max(a[1], b[1], c[1])) + 1,
    ];
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const s = Math.sign(area) || 1;
    const side = (p, q, x, y) =>
      (s * ((q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]))) /
      (Math.hypot(q[0] - p[0], q[1] - p[1]) || 1);
    for (let y = Math.max(y0, 0); y < Math.min(y1, S); y += 1)
      for (let x = Math.max(x0, 0); x < Math.min(x1, S); x += 1) {
        const [px, py] = [x + 0.5, y + 0.5];
        if (
          Math.abs(area) < 0.5 ||
          (side(a, b, px, py) > -1 && side(b, c, px, py) > -1 && side(c, a, px, py) > -1)
        )
          used[y * S + x] = 1;
      }
  }
}
function widen(used) {
  let rim = used;
  for (const [dx, dy] of [
    [1, 0],
    [0, 1],
  ]) {
    const next = rim.slice();
    for (let y = 0; y < S; y += 1)
      for (let x = 0; x < S; x += 1) {
        if (!rim[y * S + x]) continue;
        for (let k = -RIM; k <= RIM; k += 1) {
          const [X, Y] = [x + dx * k, y + dy * k];
          if (X >= 0 && Y >= 0 && X < S && Y < S) next[Y * S + X] = 1;
        }
      }
    rim = next;
  }
  return rim;
}
/** Texels outside `keep` filled from the ones inside: averaged down to 1 px, pushed back up. */
function fill(rgba, keep) {
  const levels = [{ n: S, c: Float32Array.from(rgba), w: Float32Array.from(keep) }];
  while (levels.at(-1).n > 1) {
    const { n, c, w } = levels.at(-1);
    const m = n / 2;
    const next = { n: m, c: new Float32Array(m * m * 4), w: new Float32Array(m * m) };
    for (let y = 0; y < m; y += 1)
      for (let x = 0; x < m; x += 1) {
        let sum = 0;
        const o = y * m + x;
        for (const [dx, dy] of [
          [0, 0],
          [1, 0],
          [0, 1],
          [1, 1],
        ]) {
          const i = (y * 2 + dy) * n + x * 2 + dx;
          sum += w[i];
          for (let k = 0; k < 4; k += 1) next.c[o * 4 + k] += c[i * 4 + k] * w[i];
        }
        if (sum > 0) {
          for (let k = 0; k < 4; k += 1) next.c[o * 4 + k] /= sum;
          next.w[o] = Math.min(sum, 1);
        }
      }
    levels.push(next);
  }
  for (let l = levels.length - 2; l >= 0; l -= 1) {
    const [fine, coarse] = [levels[l], levels[l + 1]];
    const at = (f) => {
      const g = Math.min(Math.max(f / 2 - 0.25, 0), coarse.n - 1);
      const a = Math.floor(g);
      return [a, Math.min(a + 1, coarse.n - 1), g - a];
    };
    for (let y = 0; y < fine.n; y += 1)
      for (let x = 0; x < fine.n; x += 1) {
        const i = y * fine.n + x;
        if (fine.w[i] > 0) continue;
        const [xa, xb, fx] = at(x);
        const [ya, yb, fy] = at(y);
        for (let k = 0; k < 4; k += 1) {
          const g = (X, Y) => coarse.c[(Y * coarse.n + X) * 4 + k];
          fine.c[i * 4 + k] =
            (g(xa, ya) * (1 - fx) + g(xb, ya) * fx) * (1 - fy) +
            (g(xa, yb) * (1 - fx) + g(xb, yb) * fx) * fy;
        }
      }
    fine.w.fill(1);
  }
  return Buffer.from(levels[0].c.map((x) => Math.round(x)));
}

/** `rgba` = the painted atlas, `files` = every GLB that is drawn with it. */
export async function shippedAtlas(rgba, files) {
  // The approved atlas was kept as a lossless WebP file first. That encoder gives empty texels a colour of its own, and at the rim of a
  // cell it reaches the fill: the same way here, or the bytes differ.
  const v = await vips();
  const kept = v.Image.newFromBuffer(
    await toWebp(rgba, S, { lossless: true, effort: 2 }),
  ).writeToMemory();
  return toWebp(fill(kept, widen(await touched(files))), S, { Q: 78, alpha_q: 70, effort: 6 });
}
