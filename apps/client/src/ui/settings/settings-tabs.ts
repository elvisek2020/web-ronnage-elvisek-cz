/**
 * M4.11 (docs/milestones/M4.11.md §6.1, ADR 0043): the tabs of the settings panel. Pure (no DOM),
 * tested in node: the tab order and labels, the WAI-ARIA tabs key navigation (`tabKeyTarget`) and
 * the page-session memory of the last tab shown (module state, nothing persisted: a reload opens
 * Grafika again). The title screen and the game menu share the memory because they share this
 * module. The DOM glue lives in `settings-panel.ts`.
 */

export const SETTINGS_TABS = ['graphics', 'audio', 'interface', 'controls', 'camera'] as const;
export type SettingsTabId = (typeof SETTINGS_TABS)[number];

/** Tab labels reuse the section titles (the tab list itself is `ui.settings_tabs.label`). */
export const SETTINGS_TAB_LABEL_KEYS: Readonly<Record<SettingsTabId, string>> = {
  graphics: 'ui.settings.section_graphics',
  audio: 'ui.settings.section_audio',
  interface: 'ui.interface.section_interface',
  controls: 'ui.interface.section_controls',
  camera: 'ui.settings.section_camera',
};

/** i18n key of the tab list's accessible name. */
export const SETTINGS_TABS_LABEL_KEY = 'ui.settings_tabs.label';

const DEFAULT_TAB: SettingsTabId = 'graphics';

export function isSettingsTab(value: unknown): value is SettingsTabId {
  return typeof value === 'string' && (SETTINGS_TABS as readonly string[]).includes(value);
}

/**
 * The tab a key moves to from `current`: ArrowUp/ArrowLeft = previous, ArrowDown/ArrowRight = next
 * (both wrap; both axes work in the vertical and the horizontal layout), Home = first, End = last;
 * any other key = null (not handled, the event stays untouched).
 */
export function tabKeyTarget(key: string, current: SettingsTabId): SettingsTabId | null {
  const index = SETTINGS_TABS.indexOf(current);
  const count = SETTINGS_TABS.length;
  switch (key) {
    case 'ArrowUp':
    case 'ArrowLeft':
      return SETTINGS_TABS[(index - 1 + count) % count] ?? null;
    case 'ArrowDown':
    case 'ArrowRight':
      return SETTINGS_TABS[(index + 1) % count] ?? null;
    case 'Home':
      return SETTINGS_TABS[0];
    case 'End':
      return SETTINGS_TABS[count - 1] ?? null;
    default:
      return null;
  }
}

let remembered: SettingsTabId = DEFAULT_TAB;

/** The last tab shown in this page session (`graphics` until a tab was chosen). */
export function rememberedSettingsTab(): SettingsTabId {
  return remembered;
}

export function rememberSettingsTab(tab: SettingsTabId): void {
  if (isSettingsTab(tab)) remembered = tab;
}

/** The tab a newly opened panel shows: an explicit `initialTab` wins over the memory. */
export function openingSettingsTab(initialTab?: SettingsTabId | null): SettingsTabId {
  return initialTab && isSettingsTab(initialTab) ? initialTab : remembered;
}

/** Tests only: forget the remembered tab. */
export function resetRememberedSettingsTab(): void {
  remembered = DEFAULT_TAB;
}
