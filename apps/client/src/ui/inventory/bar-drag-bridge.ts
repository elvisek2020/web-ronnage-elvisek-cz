/**
 * M4.10 (docs/milestones/M4.10.md §8.3, ADR 0036): dragging a usable item from the inventory panel
 * onto the action bar. The panel is a modal overlay: everything below it is `inert` and covered by
 * the scrim, so the bar could never receive the drop. For the duration of such a drag the bridge
 * puts `hotbar-item-drag` on the document root (CSS lets pointer events through the overlay to the
 * bar, `styles/hotbar-items.css`) and lifts `inert` from the bar's ancestors; `dragend` restores
 * both exactly as they were. Nothing else changes (focus trap, Esc order, scrim click).
 */

/** The class on `<html>` while an item is dragged towards the bar. */
export const HOTBAR_ITEM_DRAG_CLASS = 'hotbar-item-drag';

/** Opens the path for one drag; the returned function restores everything (idempotent). */
export function openBarForDrag(bar: HTMLElement | null): () => void {
  if (typeof document === 'undefined') return () => {};
  const root = document.documentElement;
  root.classList.add(HOTBAR_ITEM_DRAG_CLASS);
  const lifted: HTMLElement[] = [];
  for (let node = bar; node; node = node.parentElement) {
    if (node.inert) {
      node.inert = false;
      lifted.push(node);
    }
  }
  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    root.classList.remove(HOTBAR_ITEM_DRAG_CLASS);
    // Only while an overlay is still open (the overlay host keeps `inert` in sync otherwise).
    const overlayOpen = document.querySelector('.overlay') !== null;
    if (overlayOpen) for (const node of lifted) node.inert = true;
  };
}

/** The action bar element of the world HUD (null outside the world). */
export function actionBarElement(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  return document.querySelector<HTMLElement>('[data-testid="action-bar"]');
}
