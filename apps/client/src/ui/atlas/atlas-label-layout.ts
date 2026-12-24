/**
 * M6.3 (docs/modules/client-world-map.md): where the name of a place stands that the painting itself
 * shows (the walled town, the suburb, the windmill, the lighthouse). Such a name never lies on its own
 * drawing: it takes the first side with room, seen from the names and stones that are already placed.
 * Pure (px of the viewport, tested); `atlas.ts` measures the names and moves them.
 */

/** A box on the screen: its middle and half its size (px). */
export interface LabelBox {
  readonly x: number;
  readonly y: number;
  readonly hw: number;
  readonly hh: number;
}

export type LabelSide = 'above' | 'below' | 'right' | 'left';

/** Air between a drawing and its name (px). */
const GAP_PX = 4;
/** Overlaps up to this (px²) do not count: the halo of a name is wider than its letters. */
const SLACK_PX2 = 12;

/** Width of the whole land on the screen (px) at which its names have their full size, and the least share of it. */
const FULL_NAMES_LAND_PX = 690;
const LEAST_NAME_SCALE = 0.66;

/** M6.4: size of the names on the whole map: a sheet half as wide has no room for the same letters. Pure. */
export const atlasNameScale = (landPx: number): number =>
  Math.min(1, Math.max(LEAST_NAME_SCALE, landPx / FULL_NAMES_LAND_PX));

/** Overlapping area of two boxes (px²). */
export function overlapOf(a: LabelBox, b: LabelBox): number {
  const w = a.hw + b.hw - Math.abs(a.x - b.x);
  const h = a.hh + b.hh - Math.abs(a.y - b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** The box of a name of `size` on one side of the drawing `sign`. */
export function besideBox(
  sign: LabelBox,
  size: { readonly hw: number; readonly hh: number },
  side: LabelSide,
): LabelBox {
  const { hw, hh } = size;
  const dx = side === 'right' ? 1 : side === 'left' ? -1 : 0;
  const dy = side === 'below' ? 1 : side === 'above' ? -1 : 0;
  return {
    x: sign.x + dx * (sign.hw + GAP_PX + hw),
    y: sign.y + dy * (sign.hh + GAP_PX + hh),
    hw,
    hh,
  };
}

/** The first box that meets nothing in `taken`, null when every side is taken: two names on each other tell nothing. */
export function clearBox(boxes: readonly LabelBox[], taken: readonly LabelBox[]): LabelBox | null {
  const box = freeBox(boxes, taken);
  let covered = 0;
  for (const other of taken) covered += overlapOf(box, other);
  return covered <= SLACK_PX2 ? box : null;
}

/** The first box that meets nothing in `taken`; without one the box that covers the least of it. */
export function freeBox(boxes: readonly LabelBox[], taken: readonly LabelBox[]): LabelBox {
  let best = boxes[0] as LabelBox;
  let least = Number.POSITIVE_INFINITY;
  for (const box of boxes) {
    let covered = 0;
    for (const other of taken) covered += overlapOf(box, other);
    if (covered <= SLACK_PX2) return box;
    if (covered < least) {
      best = box;
      least = covered;
    }
  }
  return best;
}
