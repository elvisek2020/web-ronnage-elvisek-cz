/**
 * The controls list ("Ovládání", M4.4 §3.7): sections of actions with their keys, as i18n keys.
 * The one place to update when controls change (the camera rotates a full 360° since M4.2).
 */

export const CONTROL_SECTIONS = [
  { id: 'movement', actions: ['move', 'stop'] },
  { id: 'combat', actions: ['select', 'tab_target', 'attack', 'clear_target'] },
  { id: 'camera', actions: ['zoom', 'rotate', 'tilt'] },
  { id: 'interface', actions: ['character', 'menu'] },
] as const;

export interface ControlRow {
  /** What the player does (`ui.controls.<id>`). */
  actionKey: string;
  /** Keys or mouse buttons (`ui.controls.<id>_keys`). */
  keysKey: string;
}

export interface ControlSection {
  titleKey: string;
  rows: ControlRow[];
}

export function controlsModel(): ControlSection[] {
  return CONTROL_SECTIONS.map((section) => ({
    titleKey: `ui.controls.section_${section.id}`,
    rows: section.actions.map((action) => ({
      actionKey: `ui.controls.${action}`,
      keysKey: `ui.controls.${action}_keys`,
    })),
  }));
}

/** Every i18n key the controls panel uses (title and close included). */
export function controlsI18nKeys(): string[] {
  const keys = ['ui.controls.title', 'ui.controls.close'];
  for (const section of controlsModel()) {
    keys.push(section.titleKey);
    for (const row of section.rows) keys.push(row.actionKey, row.keysKey);
  }
  return keys;
}

/**
 * A translated keys text split into separate key caps: "Pravé tlačítko na moba, F" →
 * ["Pravé tlačítko na moba", "F"]; "Q / E" stays one cap.
 */
export function keyCaps(text: string): string[] {
  return text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}
