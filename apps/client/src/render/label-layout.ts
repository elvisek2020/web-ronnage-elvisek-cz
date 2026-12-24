/**
 * Screen-space declutter of nameplates (pure: no DOM, no three.js). Every frame the world view
 * projects the visible nameplates (with the speech bubble of their owner, if any) to boxes in CSS
 * pixels of the label layer and `layoutLabels` returns how far each box must move up so that it
 * does not cover a box placed before it.
 *
 * Order of placement: higher `priority` first (own nameplate, then the current target, then the
 * rest), then the box lower on the screen (nearer the camera in the usual top-down view) first,
 * then the smaller id (deterministic). A placed box never moves again; a later box that overlaps
 * one horizontally climbs to the first free slot above its natural position, keeping `gapPx`
 * between boxes. Boxes that overlap nothing keep shift 0. The shift is capped at `maxShiftPx`
 * (in a dense crowd the rest may overlap instead of flying off) and never lifts a box's top above
 * `minTopPx` (the top edge of the label layer: such a box stays at the edge and may overlap).
 *
 * Hysteresis: the caller passes `sortBias = labelSortBias(last frame's shift)`, so the boxes are
 * ordered by where they were placed last frame. A box stacked above another sorts at least one
 * box height (plus the gap) behind it, so a few pixels of wobble in their natural heights never
 * swaps them; they trade roles once the upper one no longer needs to climb.
 *
 * Crowds: a box with `yieldPx` (other players, bots) climbs at most that far. Where it would have to go
 * higher or lie over another box it gets `LABEL_NO_ROOM`: it is not drawn and takes no place, else the names
 * of fifty characters pile up into a tower metres above their heads.
 *
 * Cost: sorting is O(n log n); each box scans the placed ones and sorts the horizontally
 * overlapping ones, so O(n² log n) in the worst case – n is capped by the area of interest
 * (dozens), and boxes that touch nobody cost O(n).
 */

/** Instead of a shift: no free place within `yieldPx`, the box is not drawn now. */
export const LABEL_NO_ROOM = -1;
/** Gap kept between stacked boxes (px). */
export const LABEL_GAP_PX = 2;
/** Largest upward shift of one box (px); beyond it the box stays at the cap (may overlap). */
export const LABEL_MAX_SHIFT_PX = 240;
/**
 * Sort bonus (px) of a box that was not shifted in the previous frame (`labelSortBias`): a box
 * that stayed put keeps its place against a new or shifted box at almost the same height.
 */
export const LABEL_STICKY_PX = 6;
/** How quickly a drawn shift follows its target (1/s): rising faster than settling back. */
export const LABEL_RISE_RATE = 22;
export const LABEL_SETTLE_RATE = 9;
/** Below this difference (px) the drawn shift snaps to the target. */
export const LABEL_SNAP_PX = 0.5;

/** Placement priorities (higher keeps its place). */
export const LABEL_PRIORITY = Object.freeze({ bot: -1, other: 0, target: 1, self: 2 });

/** A label's natural box in CSS pixels of the label layer (y grows downwards). */
export interface LabelRect {
  readonly id: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  /** Higher is placed first and therefore stays (`LABEL_PRIORITY`). */
  readonly priority: number;
  /** Added to `bottom` for the ordering only (hysteresis, `labelSortBias`). */
  readonly sortBias?: number;
  /** Climbs at most this far (px) and gives way instead of overlapping; absent = always drawn. */
  readonly yieldPx?: number | undefined;
}

export interface LabelLayoutOptions {
  readonly gapPx?: number;
  readonly maxShiftPx?: number;
  /** A shift never moves a box's top above this y (px; default: no limit). */
  readonly minTopPx?: number;
}

interface Placed {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * Sort bias of a box from its shift in the previous frame (undefined = new box): an unshifted or
 * new box gets `LABEL_STICKY_PX`, a shifted one minus its shift, i.e. it is ordered by the bottom
 * it was placed at. Stacked boxes keep their order while they stay stacked (one box height of
 * margin instead of a few pixels), so their labels do not trade places frame by frame.
 */
export function labelSortBias(previousShift: number | undefined): number {
  return previousShift !== undefined && previousShift > 0 ? -previousShift : LABEL_STICKY_PX;
}

// Scratch reused by every call (the layout runs every frame; single-threaded, not re-entrant).
const ordered: LabelRect[] = [];
const placedPool: Placed[] = [];
const blockers: Placed[] = [];

function byLowestFirst(a: Placed, b: Placed): number {
  return b.bottom - a.bottom || a.top - b.top;
}

function validRect(rect: LabelRect): boolean {
  return (
    Number.isFinite(rect.left) &&
    Number.isFinite(rect.right) &&
    Number.isFinite(rect.top) &&
    Number.isFinite(rect.bottom) &&
    rect.right > rect.left &&
    rect.bottom > rect.top
  );
}

function compareRects(a: LabelRect, b: LabelRect): number {
  if (a.priority !== b.priority) return b.priority - a.priority;
  const ay = a.bottom + (a.sortBias ?? 0);
  const by = b.bottom + (b.sortBias ?? 0);
  if (ay !== by) return by - ay;
  return a.id - b.id;
}

/**
 * Upward shift (px, ≥ 0, or `LABEL_NO_ROOM`) of every rect, keyed by id. Invalid rects (non-finite, empty) get 0 and
 * are no obstacle; the result does not depend on the input order. `out` (cleared first) is
 * reused for the result when given, so a per-frame caller allocates nothing.
 */
export function layoutLabels(
  rects: readonly LabelRect[],
  options: LabelLayoutOptions = {},
  out: Map<number, number> = new Map(),
): Map<number, number> {
  const gap = Math.max(0, options.gapPx ?? LABEL_GAP_PX);
  const maxShift = Math.max(0, options.maxShiftPx ?? LABEL_MAX_SHIFT_PX);
  const minTop = options.minTopPx ?? Number.NEGATIVE_INFINITY;
  const shifts = out;
  shifts.clear();
  ordered.length = 0;
  for (const rect of rects) {
    shifts.set(rect.id, 0);
    if (validRect(rect)) ordered.push(rect);
  }
  ordered.sort(compareRects);

  let placedCount = 0;
  for (const rect of ordered) {
    blockers.length = 0;
    for (let i = 0; i < placedCount; i++) {
      const other = placedPool[i] as Placed;
      if (rect.left < other.right && rect.right > other.left) blockers.push(other);
    }
    const height = rect.bottom - rect.top;
    let bottom = rect.bottom;
    if (blockers.length > 0) {
      // Lowest first: a box below the candidate stays below (it only moves up), a box above it
      // means every later one is above too.
      blockers.sort(byLowestFirst);
      for (const other of blockers) {
        if (other.top >= bottom + gap) continue;
        if (other.bottom + gap <= bottom - height) break;
        bottom = other.top - gap;
      }
    }
    const limit = Math.min(maxShift, Math.max(rect.top - minTop, 0));
    if (rect.yieldPx !== undefined && rect.bottom - bottom > Math.min(rect.yieldPx, limit)) {
      shifts.set(rect.id, LABEL_NO_ROOM);
      continue;
    }
    const shift = Math.min(Math.max(rect.bottom - bottom, 0), limit);
    shifts.set(rect.id, shift);
    let slot = placedPool[placedCount];
    if (!slot) {
      slot = { left: 0, right: 0, top: 0, bottom: 0 };
      placedPool.push(slot);
    }
    slot.left = rect.left;
    slot.right = rect.right;
    slot.top = rect.top - shift;
    slot.bottom = rect.bottom - shift;
    placedCount++;
  }
  ordered.length = 0;
  blockers.length = 0;
  return shifts;
}

/**
 * Next drawn shift: eases `current` towards `target` (frame-rate independent, rising at
 * `LABEL_RISE_RATE`, settling at `LABEL_SETTLE_RATE`) and snaps within `LABEL_SNAP_PX`.
 */
export function easeShift(current: number, target: number, dtS: number): number {
  if (!Number.isFinite(current)) return target;
  const delta = target - current;
  if (Math.abs(delta) <= LABEL_SNAP_PX) return target;
  if (!(dtS > 0)) return current;
  const rate = delta > 0 ? LABEL_RISE_RATE : LABEL_SETTLE_RATE;
  const next = current + delta * (1 - Math.exp(-rate * dtS));
  return Math.abs(target - next) <= LABEL_SNAP_PX ? target : next;
}
