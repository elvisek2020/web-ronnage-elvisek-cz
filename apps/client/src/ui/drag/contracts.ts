/**
 * M4.16 (docs/milestones/M4.16.md §D): dragging in the HUD with pointer events for mouse, touch and pen,
 * instead of HTML5 drag and drop. Why: the bar's slots call `preventDefault` on `mousedown` (a click must
 * not keep the focus), and that keeps every browser from starting an HTML5 drag; a native drag also
 * swallows the key releases of the walk and gives „let go outside“ and „Esc“ the same answer.
 *
 * FINAL CONTRACT (designer): the shapes and rules. `createDragLayer` (drag-layer.ts) is the only
 * implementation; there is one per world visit, handed to the bar, the skill book and the character
 * window.
 */
import type { HotbarEntry } from '@ronnage/protocol';

/** What is being dragged. A thing from the bag is also a thing for the bar when it can be used. */
export interface DragPayload {
  /** What it puts on the bar, null = nothing (a sword from the bag). */
  entry: HotbarEntry | null;
  /** 0-based slot of the bar it comes from: dropping swaps, letting go outside the bar removes it. */
  fromSlot?: number;
  /** Place of the character window it comes from (`bag:3`, `equip:head`). */
  fromBag?: string;
  /** M6.5: place of the open chest it comes from (`chest:3`). The bar takes nothing from there: `entry` is null. */
  fromChest?: string;
}

export interface DragSource {
  /**
   * What makes a finger lift the thing (mouse and pen always `DRAG_START_PX` of travel): `move` (default) =
   * `FINGER_DRAG_START_PX` of travel, `aside` = the same but only to the side, up and down belongs to the list the
   * thing lies in (its CSS says `touch-action: pan-y`), `hold` = a rest of `HOLD_MS`; there a slip or a flick lifts
   * nothing. Read at every press.
   */
  readonly finger?: 'move' | 'aside' | 'hold';
  /** Read when the pointer has moved far enough; null = nothing to drag (the press stays a click). */
  payload(): DragPayload | null;
  /** The picture that follows the pointer (a copy, never the source itself). */
  picture(): HTMLElement;
  /** The drag began / is over in any way (the source looks lifted meanwhile). */
  started?(payload: DragPayload): void;
  ended?(): void;
  /** Let go over no target: the bar removes the thing when the pointer is well outside of it. */
  droppedOutside?(payload: DragPayload, at: { x: number; y: number }): void;
  /** What letting go here would do without a target: `remove` shows „Odebrat z lišty“ at the picture. */
  outside?(payload: DragPayload, at: { x: number; y: number }): 'remove' | 'nothing';
}

export interface DropTarget {
  /** Would a drop do something here? Asked while the pointer is over the element. */
  accepts(payload: DragPayload): boolean;
  /** Highlight on (true) and off. */
  over(on: boolean): void;
  drop(payload: DragPayload): void;
  /** The drag is over in any way, wherever it was let go (R2.1: told to every target, after `drop`). */
  ended?(): void;
}

export interface DragLayer {
  /**
   * Makes `element` a source: `pointerdown` of the primary button (mouse, touch, pen) arms it, more than
   * `DRAG_START_PX` of travel starts it (a finger: `DragSource.finger`). A press without a drag stays an ordinary click; the click after
   * a drag is swallowed. Returns the unbind function.
   */
  source(element: HTMLElement, source: DragSource): () => void;
  /** Makes `element` a target (the innermost registered element under the pointer counts). */
  target(element: HTMLElement, target: DropTarget): () => void;
  /** What is dragged now, null = nothing. */
  readonly current: DragPayload | null;
  /** Ends a running drag without a drop (window closed, death, new room). */
  cancel(): void;
  destroy(): void;
}

/** Travel (px) that makes a press a drag. */
export const DRAG_START_PX = 6;
/** The same for a finger, which rests less calmly than a mouse. */
export const FINGER_DRAG_START_PX = 12;
/** M6.7: a finger that rests this long (ms) holds, everywhere: it lifts a source with `finger: 'hold'` and asks what is under it. */
export const HOLD_MS = 400;
/** Travel (px) that ends the wait: the finger slipped, it does not rest. */
export const HOLD_TRAVEL_PX = 10;
/** How far (px) outside the bar the pointer must be let go to remove the thing. */
export const REMOVE_DISTANCE_PX = 24;
