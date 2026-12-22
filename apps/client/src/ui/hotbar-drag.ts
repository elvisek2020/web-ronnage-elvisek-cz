/**
 * M7 (docs/milestones/M7.md §9.4): drag and drop onto the action bar. Sources are skill book rows
 * (an entry: a skill or a built-in action) and the bar's own slots (moving swaps two slots);
 * targets are the bar slots (`data-slot`, 1-based). HTML5 drag and drop for the mouse, plus a
 * pointer fallback for touch and pen (HTML5 drag events do not fire there): press, move, release
 * over a slot. The payload parsing is pure and tested in node.
 */
import { HotbarEntrySchema, type HotbarEntry } from '@ronnage/protocol';

/** What is being dragged. */
export type HotbarDragPayload =
  | { kind: 'entry'; entry: HotbarEntry }
  /** A bar slot (0-based) moved onto another one: the two swap. */
  | { kind: 'slot'; from: number };

/** MIME type of the payload in `DataTransfer` (custom, so other drags are ignored). */
export const HOTBAR_DRAG_TYPE = 'application/x-ronnage-hotbar';

/** The payload as stored in `DataTransfer`. */
export function encodeDragPayload(payload: HotbarDragPayload): string {
  return JSON.stringify(payload);
}

/** A valid payload or null (anything else dropped on the bar is ignored). */
export function decodeDragPayload(
  raw: string | null | undefined,
  slotCount: number,
): HotbarDragPayload | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 256) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record.kind === 'slot') {
    const from = record.from;
    return Number.isInteger(from) && (from as number) >= 0 && (from as number) < slotCount
      ? { kind: 'slot', from: from as number }
      : null;
  }
  if (record.kind === 'entry') {
    const parsed = HotbarEntrySchema.safeParse(record.entry);
    return parsed.success ? { kind: 'entry', entry: parsed.data } : null;
  }
  return null;
}

/**
 * The `hotbar_set` messages of a drop (in send order): an entry onto a slot sets it; a slot onto
 * another swaps both (the source gets what the target held, maybe null); a slot onto itself and
 * an entry equal to what the slot holds send nothing.
 */
export function dropMessages(
  bar: readonly (HotbarEntry | null)[],
  target: number,
  payload: HotbarDragPayload,
): { slot: number; entry: HotbarEntry | null }[] {
  if (target < 0 || target >= bar.length) return [];
  const current = bar[target] ?? null;
  if (payload.kind === 'entry') {
    return sameEntry(current, payload.entry) ? [] : [{ slot: target, entry: payload.entry }];
  }
  const from = payload.from;
  if (from === target || from < 0 || from >= bar.length) return [];
  const moved = bar[from] ?? null;
  if (sameEntry(moved, current)) return [];
  return [
    { slot: target, entry: moved },
    { slot: from, entry: current },
  ];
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

/** Element of a bar slot under a client point (pointer fallback), or null. */
function slotAt(x: number, y: number): HTMLElement | null {
  const hit = document.elementFromPoint(x, y);
  return hit instanceof Element ? (hit.closest<HTMLElement>('[data-hotbar-slot]') ?? null) : null;
}

/** Pointer moves farther than this (px) before a touch press counts as a drag. */
const POINTER_DRAG_PX = 8;

/**
 * Makes `source` draggable onto the bar: HTML5 for the mouse, the pointer fallback for touch/pen.
 * `payload()` is read when the drag starts (null = nothing to drag). `onPointerDrop(slot0,
 * payload)` performs a fallback drop (HTML5 drops are handled by the slot's own listener).
 */
export function makeHotbarDraggable(
  source: HTMLElement,
  payload: () => HotbarDragPayload | null,
  onPointerDrop: (slot: number, payload: HotbarDragPayload) => void,
): void {
  source.draggable = true;
  source.addEventListener('dragstart', (event) => {
    const value = payload();
    if (!value || !event.dataTransfer) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData(HOTBAR_DRAG_TYPE, encodeDragPayload(value));
    event.dataTransfer.effectAllowed = value.kind === 'slot' ? 'move' : 'copy';
    source.classList.add('hotbar-drag--source');
  });
  source.addEventListener('dragend', () => source.classList.remove('hotbar-drag--source'));
  source.addEventListener('pointerdown', (down) => {
    if (down.pointerType === 'mouse' || !down.isPrimary) return;
    const value = payload();
    if (!value) return;
    let dragging = false;
    const move = (event: PointerEvent) => {
      if (
        !dragging &&
        Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > POINTER_DRAG_PX
      ) {
        dragging = true;
        source.classList.add('hotbar-drag--source');
      }
    };
    const up = (event: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      source.classList.remove('hotbar-drag--source');
      if (!dragging || event.type === 'pointercancel') return;
      const slot = slotAt(event.clientX, event.clientY);
      const index = slot ? Number(slot.dataset.hotbarSlot) - 1 : Number.NaN;
      if (Number.isInteger(index) && index >= 0) onPointerDrop(index, value);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  });
}

/** Makes a bar slot accept HTML5 drops (`slot0` 0-based). */
export function acceptHotbarDrops(
  target: HTMLElement,
  slot0: number,
  slotCount: () => number,
  onDrop: (slot: number, payload: HotbarDragPayload) => void,
): void {
  const accepts = (event: DragEvent) =>
    event.dataTransfer?.types.includes(HOTBAR_DRAG_TYPE) === true;
  target.addEventListener('dragover', (event) => {
    if (!accepts(event)) return;
    event.preventDefault();
    target.classList.add('action-slot--drop');
  });
  target.addEventListener('dragleave', () => target.classList.remove('action-slot--drop'));
  target.addEventListener('drop', (event) => {
    target.classList.remove('action-slot--drop');
    if (!accepts(event)) return;
    event.preventDefault();
    const value = decodeDragPayload(event.dataTransfer?.getData(HOTBAR_DRAG_TYPE), slotCount());
    if (value) onDrop(slot0, value);
  });
}
