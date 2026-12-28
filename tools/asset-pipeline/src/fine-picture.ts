/**
 * The person (20261228): colour and relief of heads and hair, made for a picture somebody looks at closely.
 *
 * A skin is painted in one skin colour and tinted with another in the client. Grey (`desaturate`) loses what makes a
 * face alive: lips, cheeks, the tip of the nose, ears. `finePicture` divides the paint by its own mean colour instead,
 * so what stays is „redder than the rest“ and „darker than the rest“, and any skin colour can be multiplied into it.
 *
 * Only the texels the triangles use count for the mean and are kept; the rest of the picture is flat and costs nothing.
 */
import type { Primitive } from '@gltf-transform/core';
import type { FineRecipe } from './recipes';
import { encodeWebp, rawPixels, type RawPicture } from './image';

/** Texels around the used ones that keep the picture (mipmaps read them). */
const MARGIN_PX = 12;

/** 1 for every texel the triangles of `prims` cover, `MARGIN_PX` round them included. UVs repeat. */
export function usedTexels(prims: readonly Primitive[], size: number): Uint8Array {
  const used = new Uint8Array(size * size);
  const at = [0, 0];
  for (const prim of prims) {
    const uv = prim.getAttribute('TEXCOORD_0');
    const indices = prim.getIndices();
    if (!uv) continue;
    const count = indices?.getCount() ?? uv.getCount();
    for (let i = 0; i + 2 < count; i += 3) {
      const corner = [0, 1, 2].map((k) => {
        uv.getElement(indices?.getScalar(i + k) ?? i + k, at);
        return [at[0]! * size, at[1]! * size] as const;
      });
      const [a, b, c] = corner as [
        readonly [number, number],
        readonly [number, number],
        readonly [number, number],
      ];
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      const xs = corner.map(([x]) => x);
      const ys = corner.map(([, y]) => y);
      for (let y = Math.floor(Math.min(...ys)); y <= Math.max(...ys); y += 1) {
        for (let x = Math.floor(Math.min(...xs)); x <= Math.max(...xs); x += 1) {
          const [px, py] = [x + 0.5, y + 0.5];
          const u = ((b[0] - px) * (c[1] - py) - (c[0] - px) * (b[1] - py)) / area;
          const v = ((c[0] - px) * (a[1] - py) - (a[0] - px) * (c[1] - py)) / area;
          if (u < -0.02 || v < -0.02 || u + v > 1.02) continue;
          used[(((y % size) + size) % size) * size + (((x % size) + size) % size)] = 1;
        }
      }
    }
  }
  return widened(used, size);
}

function widened(used: Uint8Array, size: number): Uint8Array {
  let from = used;
  for (let step = 0; step < MARGIN_PX; step += 1) {
    const next = from.slice();
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        if (from[y * size + x]) continue;
        const left = from[y * size + Math.max(x - 1, 0)];
        const right = from[y * size + Math.min(x + 1, size - 1)];
        const up = from[Math.max(y - 1, 0) * size + x];
        const down = from[Math.min(y + 1, size - 1) * size + x];
        if (left || right || up || down) next[y * size + x] = 1;
      }
    }
    from = next;
  }
  return from;
}

/** Paint divided by its mean colour, `mean` = what the mean becomes (0–255). In place, pure integers. */
export function ownColour(
  data: Uint8Array,
  used: Uint8Array,
  {
    hue,
    contrast,
    mean,
  }: { readonly hue: number; readonly contrast: number; readonly mean: number },
): void {
  const sum = [0, 0, 0];
  let count = 0;
  for (let i = 0; i < used.length; i += 1) {
    if (!used[i]) continue;
    count += 1;
    for (let k = 0; k < 3; k += 1) sum[k]! += data[i * 4 + k]!;
  }
  const middle = sum.map((value) => Math.max(value / Math.max(count, 1), 1));
  for (let i = 0; i < used.length; i += 1) {
    const share = [0, 1, 2].map((k) => (used[i] ? data[i * 4 + k]! / middle[k]! : 1));
    const light = 0.2126 * share[0]! + 0.7152 * share[1]! + 0.0722 * share[2]!;
    const shown = light ** contrast;
    for (let k = 0; k < 3; k += 1) {
      const value = mean * shown * (1 + (hue * (share[k]! - light)) / Math.max(light, 1e-3));
      data[i * 4 + k] = Math.round(Math.min(Math.max(value, 0), 255));
    }
    data[i * 4 + 3] = 255;
  }
}

const ramp = (from: number, to: number, x: number): number => {
  const t = Math.min(Math.max((x - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Mean over a square of `2 * reach + 1` texels, only the used ones; three rounds of it are as good as a Gauss curve. */
function blurred(
  from: Float32Array,
  weight: Float32Array,
  size: number,
  reach: number,
): Float32Array {
  let field = from;
  for (let round = 0; round < 3; round += 1) {
    for (const [step, line] of [
      [1, size],
      [size, 1],
    ] as const) {
      const next = new Float32Array(field.length);
      for (let row = 0; row < size; row += 1) {
        const at = (i: number) => row * line + i * step;
        const sum = [0, 0, 0, 0];
        const add = (i: number, sign: number) => {
          if (i < 0 || i >= size) return;
          const w = weight[at(i)]! * sign;
          for (let k = 0; k < 3; k += 1) sum[k]! += field[at(i) * 3 + k]! * w;
          sum[3]! += w;
        };
        for (let i = 0; i < reach; i += 1) add(i, 1);
        for (let i = 0; i < size; i += 1) {
          add(i + reach, 1);
          for (let k = 0; k < 3; k += 1)
            next[at(i) * 3 + k] = sum[3]! > 0.5 ? sum[k]! / sum[3]! : field[at(i) * 3 + k]!;
          add(i - reach, -1);
        }
      }
      field = next;
    }
  }
  return field;
}

/** See `scalp` in the recipe. In place, on a finished picture. */
export function softenScalp(
  data: Uint8Array,
  used: Uint8Array,
  size: number,
  {
    brow: [left, top, right, low],
    back,
    ears,
    nape,
    soft,
    clear,
  }: NonNullable<FineRecipe['scalp']>,
): void {
  const [fromX, fromY, toX, toY] = back;
  const inBack = (x: number, y: number) =>
    x > fromX && y > fromY + ((toY - fromY) * Math.min(x - fromX, toX - fromX)) / (toX - fromX);
  /** The neck begins at another height on each of the two pieces; there both must end as painted. */
  const middle = (ears[0][0] + ears[1][0]) / 2;
  const aboveNeck = (x: number, y: number) => {
    const end = nape[x < middle ? 0 : 1];
    return ramp(end, end - soft * 0.4, y);
  };
  /** How much of the smooth picture a place takes. */
  const share = (x: number, y: number): number => {
    if (inBack(x, y))
      return ears.reduce(
        (min, [ex, ey, r]) => Math.min(min, ramp(r, r * 1.7, Math.hypot(x - ex, y - ey))),
        aboveNeck(x, y),
      );
    const inside =
      ramp(left - soft / 2, left + soft / 2, x) *
      ramp(right + soft / 2, right - soft / 2, x) *
      ramp(top - soft / 2, top + soft / 2, y);
    return (1 - inside) * ramp(low, low - soft, y);
  };
  const skin = [0, 0, 0, 0];
  const pieces = [new Float32Array(size * size), new Float32Array(size * size)];
  const colour = new Float32Array(size * size * 3);
  for (let i = 0; i < used.length; i += 1) {
    for (let k = 0; k < 3; k += 1) colour[i * 3 + k] = data[i * 4 + k]!;
    if (!used[i]) continue;
    const [x, y] = [((i % size) + 0.5) / size, (Math.floor(i / size) + 0.5) / size];
    pieces[inBack(x, y) ? 1 : 0]![i] = 1;
    // The brow says what the skin of this head looks like.
    if (x > left + soft && x < right - soft && y > top + soft / 2 && y < top + soft) {
      for (let k = 0; k < 3; k += 1) skin[k]! += data[i * 4 + k]!;
      skin[3]! += 1;
    }
  }
  for (const weight of pieces) {
    const field = blurred(colour, weight, size, Math.round((soft * size) / 3));
    for (let i = 0; i < used.length; i += 1) {
      if (!weight[i]) continue;
      const [x, y] = [((i % size) + 0.5) / size, (Math.floor(i / size) + 0.5) / size];
      const part = share(x, y);
      const lift = weight === pieces[1] ? aboveNeck(x, y) : 0;
      for (let k = 0; k < 3; k += 1) {
        const calm = field[i * 3 + k]! + (skin[k]! / skin[3]! - field[i * 3 + k]!) * clear;
        // Round the ears the paint stays and only its shade is taken off.
        const lit = 1 + lift * (calm / Math.max(field[i * 3 + k]!, 1) - 1);
        const own = Math.min(data[i * 4 + k]! * lit, 255);
        data[i * 4 + k] = Math.round(own * (1 - part) + calm * part);
      }
    }
  }
}

export interface FinePicture {
  readonly colour: Uint8Array;
  readonly relief: Uint8Array | null;
}

/**
 * Where a UV of the source lies in the picture that ships: the kept corner, or a patch beside the face that has room
 * for the back of the neck. Throws for a UV without a place: the client would show some other part of the skin there
 * (the first cut gave the woman a mouth on the nape).
 */
export function placeUv([u, v]: readonly [number, number], recipe: FineRecipe): [number, number] {
  for (const { from, to, scale } of recipe.patches) {
    if (u < from[0] || v < from[1] || u > from[0] + from[2] || v > from[1] + from[3]) continue;
    return [
      to[0] + ((u - from[0]) * scale) / recipe.crop,
      to[1] + ((v - from[1]) * scale) / recipe.crop,
    ];
  }
  const inside = [u, v].every((value) => value >= -1e-4 && value <= recipe.crop + 1e-4);
  if (!inside)
    throw new Error(`UV ${u.toFixed(3)} ${v.toFixed(3)} is neither in the crop nor in a patch`);
  return [u / recipe.crop, v / recipe.crop];
}

/** The picture that ships, not yet graded: the kept corner of the source with its patches laid in. */
async function assembled(input: Uint8Array, px: number, recipe: FineRecipe): Promise<RawPicture> {
  const page = await rawPixels(input, px, px, [0, 0, recipe.crop, recipe.crop]);
  for (const { from, to, scale } of recipe.patches) {
    const [width, height] = [from[2], from[3]].map((edge) =>
      Math.round(((edge * scale) / recipe.crop) * px),
    ) as [number, number];
    const patch = await rawPixels(input, width, height, from);
    const [left, top] = to.map((value) => Math.round(value * px)) as [number, number];
    for (let y = 0; y < height; y += 1) {
      const row = patch.data.subarray(y * width * 4, (y + 1) * width * 4);
      page.data.set(row, ((top + y) * px + left) * 4);
    }
  }
  return page;
}

/** Both pictures of a skin or a head of hair, as WebP. `prims` = who uses them (UVs already placed), null = the whole picture. */
export async function finePicture(
  colour: Uint8Array,
  relief: Uint8Array | null,
  prims: readonly Primitive[] | null,
  recipe: FineRecipe,
): Promise<FinePicture> {
  const usedAt = (px: number) => (prims ? usedTexels(prims, px) : new Uint8Array(px * px).fill(1));
  const paint = await assembled(colour, recipe.px, recipe);
  const used = usedAt(recipe.px);
  ownColour(paint.data, used, recipe);
  if (recipe.scalp) softenScalp(paint.data, used, recipe.px, recipe.scalp);
  const picture = await encodeWebp(paint, recipe.quality);
  if (!relief) return { colour: picture, relief: null };
  const bumps = await assembled(relief, recipe.relief_px, recipe);
  usedAt(recipe.relief_px).forEach((keep, i) => {
    if (!keep) bumps.data.set([128, 128, 255], i * 4);
    bumps.data[i * 4 + 3] = 255;
  });
  return { colour: picture, relief: await encodeWebp(bumps, recipe.relief_quality) };
}
