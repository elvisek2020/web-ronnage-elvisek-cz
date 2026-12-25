/**
 * M4.11 polish (docs/milestones/M4.11.md §11): the screen rectangles of the solid HUD pieces, so
 * the world nameplates and loot labels (CSS2D layer under the HUD, render/nameplate-declutter.ts)
 * can fade where a panel covers them. The HUD is partly translucent (compass, chat, target frame
 * edges), and a label drawn under it made both unreadable ("Mech 13 m rouk").
 *
 * `collectHudOccluders` reads `getBoundingClientRect` of the listed pieces (client px = label
 * layer px: both layers are fixed at the viewport origin; the UI-scale zoom is already applied by
 * the browser) and drops hidden ones (zero size). The app calls it a few times a second, never
 * per frame. `rectsOverlap` is the pure test the declutter applies per label.
 */

/** A rectangle in label-layer (client) pixels. */
export interface OccluderRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** Every label over it goes, also the own name plate, which otherwise only moves out of the way. */
  clears?: boolean;
}

/** M6.3: the banner of a place is one sentence of a few seconds; no plate touches it (room in px). */
const CLEARED_SELECTOR = '.nav-banner--visible';
const CLEARED_ROOM_PX = 24;

/**
 * The HUD pieces that hide labels under them. Panels (`.hud__panel`: menu, status box, target
 * frame, character window, skill book, notices), the compass and the distances hanging under it
 * (M4.13), the minimap ring and plinth, the chat,
 * the guide card, the vitals row, the action bar and its window buttons, the cast bar, the XP bar,
 * the run pill, „Monitor výkonu“ (M4.16), the version label, the event and maintenance banners and the waystone panel
 * (M6.2), the dialogue and trade windows (M6), the window „Úkoly“, the tracked quests and the lane of
 * finished ones (M6.1), the area banner (M6.3) and whatever says so itself with `data-hud-solid` (M4.20).
 */
export const HUD_OCCLUDER_SELECTOR = [
  '.hud__panel:not(.hud__info--off)',
  '.nav-compass',
  '.nav-compass__distance',
  '.nav-minimap__frame',
  '.nav-minimap__plinth',
  '.chat',
  '.tutorial-panel',
  '.vitals',
  '.action-bar',
  '.hud-menu',
  '.cast-bar',
  '.xpbar',
  '.hud__meta',
  '.perf',
  '.hud__version',
  '.event-banner',
  '.maintenance-banner',
  '.travel-panel',
  '.npc-dialogue',
  '.shop-window',
  // M6.1
  '.quest-window',
  '.quest-tracker',
  '.quest-complete',
  '.discovery-toast--in',
  '.nav-banner--visible',
  // M4.20: a new window or panel sets the attribute, this list stays closed.
  '[data-hud-solid]',
].join(', ');

/** Do two rectangles overlap (shared edges do not count)? */
export function rectsOverlap(a: OccluderRect, b: OccluderRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/** Visible occluder rectangles under `root` (zero-size, i.e. hidden, pieces are left out). */
export function collectHudOccluders(root: ParentNode): OccluderRect[] {
  const out: OccluderRect[] = [];
  for (const node of root.querySelectorAll(HUD_OCCLUDER_SELECTOR)) {
    const rect = node.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) continue;
    if (node.matches(CLEARED_SELECTOR)) {
      out.push({
        left: rect.left - CLEARED_ROOM_PX,
        top: rect.top - CLEARED_ROOM_PX,
        right: rect.right + CLEARED_ROOM_PX,
        bottom: rect.bottom + CLEARED_ROOM_PX,
        clears: true,
      });
    } else out.push({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });
  }
  return out;
}
