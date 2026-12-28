/**
 * D1 and D2 (docs/milestones/D2.md §4.7): the frames of whoever goes along stand under each other in the left column of the HUD: the friends of a bond, and on a low
 * page the companion after them (elsewhere he stands under the tracked quests, `ui/companion/companion-place.ts`). Two features fill it and neither knows the other, so whoever comes first makes the one column. Where it stands, how high a frame is and what the page
 * gives up for it says its CSS alone.
 */
import { el } from '../dom';
import './friend-column.css';

/** The bond is one group with its own order, its menu and its line. */
export const PARTY_ORDER = 0;
export const COMPANION_ORDER = 10;

interface Column {
  readonly element: HTMLElement;
  readonly frames: { readonly frame: HTMLElement; readonly order: number }[];
}
const columns = new WeakMap<HTMLElement, Column>();

/** Puts `frame` into the column of this HUD (`WorldHud.element`), by `order` from above. Answers how to take it out again; the empty column goes with the last one. */
export function placeFriendFrame(hud: HTMLElement, frame: HTMLElement, order: number): () => void {
  let column = columns.get(hud);
  if (!column) {
    column = { element: el('div', { className: 'hud__friends' }), frames: [] };
    columns.set(hud, column);
    // On top of the left column, so that the card of the first steps, the chat and the stick make room; a page without it is one of a test.
    const left = hud.querySelector('.hud__left');
    if (left) left.prepend(column.element);
    else hud.append(column.element);
  }
  const { element, frames } = column;
  const own = { frame, order };
  frames.push(own);
  frames.sort((a, b) => a.order - b.order);
  // Only the new one moves: a finger may rest on another.
  element.insertBefore(frame, frames[frames.indexOf(own) + 1]?.frame ?? null);
  return () => {
    const at = frames.indexOf(own);
    if (at < 0) return;
    frames.splice(at, 1);
    frame.remove();
    if (frames.length > 0) return;
    element.remove();
    columns.delete(hud);
  };
}
