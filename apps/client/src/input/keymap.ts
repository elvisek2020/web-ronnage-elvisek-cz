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
 *
 * M4.8 (docs/milestones/M4.8.md §7.2, ADR 0025): `press` action `sit` (default V, label
 * `ui.rest.action_sit`) toggles sitting; settings v4 migrates stored v3 bindings (V only when no
 * other action uses it). The fixed mouse rows change with the new click scheme (writer W3).
 *
 * Chat collapse (M4.8.1): `press` action `chat_toggle` (default H, label
 * `ui.keybind.action.chat_toggle`) hides or shows the chat panel. The world input ignores it; the
 * chat UI listens for it itself (`ui/chat/chat-collapse.ts` `chatToggleKeyAction`).
 *
 * M5 (docs/milestones/M5.md §10.5): `pickup` (G, pick up the nearest drop; not Z, which QWERTZ swaps with Y) and `inventory` (I,
 * open/close the inventory panel); fixed rows `loot_labels` (hold Alt) and `loot_click`. Their
 * presses are handled by `input/inventory-keys.ts` (own listener, so `pointer.ts` stays untouched
 * for the parallel M4.8 work). The salvage fills the new defaults when the keys are free
 * (`ADDITIVE_ACTIONS` in settings-store.ts; shipped with the settings v5 bump shared with M7).
 *
 * M4.9 (docs/milestones/M4.9.md §5.5): the bar has 10 slots: `hotbar_6`…`hotbar_10` on 6–9 and 0
 * (settings v6 migration, `V6_KEY_ACTIONS`).
 *
 * M7 (docs/milestones/M7.md §9.3): `press` actions `hotbar_1`…`hotbar_5` (section `combat`,
 * defaults 1–5, activate the action bar slots), `target_attacker` (`combat`, T: the nearest mob
 * attacking the own character) and `skill_book` (`interface`, K). Labels in `ui.skills.*`.
 * Settings v5 (M5 + M7) migrates stored v4 bindings (each default only when no other action uses
 * the key).
 * `attack` (F) and `sit` (V) keep their own actions next to the slots.
 *
 * M6.1 (docs/milestones/M6.1.md §9.4): `press` action `quest_journal` (`interface`, J) opens and
 * closes the window „Úkoly“ (`input/inventory-keys.ts`). Settings stay v6: a stored set without it
 * gets J only when no other action uses it (`ADDITIVE_ACTIONS`).
 *
 * M4.10 (docs/milestones/M4.10.md §8.4, ADR 0037): `press` action `admin_menu` (`interface`, F10,
 * label `ui.keybind.action.admin_menu`) toggles the admin menu „Správa hry“ for staff only. Own
 * window listener (`input/admin-keys.ts`), so it also closes the panel while it is the open
 * overlay. Settings v6 migrates it onto F10 only when no other action uses F10.
 *
 * M4.16 (docs/milestones/M4.16.md §K, ADR 0055): new defaults. Running is the normal state
 * (`controls.alwaysRun`), `run_toggle` (R) switches to walking, so `run_hold` has no default key (Shift
 * becomes the modifier of a second bar row later). `pickup` (talk / pick up / use / continue a talk)
 * is F and Space, `attack` has no key of its own (slot 1 of the bar or a click), `inventory` has B as
 * its second key. G, O, P, U and N stay free. The set before it is `CLASSIC_KEYS` („Původní klávesy“);
 * settings v7 moves untouched old defaults (`migrateBindingsToV7`).
 *
 * 20261223.2200 (the owner's own set, ADR 0055 addendum): `attack` has E, the camera turns with the arrows
 * only, `inventory` has I only and the minimap zooms with the numeric keypad. The defaults of the release
 * before are `M416_DEFAULTS`; stored keys stay as they are (no migration), the button „Výchozí klávesy“
 * gives the new set.
 *
 * D1 (docs/milestones/D1.md §4.7): `press` action `party` (`interface`, P): the window „Družina“. Additive like `quest_journal`; hidden from the list while the
 * content keeps the bond asleep.
 *
 * R2.1 (docs/milestones/R2.md §6.3): `hold` action `hotbar_page` (`combat`, Shift): the other page of the action bar while it is
 * down (`input/page-key.ts`, own listener). Settings v8 gives it Shift only when no other action uses it; the „Původní klávesy“
 * run with Shift, there it has none and the switch on the bar is clicked.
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
  'sit',
  'attack',
  'tab_target',
  'pickup',
  'hotbar_1',
  'hotbar_2',
  'hotbar_3',
  'hotbar_4',
  'hotbar_5',
  'hotbar_6',
  'hotbar_7',
  'hotbar_8',
  'hotbar_9',
  'hotbar_10',
  // R2.1: the other page of the action bar.
  'hotbar_page',
  'target_attacker',
  'camera_left',
  'camera_right',
  'camera_tilt_up',
  'camera_tilt_down',
  'character',
  'inventory',
  'map',
  'minimap_zoom_in',
  'minimap_zoom_out',
  'chat_toggle',
  'skill_book',
  // M4.10: keep at the END (parallel M4.9 appends its own actions; the integrator merges).
  'admin_menu',
  // M6.1: the window „Úkoly“.
  'quest_journal',
  // D1: the window „Družina“; listed only once the content wakes it (`shownKeyActions`).
  'party',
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
  action('run_hold', 'movement', 'hold', [null, null]),
  action('run_toggle', 'movement', 'press', ['KeyR', null]),
  action('sit', 'movement', 'press', ['KeyV', null], 'ui.rest.action_sit'),
  action('attack', 'combat', 'press', ['KeyE', null]),
  action('tab_target', 'combat', 'press', ['Tab', null]),
  action('pickup', 'combat', 'press', ['KeyF', 'Space']),
  // M7: action bar slots 1–5, "target my attacker" (T).
  action('hotbar_1', 'combat', 'press', ['Digit1', null], 'ui.skills.action_hotbar_1'),
  action('hotbar_2', 'combat', 'press', ['Digit2', null], 'ui.skills.action_hotbar_2'),
  action('hotbar_3', 'combat', 'press', ['Digit3', null], 'ui.skills.action_hotbar_3'),
  action('hotbar_4', 'combat', 'press', ['Digit4', null], 'ui.skills.action_hotbar_4'),
  action('hotbar_5', 'combat', 'press', ['Digit5', null], 'ui.skills.action_hotbar_5'),
  // M4.9: slots 6–10 on 6–9 and 0 (settings v6 migration gives them only free keys).
  action('hotbar_6', 'combat', 'press', ['Digit6', null], 'ui.skills.action_hotbar_6'),
  action('hotbar_7', 'combat', 'press', ['Digit7', null], 'ui.skills.action_hotbar_7'),
  action('hotbar_8', 'combat', 'press', ['Digit8', null], 'ui.skills.action_hotbar_8'),
  action('hotbar_9', 'combat', 'press', ['Digit9', null], 'ui.skills.action_hotbar_9'),
  action('hotbar_10', 'combat', 'press', ['Digit0', null], 'ui.skills.action_hotbar_10'),
  // R2.1: the other ten places while it is held.
  action(
    'hotbar_page',
    'combat',
    'hold',
    ['ShiftLeft', 'ShiftRight'],
    'ui.skillbar.action_hotbar_page',
  ),
  action('target_attacker', 'combat', 'press', ['KeyT', null], 'ui.skills.action_target_attacker'),
  action('camera_left', 'camera', 'hold', [null, 'ArrowLeft']),
  action('camera_right', 'camera', 'hold', [null, 'ArrowRight']),
  action('camera_tilt_up', 'camera', 'hold', [null, 'ArrowUp']),
  action('camera_tilt_down', 'camera', 'hold', [null, 'ArrowDown']),
  action('character', 'interface', 'press', ['KeyC', null]),
  action('inventory', 'interface', 'press', ['KeyI', null]),
  action('map', 'interface', 'press', ['KeyM', null]),
  action('minimap_zoom_in', 'interface', 'press', [null, 'NumpadAdd']),
  action('minimap_zoom_out', 'interface', 'press', [null, 'NumpadSubtract']),
  // Chat collapse: H (free after M4.8; handled by the chat UI, `ui/chat/chat-collapse.ts`).
  action('chat_toggle', 'interface', 'press', ['KeyH', null]),
  // M7: the skill book panel.
  action('skill_book', 'interface', 'press', ['KeyK', null], 'ui.skills.action_skill_book'),
  // M4.10: the admin menu „Správa hry“ (staff only; a player's press is ignored).
  action('admin_menu', 'interface', 'press', ['F10', null]),
  // M6.1: the window „Úkoly“.
  action('quest_journal', 'interface', 'press', ['KeyJ', null]),
  // D1: the window „Družina“ (own listener, `input/party-key.ts`).
  action('party', 'interface', 'press', ['KeyP', null]),
];

/** D1: the actions a player can use: „Družina“ only in a content where it is awake. The others hold their keys all the same. */
export const shownKeyActions = (partyAwake: boolean): readonly KeyActionDef[] =>
  partyAwake ? KEY_ACTIONS : KEY_ACTIONS.filter(({ id }) => id !== 'party');

/** M7: the action bar slot actions in slot order (`hotbar_1` = slot index 0; M4.9: 10). */
export const HOTBAR_KEY_ACTIONS = [
  'hotbar_1',
  'hotbar_2',
  'hotbar_3',
  'hotbar_4',
  'hotbar_5',
  'hotbar_6',
  'hotbar_7',
  'hotbar_8',
  'hotbar_9',
  'hotbar_10',
] as const satisfies readonly KeyActionId[];

/** M7: the key actions added by settings v5 (migrated only onto free keys). */
export const V5_KEY_ACTIONS: readonly KeyActionId[] = [
  'hotbar_1',
  'hotbar_2',
  'hotbar_3',
  'hotbar_4',
  'hotbar_5',
  'target_attacker',
  'skill_book',
];

/**
 * M4.9 (docs/milestones/M4.9.md §5.5): the key actions added by settings v6 (slots 6–10 of the
 * 10-slot bar; migrated only onto free keys, like v5).
 */
export const V6_KEY_ACTIONS: readonly KeyActionId[] = [
  'hotbar_6',
  'hotbar_7',
  'hotbar_8',
  'hotbar_9',
  'hotbar_10',
];

/**
 * M4.10 (docs/milestones/M4.10.md §8.4): the key actions added by settings v6 on the M4.10 side
 * (migrated only onto free keys by `migrateM410ToV6`; M4.9 adds its own v6 actions).
 */
export const M410_KEY_ACTIONS: readonly KeyActionId[] = ['admin_menu'];

/** M4.16: the defaults that changed, as they were before (`CLASSIC_KEYS`, settings v7 migration). */
export const PRE_M416_DEFAULTS = {
  run_hold: ['ShiftLeft', 'ShiftRight'],
  attack: ['KeyF', null],
  pickup: ['KeyG', null],
  inventory: ['KeyI', null],
} as const satisfies Partial<Record<KeyActionId, KeySlots>>;
export type MovedKeyAction = keyof typeof PRE_M416_DEFAULTS;
export const MOVED_KEY_ACTIONS = Object.keys(PRE_M416_DEFAULTS) as readonly MovedKeyAction[];

/** The defaults of 20261223.1845 that changed in 20261223.2200: what the migration to v7 gives. */
const M416_DEFAULTS: Readonly<Partial<Record<KeyActionId, KeySlots>>> = {
  attack: [null, null],
  camera_left: ['KeyQ', 'ArrowLeft'],
  camera_right: ['KeyE', 'ArrowRight'],
  camera_tilt_up: ['ArrowUp', null],
  camera_tilt_down: ['ArrowDown', null],
  inventory: ['KeyI', 'KeyB'],
  minimap_zoom_in: ['Equal', 'NumpadAdd'],
  minimap_zoom_out: ['Minus', 'NumpadSubtract'],
  // R2.1: there was one page; Shift runs in „Původní klávesy“.
  hotbar_page: [null, null],
};

/** The default keys of an action in the first release with settings v7. */
export function m416Defaults(id: KeyActionId): KeySlots {
  const [first, second] = M416_DEFAULTS[id] ?? keyActionDef(id).defaults;
  return [first, second];
}

/** All of them: what a player of older settings gets by the migration. */
export function m416Bindings(): Record<KeyActionId, KeySlots> {
  const result = defaultBindings();
  for (const id of KEY_ACTION_IDS) result[id] = m416Defaults(id);
  return result;
}

/** M4.16: what the migrations of the keys may have changed for a player (`controls.keysNotice`). */
export const KEYS_NOTICE_CHANGES = [
  ...(Object.keys(PRE_M416_DEFAULTS) as MovedKeyAction[]),
  /** Running was off and is on now. */
  'always_run',
  /** M4.18 (`giveAttackItsKey`): the attack got a key (it had none), the camera lost its letters. */
  'attack_key',
  'camera',
] as const;
export type KeysNoticeChange = (typeof KEYS_NOTICE_CHANGES)[number];

/** M7: slot index (0-based) of a hotbar key action, null for other actions. */
export function hotbarSlotOfAction(action: KeyActionId): number | null {
  const index = (HOTBAR_KEY_ACTIONS as readonly KeyActionId[]).indexOf(action);
  return index < 0 ? null : index;
}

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
  // M4.8: the keys text follows `controls.clickAttack` (`fixedControlKeysKey` in controls-model).
  fixed('attack_click', 'combat', 'ui.keybind.fixed_action.attack_click'),
  // M4.8: right click without dragging (`interact`, the M6 NPC dialogue entry point).
  {
    id: 'interact',
    section: 'combat',
    labelKey: 'ui.mouse.interact',
    keysKey: 'ui.mouse.interact_keys',
  },
  fixed('clear_target', 'combat', 'ui.controls.clear_target'),
  fixed('loot_click', 'combat', 'ui.keybind.fixed_action.loot_click'),
  fixed('loot_labels', 'combat', 'ui.keybind.fixed_action.loot_labels'),
  fixed('zoom', 'camera', 'ui.controls.zoom'),
  fixed('rotate_drag', 'camera', 'ui.keybind.fixed_action.rotate_drag'),
  fixed('tilt_drag', 'camera', 'ui.keybind.fixed_action.tilt_drag'),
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

/** M4.16: a whole set of keys together with the way of running that belongs to it. */
export interface KeySet {
  bindings: Record<KeyActionId, KeySlots>;
  alwaysRun: boolean;
}
export const KEY_SETS = ['default', 'classic'] as const;
export type KeySetId = (typeof KEY_SETS)[number];

/**
 * „Výchozí klávesy“ (`default`) and „Původní klávesy“ (`classic`: the keys before M4.16, Shift runs).
 * A fresh object every call.
 */
export function keySet(id: KeySetId): KeySet {
  const bindings = defaultBindings();
  if (id === 'default') return { bindings, alwaysRun: true };
  Object.assign(bindings, m416Bindings());
  for (const action of MOVED_KEY_ACTIONS) {
    const [first, second] = PRE_M416_DEFAULTS[action];
    bindings[action] = [first, second];
  }
  return { bindings, alwaysRun: false };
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
