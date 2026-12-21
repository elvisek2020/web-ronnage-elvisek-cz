/**
 * Outfit tint mask (M4.3.1, ADR 0017 §8, docs/milestones/M4.3.1.md §3.3.10): a per-vertex float
 * attribute `_TINT_MASK` (1 = cloth, tinted with the outfit colour; 0 = leather, metal, buttons,
 * embroidery). A vertex is cloth when most of its triangles have a cloth texel at their UV
 * centroid; cloth is recognised by HSV ranges per outfit set (recipe `tint_mask.cloth`). The cloth
 * texels of a rule with `lift_mean` are brightened (hue kept) so tints give clean colours.
 */
import type { Document, Primitive, Texture } from '@gltf-transform/core';
import { rgbaToPng, toRgba } from './image';

export const TINT_MASK_ATTRIBUTE = '_TINT_MASK';

export interface ClothRule {
  /** Hue range in degrees (min may exceed max to wrap through 0). */
  readonly hue: readonly [number, number];
  readonly sat: readonly [number, number];
  readonly val: readonly [number, number];
  /** Texels of this rule are lifted so their mean luminance (0–255) becomes this. */
  readonly lift_mean?: number | undefined;
  /** Only triangles whose centroid height (bind pose, m) lies in this range (e.g. no boots). */
  readonly y?: readonly [number, number] | undefined;
}

/** sRGB 0–255 → hue (deg), saturation, value (0–1). */
export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max, max / 255];
}

/** Index of the first matching cloth rule, -1 when the texel is not cloth. */
export function clothRule(r: number, g: number, b: number, rules: readonly ClothRule[]): number {
  const [h, s, v] = rgbToHsv(r, g, b);
  return rules.findIndex((rule) => {
    const [h0, h1] = rule.hue;
    const inHue = h0 <= h1 ? h >= h0 && h <= h1 : h >= h0 || h <= h1;
    return inHue && s >= rule.sat[0] && s <= rule.sat[1] && v >= rule.val[0] && v <= rule.val[1];
  });
}

export function isCloth(r: number, g: number, b: number, rules: readonly ClothRule[]): boolean {
  return clothRule(r, g, b, rules) >= 0;
}

interface Pixels {
  data: Uint8Array;
  readonly width: number;
  readonly height: number;
}

function texel(px: Pixels, u: number, v: number): [number, number, number] {
  const x = Math.min(px.width - 1, Math.max(0, Math.floor((u - Math.floor(u)) * px.width)));
  const y = Math.min(px.height - 1, Math.max(0, Math.floor((v - Math.floor(v)) * px.height)));
  const o = (y * px.width + x) * 4;
  return [px.data[o] ?? 0, px.data[o + 1] ?? 0, px.data[o + 2] ?? 0];
}

/** Per-vertex mask (0/1) of an indexed primitive by majority vote of its triangles (pure). */
export function vertexClothMask(
  uvs: Float32Array,
  indices: ArrayLike<number>,
  vertexCount: number,
  clothAt: (u: number, v: number, y: number) => boolean,
  heights?: Float32Array,
): Float32Array<ArrayBuffer> {
  const votes = new Int32Array(vertexCount);
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t] ?? 0;
    const b = indices[t + 1] ?? 0;
    const c = indices[t + 2] ?? 0;
    const u = ((uvs[a * 2] ?? 0) + (uvs[b * 2] ?? 0) + (uvs[c * 2] ?? 0)) / 3;
    const v = ((uvs[a * 2 + 1] ?? 0) + (uvs[b * 2 + 1] ?? 0) + (uvs[c * 2 + 1] ?? 0)) / 3;
    const y = heights
      ? ((heights[a] ?? 0) + (heights[b] ?? 0) + (heights[c] ?? 0)) / 3
      : Number.NaN;
    const vote = clothAt(u, v, y) ? 1 : -1;
    votes[a] = (votes[a] ?? 0) + vote;
    votes[b] = (votes[b] ?? 0) + vote;
    votes[c] = (votes[c] ?? 0) + vote;
  }
  const mask = new Float32Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) mask[i] = (votes[i] ?? 0) > 0 ? 1 : 0;
  return mask;
}

/**
 * Lift the cloth texels of every rule with `lift_mean` so their mean Rec. 709 luminance becomes
 * that value (hue kept, gain 1–2.5). Returns the gain per rule.
 */
export function liftCloth(px: Pixels, rules: readonly ClothRule[]): number[] {
  const sums = rules.map(() => 0);
  const counts = rules.map(() => 0);
  const ruleOf = new Int8Array(px.width * px.height).fill(-1);
  for (let i = 0, p = 0; i < px.data.length; i += 4, p++) {
    const r = px.data[i] ?? 0;
    const g = px.data[i + 1] ?? 0;
    const b = px.data[i + 2] ?? 0;
    const rule = clothRule(r, g, b, rules);
    if (rule < 0) continue;
    ruleOf[p] = rule;
    sums[rule] = (sums[rule] ?? 0) + 0.2126 * r + 0.7152 * g + 0.0722 * b;
    counts[rule] = (counts[rule] ?? 0) + 1;
  }
  const gains = rules.map((rule, k) => {
    const n = counts[k] ?? 0;
    if (rule.lift_mean === undefined || n === 0) return 1;
    return Math.min(2.5, Math.max(1, rule.lift_mean / ((sums[k] ?? 0) / n)));
  });
  for (let i = 0, p = 0; i < px.data.length; i += 4, p++) {
    const gain = gains[ruleOf[p] ?? -1];
    if (gain === undefined || gain === 1) continue;
    for (let k = 0; k < 3; k++)
      px.data[i + k] = Math.min(255, Math.round((px.data[i + k] ?? 0) * gain));
  }
  return gains;
}

/**
 * Add `_TINT_MASK` to every primitive in `prims` (they share base colour textures) and lift the
 * cloth texels of those textures. Returns the share of cloth vertices per primitive.
 */
export async function addTintMask(
  doc: Document,
  prims: readonly Primitive[],
  rules: readonly ClothRule[],
): Promise<number[]> {
  const decoded = new Map<Texture, Pixels>();
  const shares: number[] = [];
  for (const prim of prims) {
    const texture = prim.getMaterial()?.getBaseColorTexture();
    const uv = prim.getAttribute('TEXCOORD_0');
    const position = prim.getAttribute('POSITION');
    const indices = prim.getIndices();
    if (!texture || !uv || !position || !indices) continue;
    let px = decoded.get(texture);
    if (!px) {
      const image = texture.getImage();
      if (!image) continue;
      px = await toRgba(image, 4096);
      decoded.set(texture, px);
    }
    const uvs = new Float32Array(uv.getCount() * 2);
    const el: number[] = [];
    for (let i = 0; i < uv.getCount(); i++) {
      uv.getElement(i, el);
      uvs[i * 2] = el[0] ?? 0;
      uvs[i * 2 + 1] = el[1] ?? 0;
    }
    const ids = new Uint32Array(indices.getCount());
    for (let i = 0; i < ids.length; i++) ids[i] = indices.getScalar(i);
    const heights = new Float32Array(position.getCount());
    for (let i = 0; i < position.getCount(); i++) heights[i] = position.getElement(i, el)[1] ?? 0;
    const source = px;
    const mask = vertexClothMask(
      uvs,
      ids,
      position.getCount(),
      (u, v, y) => {
        const rule = rules[clothRule(...texel(source, u, v), rules)];
        return rule !== undefined && (rule.y === undefined || (y >= rule.y[0] && y <= rule.y[1]));
      },
      heights,
    );
    prim.setAttribute(
      TINT_MASK_ATTRIBUTE,
      doc.createAccessor().setType('SCALAR').setArray(mask).setBuffer(position.getBuffer()),
    );
    shares.push(mask.reduce((sum, m) => sum + m, 0) / Math.max(1, mask.length));
  }
  if (rules.some((rule) => rule.lift_mean !== undefined)) {
    for (const [texture, px] of decoded) {
      liftCloth(px, rules);
      texture.setImage(await rgbaToPng(px.data, px.width, px.height)).setMimeType('image/png');
    }
  }
  return shares;
}
