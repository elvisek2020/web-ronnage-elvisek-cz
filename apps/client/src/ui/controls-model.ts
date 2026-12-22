/**
 * The controls list ("Ovládání", M4.4 §3.7), generated since M4.5 from the key binding registry
 * (`input/keymap.ts`): per section (`CONTROL_SECTION_IDS`) the fixed controls (mouse, Esc) first,
 * then every rebindable action with its current keys. Pure, tested in node.
 * M4.8: the keys text of the fixed row `attack_click` follows the setting `controls.clickAttack`
 * (`fixedControlKeysKey`); new fixed row `interact` (right click).
 */
import {
  CONTROL_SECTION_IDS,
  FIXED_CONTROLS,
  KEY_ACTIONS,
  keyLabel,
  type FixedControl,
  type KeyBindings,
  type KeyLabel,
} from '../input/keymap';
import { CLICK_ATTACK_MODES, type ClickAttackMode } from '../settings/settings-schema';

/** M4.8: keys text of the `attack_click` row per click-attack mode. */
const ATTACK_CLICK_KEYS: Readonly<Record<ClickAttackMode, string>> = {
  instant: 'ui.mouse.attack_click_keys_instant',
  second_click: 'ui.mouse.attack_click_keys_second_click',
};

/** i18n key of a fixed row's keys text; `attack_click` depends on the click-attack mode. */
export function fixedControlKeysKey(control: FixedControl, mode: ClickAttackMode): string {
  return control.id === 'attack_click' ? ATTACK_CLICK_KEYS[mode] : control.keysKey;
}

export interface ControlRow {
  /** What the player does (i18n key). */
  actionKey: string;
  /**
   * Key caps: labels of the bound keys (`keyLabel`), `{i18nKey: 'ui.keybind.unbound'}` when none,
   * or for fixed controls the translated keys text split at commas (`fixedKeysKey`).
   */
  keys: KeyLabel[];
  /** Fixed controls: i18n key of the keys text ("Levé tlačítko na zem"); null for actions. */
  fixedKeysKey: string | null;
}

export interface ControlSection {
  titleKey: string;
  rows: ControlRow[];
}

const UNBOUND_KEY = 'ui.keybind.unbound';
const UNBOUND: KeyLabel = { i18nKey: UNBOUND_KEY };
/** Note under the list: where the keys are changed. */
export const CONTROLS_NOTE_KEY = 'ui.keybind.change_hint';

export function controlsModel(
  bindings: KeyBindings,
  clickAttack: ClickAttackMode = 'instant',
): ControlSection[] {
  return CONTROL_SECTION_IDS.map((id) => ({
    titleKey: `ui.controls.section_${id}`,
    rows: [
      ...FIXED_CONTROLS.filter((control) => control.section === id).map((control) => ({
        actionKey: control.labelKey,
        keys: [],
        fixedKeysKey: fixedControlKeysKey(control, clickAttack),
      })),
      ...KEY_ACTIONS.filter((def) => def.section === id).map((def) => {
        const codes = bindings[def.id].filter((code): code is string => code !== null);
        return {
          actionKey: def.labelKey,
          keys: codes.length === 0 ? [UNBOUND] : codes.map(keyLabel),
          fixedKeysKey: null,
        };
      }),
    ],
  }));
}

/**
 * Every i18n key the controls panel can use with static keys (title, close, sections, fixed rows,
 * action names, the unbound text). Key names (`ui.keybind.key.*`) depend on the bindings.
 */
export function controlsI18nKeys(): string[] {
  const keys = ['ui.controls.title', 'ui.controls.close', UNBOUND_KEY, CONTROLS_NOTE_KEY];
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
