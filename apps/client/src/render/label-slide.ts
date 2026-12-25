/**
 * M6 (docs/modules/client-render-world.md „Lidé“): where the plate of a person goes when its place above
 * the head is under the HUD or outside the screen. A person in sight keeps the name: the plate moves
 * to the nearest free place (beside the HUD piece, beside the figure, below the feet) and stays
 * whole inside the screen. Pure: boxes in label-layer px, y down.
 */

export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface Offset {
  readonly x: number;
  readonly y: number;
}

/** A plate never comes closer to the edge of the screen than this. */
const EDGE_PX = 12;
/** Free gap to a HUD piece and to the figure. */
const GAP_PX = 5;
/** A place this near the present one wins over a slightly shorter move: no jumping to and fro. */
const STAY_PX = 24;
/** A plate farther from its place than this would belong to nobody; below the feet is always near. */
export const MAX_SLIDE_PX = 90;

export const overlaps = (a: Rect, b: Rect): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

const moved = ({ left, top, right, bottom }: Rect, { x, y }: Offset): Rect => ({
  left: left + x,
  top: top + y,
  right: right + x,
  bottom: bottom + y,
});

/** What brings `low…high` between `from` and `to` (0 when it is there). */
const clampBy = (low: number, high: number, from: number, to: number): number =>
  low < from ? from - low : high > to ? to - high : 0;

/**
 * The shortest move of `plate` (its place above the head) to a free one, null = there is none.
 * `body` = the figure on the screen: never under its own plate. `present` = the move drawn now, `sideways` =
 * farthest move to a side (px) for a tall thing that is no figure.
 */
export function freePlace(
  plate: Rect,
  body: Rect,
  size: { readonly width: number; readonly height: number },
  taken: readonly Rect[],
  present: Offset | null = null,
  sideways = Infinity,
): Offset | null {
  const inside = ({ x, y }: Offset): Offset => ({
    x: x + clampBy(plate.left + x, plate.right + x, EDGE_PX, size.width - EDGE_PX),
    y: y + clampBy(plate.top + y, plate.bottom + y, EDGE_PX, size.height - EDGE_PX),
  });
  const free = (offset: Offset) => {
    if (Math.abs(offset.x) > sideways) return false;
    const box = moved(plate, offset);
    return !overlaps(box, body) && !taken.some((rect) => overlaps(box, rect));
  };
  const home = inside({ x: 0, y: 0 });
  if (free(home)) return home;

  const below = body.bottom + GAP_PX - plate.top;
  const candidates: { offset: Offset; near: boolean }[] = [];
  const add = (x: number, y: number, near = false) =>
    candidates.push({ offset: inside({ x, y }), near });
  add(body.right + GAP_PX - plate.left, home.y, true);
  add(body.left - GAP_PX - plate.right, home.y, true);
  add(home.x, below, true);
  // Beside the head instead of above it.
  add(body.right + GAP_PX - plate.left, body.top - plate.top, true);
  add(body.left - GAP_PX - plate.right, body.top - plate.top, true);
  for (const rect of taken) {
    const beside = [rect.right + GAP_PX - plate.left, rect.left - GAP_PX - plate.right];
    for (const x of beside) {
      add(x, home.y);
      add(x, below, Math.abs(x) <= MAX_SLIDE_PX);
    }
    // A tall thing: beside it right under the HUD piece, before its feet, where the player stands. A piece that
    // reaches below its feet has no such place: its lower edge may be half a screen away.
    if (sideways < Infinity && rect.bottom + GAP_PX < body.bottom) {
      const under = rect.bottom + GAP_PX - plate.top;
      add(body.right + GAP_PX - plate.left, under, true);
      add(body.left - GAP_PX - plate.right, under, true);
    }
    add(home.x, rect.top - GAP_PX - plate.bottom);
    add(home.x, rect.bottom + GAP_PX - plate.top);
  }
  let best: Offset | null = null;
  let bestCost = Infinity;
  for (const { offset, near } of candidates) {
    const length = Math.hypot(offset.x, offset.y);
    const stays =
      present !== null && Math.hypot(offset.x - present.x, offset.y - present.y) < STAY_PX;
    const cost = stays ? length - STAY_PX : length;
    if (cost >= bestCost || (!near && length > MAX_SLIDE_PX) || !free(offset)) continue;
    best = offset;
    bestCost = cost;
  }
  return best;
}
