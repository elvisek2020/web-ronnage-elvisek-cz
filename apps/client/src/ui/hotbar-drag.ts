/**
 * What a drag does to the action bar (M7, docs/milestones/M7.md §9.4; M4.16: the pointer part is
 * `ui/drag`). Sources are skill book rows and bag items (an entry) and the bar's own slots (moving swaps
 * two slots); the answer is a list of `hotbar_set` messages. Pure, tested in node.
 */
import type { HotbarEntry } from '@ronnage/protocol';
import { REMOVE_DISTANCE_PX, type DragPayload } from './drag/contracts';

/** What is being dragged. */
export type HotbarDragPayload =
  | { kind: 'entry'; entry: HotbarEntry }
  /** A bar slot (0-based) moved onto another one: the two swap. */
  | { kind: 'slot'; from: number };

/** What a drag (`ui/drag`) means for the bar, null = nothing (a sword from the bag). */
export function hotbarPayload(payload: DragPayload): HotbarDragPayload | null {
  if (payload.fromSlot !== undefined) return { kind: 'slot', from: payload.fromSlot };
  return payload.entry && { kind: 'entry', entry: payload.entry };
}

/** The pointer is well outside of the bar: letting go there takes the thing off it. */
export function awayFrom(
  bar: { left: number; top: number; right: number; bottom: number },
  at: { x: number; y: number },
): boolean {
  const dx = Math.max(bar.left - at.x, 0, at.x - bar.right);
  const dy = Math.max(bar.top - at.y, 0, at.y - bar.bottom);
  return Math.hypot(dx, dy) > REMOVE_DISTANCE_PX;
}

/**
 * The `hotbar_set` messages of a drop (in send order): a slot onto another swaps both (the source gets
 * what the target held, maybe null). An entry from the book or the bag that is on the bar already moves
 * from there, a new one sets the slot and what was there goes to the first empty one, when there is any.
 * A slot onto itself and an entry equal to what the slot holds send nothing.
 *
 * M4.18: the server takes attack and sit only while they lie on the bar (`basic_action`), so one on an older bar is
 * set on its new slot before the old one is overwritten.
 */
export function dropMessages(
  bar: readonly (HotbarEntry | null)[],
  target: number,
  payload: HotbarDragPayload,
): { slot: number; entry: HotbarEntry | null }[] {
  if (target < 0 || target >= bar.length) return [];
  const current = bar[target] ?? null;
  let from: number;
  if (payload.kind === 'entry') {
    const { entry } = payload;
    if (sameEntry(current, entry)) return [];
    from = bar.findIndex((held) => sameEntry(held, entry));
    if (from < 0) {
      const free = current === null ? -1 : bar.indexOf(null);
      const placed = { slot: target, entry };
      if (free < 0) return [placed];
      const moved = { slot: free, entry: current };
      return current?.type === 'action' ? [moved, placed] : [placed, moved];
    }
  } else from = payload.from;
  if (from === target || from < 0 || from >= bar.length) return [];
  const moved = bar[from] ?? null;
  if (sameEntry(moved, current)) return [];
  const there = { slot: target, entry: moved };
  const back = { slot: from, entry: current };
  if (current?.type !== 'action') return [there, back];
  if (moved?.type !== 'action') return [back, there];
  // Attack and sit change places: one of them waits on a third slot meanwhile.
  const spare = bar.findIndex((entry, slot) => slot !== target && slot !== from);
  if (spare < 0) return [there, back];
  return [{ slot: spare, entry: current }, there, back, { slot: spare, entry: bar[spare] ?? null }];
}

export function sameEntry(a: HotbarEntry | null, b: HotbarEntry | null): boolean {
  if (a === null || b === null) return a === b;
  return a.type === b.type && a.id === b.id;
}

/** Applies `hotbar_set` messages to a bar copy (the optimistic view until `hotbar` answers). */
export function applyHotbarSets(
  bar: readonly (HotbarEntry | null)[],
  sets: readonly { slot: number; entry: HotbarEntry | null }[],
): (HotbarEntry | null)[] {
  const next = [...bar];
  for (const set of sets) if (set.slot >= 0 && set.slot < next.length) next[set.slot] = set.entry;
  return next;
}
