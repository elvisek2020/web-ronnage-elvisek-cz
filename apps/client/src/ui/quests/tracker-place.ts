/**
 * M4.18 (docs/milestones/M4.18.md §5): where the tracked quests stand, so that at least one line of them is always
 * in sight. Pure; all boxes in local px of the HUD.
 *
 * 1. `list`: under the minimap (or beside a window that leaves it room), shorter above a window that reaches
 *    into the column;
 * 2. `line`: the header alone, as narrow as the minimap: beside a waystone panel or a window;
 * 3. `dock`: a window or the panel takes that place too: the same line above the input of the chat;
 * 4. `foot`: the window lies over the chat as well (1024 × 600 at interface size 1.4): beside the run pill.
 */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface TrackerRoom {
  /** The column under the minimap. */
  readonly column: Box;
  /** Lower edge of the waystone panel in it, null = none. */
  readonly stone: number | null;
  /** Width of the list and the least height it makes sense with (header and first row). */
  readonly list: { readonly width: number; readonly height: number };
  /** Width of the line beside a window. */
  readonly lineWidth: number;
  /** Where the line would stand at the chat, null = there is no chat. */
  readonly dock: Box | null;
  /** Open windows. */
  readonly windows: readonly Box[];
}

export type TrackerPlace =
  /** `height` = what is left above a window, null = the whole column. */
  | { readonly place: 'list'; readonly height: number | null }
  | { readonly place: 'line' | 'dock' | 'foot' };

/** Windows that can cover the column under the minimap. */
export const COLUMN_WINDOWS =
  '.rl-frame:not([hidden]), .character-window:not([hidden]), .hud__skills:not([hidden])';
/** What stands in that column under the quests carries this attribute. */
export const UNDER_QUESTS = 'data-under-quests';

/** Height of the header. */
export const LINE_PX = 28;
/** Gap under the waystone panel (`.hud__right`) and free space above a window. */
const GAP_PX = 8;
/** A frame may touch the line at the chat by this much. */
const EDGE_PX = 3;

export function trackerPlace(room: TrackerRoom): TrackerPlace {
  const { column, stone, list, windows } = room;
  const top = stone === null ? column.top : stone + GAP_PX;
  /** Free height under `top` in a strip of this width at the right edge. */
  const free = (width: number): number => {
    const left = column.right - width;
    let bottom = column.bottom;
    for (const box of windows) {
      if (box.right <= left || box.left >= column.right || box.bottom <= top) continue;
      bottom = Math.min(bottom, box.top - GAP_PX);
    }
    return bottom - top;
  };
  const height = free(list.width);
  if (stone === null && height >= list.height) {
    return { place: 'list', height: height < column.bottom - top ? Math.floor(height) : null };
  }
  if (free(room.lineWidth) >= LINE_PX) return { place: 'line' };
  const { dock } = room;
  const covered = (box: Box) =>
    dock !== null &&
    box.left < dock.right - EDGE_PX &&
    box.right > dock.left + EDGE_PX &&
    box.top < dock.bottom - EDGE_PX &&
    box.bottom > dock.top + EDGE_PX;
  return { place: dock && !windows.some(covered) ? 'dock' : 'foot' };
}

/**
 * How many rows of the list keep their goals; the ones after them are one line each. The first row always
 * keeps them; when even that is too high (the rest folded), the list scrolls.
 */
export function wholeRows(
  room: number,
  whole: readonly number[],
  folded: readonly number[],
): number {
  let count = whole.length;
  let height = whole.reduce((sum, one) => sum + one, 0);
  while (count > 1 && height > room) {
    count--;
    height += (folded[count] ?? 0) - (whole[count] ?? 0);
  }
  return count;
}

/**
 * Where the list stands after a new layout: where the player scrolled it, but at the top once another quest
 * is the first one, because that is the one the compass and the maps point at.
 */
export const keptScroll = (
  before: string | null,
  first: string | null,
  scrollTop: number,
): number => (first === before ? scrollTop : 0);

/** Beside a window the tracker is as wide as the minimap. */
export const NARROW_PX = 184;
/** Width of the list by the width of the HUD; `beside` = the character window or the skill book is open. */
export const listWidth = (hudWidth: number, beside: boolean): number =>
  beside ? NARROW_PX : Math.min(280, Math.max(216, hudWidth * 0.15));
