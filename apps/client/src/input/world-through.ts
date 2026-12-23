/**
 * M4.13 (docs/modules/client-mouse.md): HUD areas that let the mouse through to the world. The chat
 * covers a good part of the screen and most of its message list is empty; the world is visible
 * there, so a click has to walk, attack or turn the camera like on the canvas.
 *
 * Only a press on the marked element itself counts: its children (lines, names) keep the mouse. An
 * element whose content overflows has no empty area (and a scrollbar), so it keeps the mouse too and
 * the wheel scrolls it. Duck typed, so node tests can fake it.
 */
export const WORLD_THROUGH_ATTRIBUTE = 'data-world-through';

export function isWorldThrough(target: EventTarget | null): boolean {
  const node = target as Partial<
    Pick<Element, 'hasAttribute' | 'scrollHeight' | 'clientHeight'>
  > | null;
  if (typeof node?.hasAttribute !== 'function' || !node.hasAttribute(WORLD_THROUGH_ATTRIBUTE)) {
    return false;
  }
  return (node.scrollHeight ?? 0) <= (node.clientHeight ?? 0);
}
