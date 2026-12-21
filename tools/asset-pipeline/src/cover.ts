/**
 * Small-model helpers of M4.3.1 (docs/milestones/M4.3.1.md §3.3.5, docs/assets.md): ground cover
 * and decor props drawn thousands of times must be one material with very few triangles.
 *
 * - `bakeTextureToVertices`: sample the base colour texture at every vertex UV into `COLOR_0`
 *   (palette-strip textures such as the grass gradient), then drop the texture.
 * - `atlasTextures`: crop every base colour texture to the UV rectangle the model uses and pack
 *   the crops into one texture, so a model with several textured materials becomes one material.
 * - `limitTriangles`: cap the triangle count (meshopt simplification, then dropping the smallest
 *   connected pieces such as single leaves) – deterministic for equal input.
 */
import type { Document, Material, Primitive, Texture } from '@gltf-transform/core';
import { compactPrimitive } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import { rgbaToPng, toRgba } from './image';

interface Pixels {
  readonly data: Uint8Array;
  readonly width: number;
  readonly height: number;
}

const DECODE_MAX_PX = 4096;

async function decode(texture: Texture): Promise<Pixels> {
  const image = texture.getImage();
  if (!image || image.byteLength === 0) throw new Error(`texture ${texture.getName()} is empty`);
  return toRgba(image, DECODE_MAX_PX);
}

function srgbToLinear(value: number): number {
  const s = value / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** Bilinear sample (wrapping UVs, glTF v down) → sRGB 0–255 RGBA. */
export function sampleBilinear(px: Pixels, u: number, v: number): [number, number, number, number] {
  const x = (u - Math.floor(u)) * px.width - 0.5;
  const y = (v - Math.floor(v)) * px.height - 0.5;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const out: [number, number, number, number] = [0, 0, 0, 0];
  for (const [dx, dy, w] of [
    [0, 0, (1 - fx) * (1 - fy)],
    [1, 0, fx * (1 - fy)],
    [0, 1, (1 - fx) * fy],
    [1, 1, fx * fy],
  ] as const) {
    const xi = (((x0 + dx) % px.width) + px.width) % px.width;
    const yi = (((y0 + dy) % px.height) + px.height) % px.height;
    const o = (yi * px.width + xi) * 4;
    for (let k = 0; k < 4; k++) out[k] = (out[k] ?? 0) + (px.data[o + k] ?? 0) * w;
  }
  return out;
}

/**
 * Textured opaque primitives: texel colour at each vertex (× material factor, × existing COLOR_0
 * blended in by `shade`: 0 ignores it, 1 multiplies fully – Quaternius nature models carry a
 * root-to-tip gradient there) → `COLOR_0` (linear), one shared untextured material. Alpha-masked materials are left alone
 * (their shape lives in the alpha channel).
 */
export async function bakeTextureToVertices(
  doc: Document,
  shade = 0,
  meanColor?: readonly [number, number, number],
): Promise<void> {
  const cache = new Map<Texture, Pixels>();
  let shared: Material | undefined;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const material = prim.getMaterial();
      const texture = material?.getBaseColorTexture();
      const position = prim.getAttribute('POSITION');
      const uv = prim.getAttribute('TEXCOORD_0');
      if (!material || !texture || !position || !uv || material.getAlphaMode() !== 'OPAQUE') {
        continue;
      }
      let px = cache.get(texture);
      if (!px) {
        px = await decode(texture);
        cache.set(texture, px);
      }
      const factor = material.getBaseColorFactor();
      const existing = prim.getAttribute('COLOR_0');
      const count = position.getCount();
      const colors = new Float32Array(count * 3);
      const t: number[] = [];
      const c: number[] = [];
      for (let i = 0; i < count; i++) {
        uv.getElement(i, t);
        const texel = sampleBilinear(px, t[0] ?? 0, t[1] ?? 0);
        if (existing) existing.getElement(i, c);
        for (let k = 0; k < 3; k++) {
          const weight = existing ? 1 - shade + shade * (c[k] ?? 1) : 1;
          const value = srgbToLinear(texel[k] ?? 0) * (factor[k] ?? 1) * weight;
          colors[i * 3 + k] = Math.round(value * 1e5) / 1e5;
        }
      }
      if (meanColor) regradeColors(colors, meanColor);
      prim.setAttribute(
        'COLOR_0',
        doc.createAccessor().setType('VEC3').setArray(colors).setBuffer(position.getBuffer()),
      );
      shared ??= doc
        .createMaterial('vertex_color')
        .setBaseColorFactor([1, 1, 1, 1])
        .setMetallicFactor(0)
        .setRoughnessFactor(1)
        .setDoubleSided(material.getDoubleSided())
        .setExtras(material.getExtras());
      prim.setMaterial(shared);
    }
  }
}

/** Per-channel gain on linear colours so their mean (shown in sRGB) becomes `target` (0–255). */
export function regradeColors(
  colors: Float32Array,
  target: readonly [number, number, number],
): void {
  const n = colors.length / 3;
  if (n === 0) return;
  for (let k = 0; k < 3; k++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += colors[i * 3 + k] ?? 0;
    const mean = sum / n;
    const gain = mean > 1e-6 ? srgbToLinear(target[k] ?? 0) / mean : 1;
    for (let i = 0; i < n; i++) {
      colors[i * 3 + k] = Math.round(Math.min(1, (colors[i * 3 + k] ?? 0) * gain) * 1e5) / 1e5;
    }
  }
}

interface Region {
  readonly material: Material;
  readonly texture: Texture;
  readonly prims: Primitive[];
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly sourceW: number;
  readonly sourceH: number;
  readonly pixels: Pixels;
}

/**
 * Crop every textured material to its used UV rectangle (+ `marginPx`) and pack the crops side by
 * side into one RGBA texture; all primitives get one material (alpha mode of the first masked
 * material, `alphaCutoff`, double-sided if any was). UVs must lie within [0, 1] (clamped).
 */
export async function atlasTextures(
  doc: Document,
  options: { readonly alphaCutoff?: number; readonly marginPx?: number } = {},
): Promise<void> {
  const margin = options.marginPx ?? 4;
  const byMaterial = new Map<Material, Primitive[]>();
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const material = prim.getMaterial();
      if (!material?.getBaseColorTexture() || !prim.getAttribute('TEXCOORD_0')) continue;
      byMaterial.set(material, [...(byMaterial.get(material) ?? []), prim]);
    }
  }
  if (byMaterial.size === 0) return;
  const regions: Region[] = [];
  const decoded = new Map<Texture, Pixels>();
  const sorted = [...byMaterial].sort(([a], [b]) => a.getName().localeCompare(b.getName()));
  for (const [material, prims] of sorted) {
    const texture = material.getBaseColorTexture();
    if (!texture) continue;
    let pixels = decoded.get(texture);
    if (!pixels) {
      pixels = await decode(texture);
      decoded.set(texture, pixels);
    }
    let u0 = 1;
    let v0 = 1;
    let u1 = 0;
    let v1 = 0;
    const t: number[] = [];
    for (const prim of prims) {
      const uv = prim.getAttribute('TEXCOORD_0');
      for (let i = 0; i < (uv?.getCount() ?? 0); i++) {
        uv?.getElement(i, t);
        const u = Math.min(1, Math.max(0, t[0] ?? 0));
        const v = Math.min(1, Math.max(0, t[1] ?? 0));
        u0 = Math.min(u0, u);
        v0 = Math.min(v0, v);
        u1 = Math.max(u1, u);
        v1 = Math.max(v1, v);
      }
    }
    const x = Math.max(0, Math.floor(u0 * pixels.width) - margin);
    const y = Math.max(0, Math.floor(v0 * pixels.height) - margin);
    const x1 = Math.min(pixels.width, Math.ceil(u1 * pixels.width) + margin);
    const y1 = Math.min(pixels.height, Math.ceil(v1 * pixels.height) + margin);
    regions.push({
      material,
      texture,
      prims,
      x,
      y,
      w: Math.max(1, x1 - x),
      h: Math.max(1, y1 - y),
      sourceW: pixels.width,
      sourceH: pixels.height,
      pixels,
    });
  }
  // One row; crops keep their pixel size (the WebP step resizes the whole atlas to `px`).
  const atlasW = regions.reduce((sum, r) => sum + r.w, 0);
  const atlasH = Math.max(...regions.map((r) => r.h));
  const atlas = new Uint8Array(atlasW * atlasH * 4);
  let offset = 0;
  const offsets: number[] = [];
  for (const r of regions) {
    offsets.push(offset);
    for (let row = 0; row < r.h; row++) {
      const src = ((r.y + row) * r.pixels.width + r.x) * 4;
      atlas.set(r.pixels.data.subarray(src, src + r.w * 4), (row * atlasW + offset) * 4);
    }
    offset += r.w;
  }
  const first = regions[0];
  if (!first) return;
  const masked = regions.find((r) => r.material.getAlphaMode() === 'MASK');
  const texture = doc
    .createTexture('atlas')
    .setImage(await rgbaToPng(atlas, atlasW, atlasH))
    .setMimeType('image/png');
  const material = doc
    .createMaterial('atlas')
    .setBaseColorTexture(texture)
    .setBaseColorFactor([1, 1, 1, 1])
    .setMetallicFactor(0)
    .setRoughnessFactor(1)
    .setDoubleSided(regions.some((r) => r.material.getDoubleSided()))
    .setExtras(first.material.getExtras());
  if (masked) {
    material
      .setAlphaMode('MASK')
      .setAlphaCutoff(options.alphaCutoff ?? masked.material.getAlphaCutoff());
  }
  regions.forEach((r, index) => {
    const ox = offsets[index] ?? 0;
    const t: number[] = [];
    for (const prim of r.prims) {
      const uv = prim.getAttribute('TEXCOORD_0');
      if (!uv) continue;
      const next = new Float32Array(uv.getCount() * 2);
      for (let i = 0; i < uv.getCount(); i++) {
        uv.getElement(i, t);
        const u = Math.min(1, Math.max(0, t[0] ?? 0)) * r.sourceW;
        const v = Math.min(1, Math.max(0, t[1] ?? 0)) * r.sourceH;
        next[i * 2] = (ox + u - r.x) / atlasW;
        next[i * 2 + 1] = (v - r.y) / atlasH;
      }
      prim.setAttribute(
        'TEXCOORD_0',
        doc.createAccessor().setType('VEC2').setArray(next).setBuffer(uv.getBuffer()),
      );
      prim.setMaterial(material);
    }
  });
  unifyColors(
    doc,
    regions.flatMap((r) => r.prims),
  );
}

/**
 * Primitives about to be joined: when any has `COLOR_0`, every one gets a float VEC3 `COLOR_0`
 * (white where missing), so they share one attribute layout.
 */
export function unifyColors(doc: Document, prims: readonly Primitive[]): void {
  if (!prims.some((prim) => prim.getAttribute('COLOR_0'))) return;
  const c: number[] = [];
  for (const prim of prims) {
    const position = prim.getAttribute('POSITION');
    if (!position) continue;
    const existing = prim.getAttribute('COLOR_0');
    const colors = new Float32Array(position.getCount() * 3).fill(1);
    if (existing) {
      for (let i = 0; i < position.getCount(); i++) {
        existing.getElement(i, c);
        colors.set([c[0] ?? 1, c[1] ?? 1, c[2] ?? 1], i * 3);
      }
    }
    prim.setAttribute(
      'COLOR_0',
      doc.createAccessor().setType('VEC3').setArray(colors).setBuffer(position.getBuffer()),
    );
  }
}

/** Triangle count of a primitive. */
export function triangleCount(prim: Primitive): number {
  const indices = prim.getIndices();
  return Math.floor(
    (indices ? indices.getCount() : (prim.getAttribute('POSITION')?.getCount() ?? 0)) / 3,
  );
}

/**
 * Cap the triangles of an indexed primitive: meshopt simplification towards `max` (error up to
 * `maxError` of the extent; `cards` = alpha-tested leaf cards, simplified per card), then
 * whole connected pieces are dropped, smallest area first, until the cap holds. Returns the final
 * count.
 */
export async function limitTriangles(
  prim: Primitive,
  max: number,
  options: {
    readonly maxError?: number;
    readonly lockBorder?: boolean;
    readonly cards?: boolean;
  } = {},
): Promise<number> {
  const maxError = options.maxError ?? 0.05;
  const indices = prim.getIndices();
  const position = prim.getAttribute('POSITION');
  if (!indices || !position) return triangleCount(prim);
  if (triangleCount(prim) <= max) return triangleCount(prim);
  const positions = new Float32Array(position.getCount() * 3);
  const el: number[] = [];
  for (let i = 0; i < position.getCount(); i++) {
    position.getElement(i, el);
    positions.set([el[0] ?? 0, el[1] ?? 0, el[2] ?? 0], i * 3);
  }
  // Vertices at the same position share one index for the simplifier (hard-edge and UV seams
  // would otherwise block it); the kept vertex brings its own normal/colour/UV.
  const canonical = new Uint32Array(position.getCount());
  const byPosition = new Map<string, number>();
  for (let i = 0; i < position.getCount(); i++) {
    const key = `${positions[i * 3]},${positions[i * 3 + 1]},${positions[i * 3 + 2]}`;
    const seen = byPosition.get(key);
    canonical[i] = seen ?? i;
    if (seen === undefined) byPosition.set(key, i);
  }
  // Alpha-tested cards keep their own vertices (a shared position may carry another leaf's UV);
  // their outline lives in the texture, so collapsing the card's inner vertices is harmless.
  let tris: Uint32Array = new Uint32Array(indices.getCount());
  for (let i = 0; i < tris.length; i++) {
    const index = indices.getScalar(i);
    tris[i] = options.cards ? index : (canonical[index] ?? index);
  }
  await MeshoptSimplifier.ready;
  const flags: 'LockBorder'[] = options.lockBorder ? ['LockBorder'] : [];
  const simplifyTo = (input: Uint32Array): Uint32Array => {
    if (input.length <= max * 3) return input;
    const [out] = MeshoptSimplifier.simplify(input, positions, 3, max * 3, maxError, flags);
    return out.length >= 3 && out.length < input.length ? new Uint32Array(out) : input;
  };
  let result = simplifyTo(tris);
  if (result.length / 3 > max) {
    // Too many separate pieces: keep the largest k pieces (binary search on k) that simplify
    // into the cap; a single oversized piece is clustered (faceted, right silhouette).
    const pieces = piecesByArea(tris, positions);
    const subset = (k: number): Uint32Array =>
      new Uint32Array(
        pieces
          .slice(0, k)
          .sort((p, q) => p.first - q.first)
          .flatMap((piece) => piece.tris),
      );
    let lo = 1;
    let hi = pieces.length;
    let best: Uint32Array | undefined;
    while (lo <= hi) {
      const k = Math.floor((lo + hi) / 2);
      const candidate = simplifyTo(subset(k));
      if (candidate.length / 3 <= max) {
        best = candidate;
        lo = k + 1;
      } else {
        hi = k - 1;
      }
    }
    if (best) {
      result = best;
    } else {
      const [sloppy] = MeshoptSimplifier.simplifySloppy(subset(1), positions, 3, null, max * 3, 1);
      result = new Uint32Array(sloppy);
    }
  }
  tris = result;
  const IndexArray = position.getCount() > 65535 ? Uint32Array : Uint16Array;
  indices.setArray(new IndexArray(tris));
  compactPrimitive(prim);
  return triangleCount(prim);
}

/** Connected pieces of a triangle list (vertices at equal positions connect), largest area first. */
export function piecesByArea(
  tris: Uint32Array,
  positions: Float32Array,
): { area: number; tris: number[]; first: number }[] {
  const vertexCount = positions.length / 3;
  const parent = new Int32Array(vertexCount).map((_, i) => i);
  const find = (a: number): number => {
    let r = a;
    while (parent[r] !== r) r = parent[r] ?? r;
    let c = a;
    while (parent[c] !== r) {
      const next = parent[c] ?? r;
      parent[c] = r;
      c = next;
    }
    return r;
  };
  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  const byPosition = new Map<string, number>();
  for (let i = 0; i < vertexCount; i++) {
    const key = `${positions[i * 3]},${positions[i * 3 + 1]},${positions[i * 3 + 2]}`;
    const seen = byPosition.get(key);
    if (seen === undefined) byPosition.set(key, i);
    else union(i, seen);
  }
  for (let t = 0; t < tris.length; t += 3) {
    union(tris[t] ?? 0, tris[t + 1] ?? 0);
    union(tris[t] ?? 0, tris[t + 2] ?? 0);
  }
  const pieces = new Map<number, { area: number; tris: number[]; first: number }>();
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t] ?? 0;
    const b = tris[t + 1] ?? 0;
    const c = tris[t + 2] ?? 0;
    const root = find(a);
    const piece = pieces.get(root) ?? { area: 0, tris: [], first: t };
    piece.area += triangleArea(positions, a, b, c);
    piece.tris.push(a, b, c);
    pieces.set(root, piece);
  }
  return [...pieces.values()].sort((p, q) => q.area - p.area || p.first - q.first);
}

/** Keep the largest connected pieces (by area) whose triangles fit into `max`. */
export function dropSmallPieces(
  tris: Uint32Array,
  positions: Float32Array,
  max: number,
): Uint32Array {
  const kept: { first: number; tris: number[] }[] = [];
  let count = 0;
  for (const piece of piecesByArea(tris, positions)) {
    const n = piece.tris.length / 3;
    if (count + n > max) continue;
    kept.push(piece);
    count += n;
  }
  kept.sort((p, q) => p.first - q.first);
  return new Uint32Array(kept.flatMap((piece) => piece.tris));
}

function triangleArea(p: Float32Array, a: number, b: number, c: number): number {
  const ax = (p[b * 3] ?? 0) - (p[a * 3] ?? 0);
  const ay = (p[b * 3 + 1] ?? 0) - (p[a * 3 + 1] ?? 0);
  const az = (p[b * 3 + 2] ?? 0) - (p[a * 3 + 2] ?? 0);
  const bx = (p[c * 3] ?? 0) - (p[a * 3] ?? 0);
  const by = (p[c * 3 + 1] ?? 0) - (p[a * 3 + 1] ?? 0);
  const bz = (p[c * 3 + 2] ?? 0) - (p[a * 3 + 2] ?? 0);
  const x = ay * bz - az * by;
  const y = az * bx - ax * bz;
  const z = ax * by - ay * bx;
  return Math.sqrt(x * x + y * y + z * z) / 2;
}

/**
 * Every indexed triangle once more in reverse winding (same vertices), materials single-sided:
 * both sides render with the stored normals.
 */
export function mirrorTriangles(doc: Document): void {
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const indices = prim.getIndices();
      if (!indices) continue;
      const count = indices.getCount();
      const out = new Uint32Array(count * 2);
      for (let t = 0; t < count; t += 3) {
        const a = indices.getScalar(t);
        const b = indices.getScalar(t + 1);
        const c = indices.getScalar(t + 2);
        out.set([a, b, c], t);
        out.set([a, c, b], count + t);
      }
      const vertices = prim.getAttribute('POSITION')?.getCount() ?? 0;
      indices.setArray(vertices > 65535 ? out : new Uint16Array(out));
      prim.getMaterial()?.setDoubleSided(false);
    }
  }
}
