/**
 * D2 (docs/modules/client-companions.md „Rámeček“): the frame of the companion stands in the right column of the HUD, under the tracked quests (the owner, 28 Dec 2026).
 * The quests go away from a window that needs their place (`ui/quests/tracker-place.ts`); he waits unseen until the place is free. On a page so low that the quests
 * alone fill the column (Safari with its tabs on a small iPad) he stands with the friends of a bond on the left (`ui/friends/friend-column.ts`).
 */
import { COMPANION_ORDER, placeFriendFrame } from '../friends/friend-column';
import { COLUMN_WINDOWS, UNDER_QUESTS } from '../quests/tracker-place';

/** The header, one quest with two goals, the gap and his frame: less is no column for both (px of the HUD). */
const LEAST_COLUMN = 190;

export interface CompanionPlace {
  /** Looks for his place again. True = something lies over it now. */
  look(): boolean;
  remove(): void;
}

export function placeCompanion(hud: HTMLElement, frame: HTMLElement): CompanionPlace {
  const column = hud.querySelector<HTMLElement>('.hud__right');
  let takeOut = (): void => undefined;
  let side: 'left' | 'right' | null = null;
  const stand = (next: 'left' | 'right') => {
    if (next === side) return;
    takeOut();
    side = next;
    if (next === 'left' || !column) {
      frame.removeAttribute(UNDER_QUESTS);
      takeOut = placeFriendFrame(hud, frame, COMPANION_ORDER);
      return;
    }
    frame.setAttribute(UNDER_QUESTS, '');
    column.append(frame);
    takeOut = () => frame.remove();
  };
  const look = () => {
    const height = column?.offsetHeight ?? 0;
    // The panel of a waystone takes the whole height for a while: that is no other page. On the page of a test nothing has a size.
    if (height > 0 && !hud.querySelector('.travel-panel:not([hidden])'))
      stand(height < LEAST_COLUMN ? 'left' : 'right');
    if (side !== 'right' || !column) return false;
    const own = frame.getBoundingClientRect();
    if (own.width === 0) return false;
    if (own.bottom > column.getBoundingClientRect().bottom + 2) return true;
    return [...hud.querySelectorAll(COLUMN_WINDOWS)].some((window) => {
      const box = window.getBoundingClientRect();
      return (
        box.left < own.right - 2 &&
        box.right > own.left + 2 &&
        box.top < own.bottom - 2 &&
        box.bottom > own.top + 2
      );
    });
  };
  stand(column ? 'right' : 'left');
  return { look, remove: () => takeOut() };
}
