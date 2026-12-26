/**
 * M4.14 character window (docs/milestones/M4.14.md §6, ADR 0047): one non-modal window with the
 * stats, the live 3D figure between the equipment slots and the bag. It replaces the M4 stats panel
 * (`C`) and the M5 inventory overlay (`I`). Owner W3 (`ui/character-window/**`).
 *
 * CONTRACT (designer). Add members only; the state rules below are final.
 */

/** Part of the window a key asks for: `C` / the window button = `character`, `I` = `bag`. */
export type CharacterWindowSection = 'character' | 'bag';

export interface CharacterWindowState {
  open: boolean;
  /** The section asked for last (highlight and focus); kept while closed, not read then. */
  section: CharacterWindowSection;
}

/** `test id`s of the window (unit tests, browser checks). */
export const CHARACTER_WINDOW_TEST_IDS = {
  window: 'character-window',
  close: 'character-window-close',
  stats: 'character-window-stats',
  figure: 'character-window-figure',
  bag: 'character-window-bag',
  /** M6.5: the eye at the head place. */
  hideHead: 'character-window-hide-head',
  gearSet: 'character-window-gear-set',
  /** Kept from M4.10. */
  toBar: 'inventory-to-bar',
} as const;

/**
 * State after the `C` or `I` key: closed → open at `section`; open at the same section → closed;
 * open at the other section → stays open and moves there. Pure.
 */
export function toggleSection(
  state: CharacterWindowState,
  section: CharacterWindowSection,
): CharacterWindowState {
  if (state.open && state.section === section) return { open: false, section };
  return { open: true, section };
}

/** State after a click on the window button next to the action bar: open ↔ closed. Pure. */
export function toggleWindow(state: CharacterWindowState): CharacterWindowState {
  return state.open
    ? { open: false, section: state.section }
    : { open: true, section: 'character' };
}
