/**
 * M4.5 key binding registry (docs/milestones/M4.5.md §7.6). The one list of rebindable keyboard
 * actions with their sections, kinds, labels and default keys; the settings (`controls.bindings`,
 * settings v2), the world input, the controls panel and the rebinding UI are all generated from
 * it. Mouse actions and Esc are fixed (`FIXED_CONTROLS`), shown read-only.
 *
 * Bindings are `KeyboardEvent.code` values (layout-independent: `KeyM`, `ShiftLeft`, `Tab`,
 * `NumpadAdd`), at most `BINDING_SLOTS` per action. Presses with Ctrl/Alt/Meta never trigger
 * actions (browser shortcuts stay intact); Shift is an ordinary key (`run_hold`).
 *
 * FINAL CONTRACT (designer): ids, sections, kinds and defaults. Helpers that are still stubs are
 * marked; owner of the stubs: writer W4 (client controls).
 *
 * M4.6 (docs/milestones/M4.6.md §7.1, ADR 0022): four `hold` actions `move_forward`/`move_back`/
 * `move_left`/`move_right` (defaults W/S/A/D, labels in `ui.steer.action.*`), `stop` moves from S
 * to X, the arrow keys ←/→ become the secondary keys of the camera rotation (↑/↓ stay tilt).
 * Settings v3 migrates stored v2 bindings (settings-store.ts).
 *
 * M4.7 (docs/milestones/M4.7.md §15): Enter / NumpadEnter open the chat input (fixed control
 * `chat`), so they are reserved and can never be bound to a game action.
 */

/** Sections of the controls list (`ui.controls.section_<id>`), in display order. */
export const CONTROL_SECTION_IDS = ['movement', 'combat', 'camera', 'interface'] as const;
export type ControlSectionId = (typeof CONTROL_SECTION_IDS)[number];

/** Rebindable keyboard actions. Order = display order inside each section. */
export const KEY_ACTION_IDS = [
  'move_forward',
  'move_back',
  'move_left',
  'move_right',
  'stop',
  'run_hold',
  'run_toggle',
  'attack',
  'tab_target',
  'camera_left',
  'camera_right',
  'camera_tilt_up',
  'camera_tilt_down',
  'character',
  'map',
  'minimap_zoom_in',
  'minimap_zoom_out',
] as const;
export type KeyActionId = (typeof KEY_ACTION_IDS)[number];

/**
 * `press` fires once on keydown (auto-repeat ignored); `hold` is a state that lasts while any of
 * its keys is held (camera rotation/tilt, run while held). `hold` state is cleared on window blur.
 */
export type KeyActionKind = 'press' | 'hold';

/** Keys per action: a primary and a secondary slot. */
export const BINDING_SLOTS = 2;

/** One action's keys: `[primary, secondary]`, null = empty slot. */
export type KeySlots = [string | null, string | null];

export type KeyBindings = Readonly<Record<KeyActionId, KeySlots>>;

export interface KeyActionDef {
  id: KeyActionId;
  section: ControlSectionId;
  kind: KeyActionKind;
  /** i18n key of the action name (`ui.keybind.action.<id>`). */
  labelKey: string;
  defaults: KeySlots;
}

const action = (
  id: KeyActionId,
  section: ControlSectionId,
  kind: KeyActionKind,
  defaults: KeySlots,
  labelKey = `ui.keybind.action.${id}`,
): KeyActionDef => ({ id, section, kind, labelKey, defaults });

/**
 * The registry. Defaults keep the pre-M4.6 keys (F, Tab, C, Q/E, ↑/↓) except `stop` (S → X, M4.6).
 * The M4.6 movement actions keep their labels in their own i18n block (`ui.steer.action.*`).
 */
export const KEY_ACTIONS: readonly KeyActionDef[] = [
  action('move_forward', 'movement', 'hold', ['KeyW', null], 'ui.steer.action.move_forward'),
  action('move_back', 'movement', 'hold', ['KeyS', null], 'ui.steer.action.move_back'),
  action('move_left', 'movement', 'hold', ['KeyA', null], 'ui.steer.action.move_left'),
  action('move_right', 'movement', 'hold', ['KeyD', null], 'ui.steer.action.move_right'),
  action('stop', 'movement', 'press', ['KeyX', null]),
  action('run_hold', 'movement', 'hold', ['ShiftLeft', 'ShiftRight']),
  action('run_toggle', 'movement', 'press', ['KeyR', null]),
  action('attack', 'combat', 'press', ['KeyF', null]),
  action('tab_target', 'combat', 'press', ['Tab', null]),
  action('camera_left', 'camera', 'hold', ['KeyQ', 'ArrowLeft']),
  action('camera_right', 'camera', 'hold', ['KeyE', 'ArrowRight']),
  action('camera_tilt_up', 'camera', 'hold', ['ArrowUp', null]),
  action('camera_tilt_down', 'camera', 'hold', ['ArrowDown', null]),
  action('character', 'interface', 'press', ['KeyC', null]),
  action('map', 'interface', 'press', ['KeyM', null]),
  action('minimap_zoom_in', 'interface', 'press', ['Equal', 'NumpadAdd']),
  action('minimap_zoom_out', 'interface', 'press', ['Minus', 'NumpadSubtract']),
];

/** A control that cannot be rebound (mouse, Esc): label and keys text are i18n keys. */
export interface FixedControl {
  id: string;
  section: ControlSectionId;
  labelKey: string;
  keysKey: string;
}

const fixed = (id: string, section: ControlSectionId, base: string): FixedControl => ({
  id,
  section,
  labelKey: base,
  keysKey: `${base}_keys`,
});

/** Read-only rows of the controls list, shown before the rebindable rows of their section. */
export const FIXED_CONTROLS: readonly FixedControl[] = [
  fixed('move', 'movement', 'ui.controls.move'),
  fixed('minimap_click', 'movement', 'ui.keybind.fixed_action.minimap_click'),
  fixed('select', 'combat', 'ui.controls.select'),
  fixed('attack_click', 'combat', 'ui.keybind.fixed_action.attack_click'),
  fixed('clear_target', 'combat', 'ui.controls.clear_target'),
  fixed('zoom', 'camera', 'ui.controls.zoom'),
  fixed('rotate_drag', 'camera', 'ui.keybind.fixed_action.rotate_drag'),
  fixed('tilt_drag', 'camera', 'ui.keybind.fixed_action.tilt_drag'),
  fixed('map_pin', 'interface', 'ui.keybind.fixed_action.map_pin'),
  fixed('chat', 'interface', 'ui.keybind.fixed_action.chat'),
  fixed('menu', 'interface', 'ui.controls.menu'),
];

/**
 * Codes that can never be bound: Esc (menu/back, `input/escape-key.ts`), OS/browser keys,
 * Backspace (clears a slot in the rebinding UI) and Enter / NumpadEnter (open the chat input,
 * M4.7 `chat/chat-controller.ts` `chatKeyAction`).
 */
export const RESERVED_CODES: ReadonlySet<string> = new Set([
  'Escape',
  'Backspace',
  'Enter',
  'NumpadEnter',
  'MetaLeft',
  'MetaRight',
  'OSLeft',
  'OSRight',
  'ContextMenu',
  'F5',
  'F11',
  'F12',
  'PrintScreen',
]);

/** Shape of a `KeyboardEvent.code` value accepted in the settings. */
export const KEY_CODE_PATTERN = /^[A-Za-z][A-Za-z0-9]{0,31}$/;

/** True for a code that may be stored in a binding slot. */
export function isBindableCode(code: string): boolean {
  return KEY_CODE_PATTERN.test(code) && !RESERVED_CODES.has(code);
}

/** The registry entry of an action. */
export function keyActionDef(id: KeyActionId): KeyActionDef {
  const def = KEY_ACTIONS.find((entry) => entry.id === id);
  if (!def) throw new Error(`unknown key action ${id}`);
  return def;
}

/** Fresh default bindings (a new object every call). */
export function defaultBindings(): Record<KeyActionId, KeySlots> {
  const result = {} as Record<KeyActionId, KeySlots>;
  for (const def of KEY_ACTIONS) result[def.id] = [def.defaults[0], def.defaults[1]];
  return result;
}

/** A code bound to more than one action slot. */
export interface BindingConflict {
  code: string;
  actions: KeyActionId[];
}

/**
 * Codes bound to two or more action slots (or twice to one action), sorted by code. `actions`
 * lists every action that uses the code once, in registry order.
 */
export function findConflicts(bindings: KeyBindings): BindingConflict[] {
  const uses = new Map<string, { slots: number; actions: KeyActionId[] }>();
  for (const def of KEY_ACTIONS) {
    for (const code of bindings[def.id]) {
      if (code === null) continue;
      const entry = uses.get(code) ?? { slots: 0, actions: [] };
      entry.slots += 1;
      if (!entry.actions.includes(def.id)) entry.actions.push(def.id);
      uses.set(code, entry);
    }
  }
  return [...uses]
    .filter(([, entry]) => entry.slots > 1)
    .map(([code, entry]) => ({ code, actions: entry.actions }))
    .sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}

/** code -> actions bound to it (lookup for the world input). Ignores reserved/invalid codes. */
export function actionsByCode(bindings: KeyBindings): ReadonlyMap<string, readonly KeyActionId[]> {
  const result = new Map<string, KeyActionId[]>();
  for (const def of KEY_ACTIONS) {
    for (const code of bindings[def.id]) {
      if (code === null || !isBindableCode(code)) continue;
      const list = result.get(code) ?? [];
      if (!list.includes(def.id)) list.push(def.id);
      result.set(code, list);
    }
  }
  return result;
}

/** How to display a code: a plain text or an i18n key with params (`ui.keybind.key.*`). */
export type KeyLabel = { text: string } | { i18nKey: string; params?: Record<string, string> };

/** Keys with a name in `ui.keybind.key.*` (not a single printed character). */
const NAMED_KEYS: Readonly<Record<string, string>> = {
  ShiftLeft: 'shift_left',
  ShiftRight: 'shift_right',
  ControlLeft: 'control_left',
  ControlRight: 'control_right',
  AltLeft: 'alt_left',
  AltRight: 'alt_right',
  Space: 'space',
  Enter: 'enter',
  Backspace: 'backspace',
  Tab: 'tab',
  Escape: 'escape',
  CapsLock: 'caps_lock',
  ArrowUp: 'arrow_up',
  ArrowDown: 'arrow_down',
  ArrowLeft: 'arrow_left',
  ArrowRight: 'arrow_right',
};

/** Printed characters of punctuation keys (US layout positions, as on most keycaps). */
const PUNCTUATION: Readonly<Record<string, string>> = {
  Equal: '=',
  Minus: '-',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Backslash: '\\',
  IntlBackslash: '\\',
  Comma: ',',
  Period: '.',
  Slash: '/',
};

/** Numeric keypad keys other than the digits (`Num {key}`). */
const NUMPAD: Readonly<Record<string, string>> = {
  NumpadAdd: '+',
  NumpadSubtract: '-',
  NumpadMultiply: '*',
  NumpadDivide: '/',
  NumpadDecimal: ',',
  NumpadComma: ',',
  NumpadEqual: '=',
  NumpadEnter: 'Enter',
};

/** Navigation keys shown by the abbreviation printed on the keycap. */
const KEYCAP_TEXT: Readonly<Record<string, string>> = {
  Home: 'Home',
  End: 'End',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  Insert: 'Ins',
  Delete: 'Del',
};

/**
 * Display form of a code: `KeyM` → "M", `Digit1` → "1", `ShiftLeft` → `ui.keybind.key.shift_left`,
 * `NumpadAdd` → `ui.keybind.key.numpad {key: "+"}`, `Equal` → "=", `F2` → "F2", unknown →
 * `ui.keybind.key.unknown {code}`.
 */
export function keyLabel(code: string): KeyLabel {
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter?.[1]) return { text: letter[1] };
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit?.[1]) return { text: digit[1] };
  const numpadDigit = /^Numpad([0-9])$/.exec(code);
  if (numpadDigit?.[1])
    return { i18nKey: 'ui.keybind.key.numpad', params: { key: numpadDigit[1] } };
  if (Object.hasOwn(NUMPAD, code)) {
    return { i18nKey: 'ui.keybind.key.numpad', params: { key: NUMPAD[code] ?? code } };
  }
  if (Object.hasOwn(NAMED_KEYS, code)) return { i18nKey: `ui.keybind.key.${NAMED_KEYS[code]}` };
  if (Object.hasOwn(PUNCTUATION, code)) return { text: PUNCTUATION[code] ?? code };
  if (Object.hasOwn(KEYCAP_TEXT, code)) return { text: KEYCAP_TEXT[code] ?? code };
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return { text: code };
  return { i18nKey: 'ui.keybind.key.unknown', params: { code } };
}

/** Translator shape used by `keyText` (structurally the app's `Translate`). */
export type KeyLabelTranslate = (key: string, params?: Record<string, string>) => string;

/** `keyLabel` as display text. */
export function keyText(code: string, t: KeyLabelTranslate): string {
  const label = keyLabel(code);
  return 'text' in label ? label.text : t(label.i18nKey, label.params);
}

/**
 * Text of an action's first bound key (`ui.keybind.unbound` when both slots are empty), e.g. for
 * the world HUD hint.
 */
export function primaryKeyText(
  bindings: KeyBindings,
  action: KeyActionId,
  t: KeyLabelTranslate,
): string {
  const code = bindings[action].find((slot): slot is string => slot !== null);
  return code === undefined ? t('ui.keybind.unbound') : keyText(code, t);
}
