/**
 * Texts of the controls list (M4.4 §3.7, generated since M4.5 from the key binding registry
 * `input/keymap.ts`). M4.8: the keys text of the fixed row `attack_click` follows the setting
 * `controls.clickAttack` (`fixedControlKeysKey`); fixed row `interact` (right click).
 * M4.11 (docs/milestones/M4.11.md §6.4, ADR 0043): the separate "Ovládání" panel is gone; its
 * table is the key table of the settings tab Ovládání (`keybindModel` in
 * `settings/settings-model.ts`), which uses these helpers. Pure, tested in node.
 */
import {
  CONTROL_SECTION_IDS,
  FIXED_CONTROLS,
  KEY_ACTIONS,
  type FixedControl,
} from '../input/keymap';
import { CLICK_ATTACK_MODES, type ClickAttackMode } from '../settings/settings-schema';

/** M4.8: keys text of the `attack_click` row per click-attack mode. */
const ATTACK_CLICK_KEYS: Readonly<Record<ClickAttackMode, string>> = {
  instant: 'ui.mouse.attack_click_keys_instant',
  second_click: 'ui.mouse.attack_click_keys_second_click',
};

/** M4.15: fixed controls that are one key of the keyboard (Enter, Esc), not a mouse action. */
export function isFixedKey(id: string): boolean {
  return id === 'chat' || id === 'menu' || id === 'clear_target';
}

/** i18n key of a fixed row's keys text; `attack_click` depends on the click-attack mode. */
export function fixedControlKeysKey(control: FixedControl, mode: ClickAttackMode): string {
  return control.id === 'attack_click' ? ATTACK_CLICK_KEYS[mode] : control.keysKey;
}

/**
 * M6.7 „Prsty“ (docs/modules/client-touch.md): the gestures in the order one learns them. Read-only; the name is
 * `ui.touch.keys_<id>`, what it does `ui.touch.keys_<id>_text`.
 */
// prettier-ignore
export const FINGER_GESTURES = ['stick', 'tap', 'hold', 'thumb', 'page', 'two', 'look', 'pinch'] as const;

/** R2.1: the second page of the bar is told only to whom it is of use (`secondPageNeeded`). */
export const fingerGestures = (secondPage: boolean) =>
  FINGER_GESTURES.filter((id) => id !== 'page' || secondPage);

/** Text of a slot without a key. */
export const UNBOUND_KEY = 'ui.keybind.unbound';

/**
 * Every static i18n key of the key table in the Ovládání tab: section titles, fixed rows (label
 * and keys text in every click-attack mode), action names and the unbound text. Key names
 * (`ui.keybind.key.*`) depend on the bindings.
 */
export function controlsI18nKeys(): string[] {
  const keys = [UNBOUND_KEY];
  for (const id of CONTROL_SECTION_IDS) keys.push(`ui.controls.section_${id}`);
  for (const control of FIXED_CONTROLS) {
    keys.push(control.labelKey, control.keysKey);
    for (const mode of CLICK_ATTACK_MODES) {
      const key = fixedControlKeysKey(control, mode);
      if (!keys.includes(key)) keys.push(key);
    }
  }
  for (const def of KEY_ACTIONS) keys.push(def.labelKey);
  return keys;
}
