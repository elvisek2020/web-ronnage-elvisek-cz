import { HOTBAR_PAGE_SLOTS } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  FIXED_CONTROLS,
  HOTBAR_KEY_ACTIONS,
  KEY_ACTIONS,
  KEY_ACTION_IDS,
  actionsByCode,
  defaultBindings,
  findConflicts,
  hotbarSlotOfAction,
  isBindableCode,
  keyActionDef,
  keyLabel,
  keyText,
  keySet,
  primaryKeyText,
  V5_KEY_ACTIONS,
  type KeyActionId,
  type KeySlots,
} from './keymap';

const t = (key: string, params?: Record<string, string>) =>
  params ? `${key}(${Object.values(params).join(',')})` : key;

function bindings(overrides: Partial<Record<KeyActionId, KeySlots>> = {}) {
  return { ...defaultBindings(), ...overrides };
}

describe('registry', () => {
  it('has one entry per action id, in id order', () => {
    expect(KEY_ACTIONS.map((def) => def.id)).toEqual([...KEY_ACTION_IDS]);
  });

  it('defaults: movement, camera and windows as ever, no conflicts, the reserved letters free', () => {
    const defaults = defaultBindings();
    expect(defaults.move_forward).toEqual(['KeyW', null]);
    expect(defaults.move_back).toEqual(['KeyS', null]);
    expect(defaults.move_left).toEqual(['KeyA', null]);
    expect(defaults.move_right).toEqual(['KeyD', null]);
    expect(defaults.stop).toEqual(['KeyX', null]);
    // The owner's own set (20261223.2200): E attacks, the camera turns with the arrows only.
    expect(defaults.attack).toEqual(['KeyE', null]);
    expect(defaults.run_hold).toEqual([null, null]);
    const used = actionsByCode(defaults);
    // D1: P was kept free for „Družina“ and has it now.
    expect(used.get('KeyP')).toEqual(['party']);
    for (const letter of ['KeyQ', 'KeyB', 'KeyG', 'KeyO', 'KeyU', 'KeyN']) {
      expect(used.has(letter), letter).toBe(false);
    }
    // R2.1: Shift shows the other page of the bar.
    expect(used.get('ShiftLeft')).toEqual(['hotbar_page']);
    expect(used.get('ShiftRight')).toEqual(['hotbar_page']);
    expect(defaults.tab_target).toEqual(['Tab', null]);
    expect(defaults.character).toEqual(['KeyC', null]);
    expect(defaults.camera_left).toEqual([null, 'ArrowLeft']);
    expect(defaults.camera_tilt_up).toEqual([null, 'ArrowUp']);
    expect(defaults.minimap_zoom_in).toEqual([null, 'NumpadAdd']);
    expect(findConflicts(defaults)).toEqual([]);
    for (const slots of Object.values(defaults)) {
      for (const code of slots) if (code !== null) expect(isBindableCode(code)).toBe(true);
    }
  });
});

describe('M4.7 chat keys', () => {
  it('reserves Enter and NumpadEnter (they open the chat input)', () => {
    expect(isBindableCode('Enter')).toBe(false);
    expect(isBindableCode('NumpadEnter')).toBe(false);
    const map = actionsByCode(
      bindings({ move_forward: ['Enter', 'KeyW'], map: ['NumpadEnter', null] }),
    );
    expect(map.has('Enter')).toBe(false);
    expect(map.has('NumpadEnter')).toBe(false);
    expect(map.get('KeyW')).toEqual(['move_forward']);
  });

  it('lists the chat as a fixed interface control', () => {
    const chat = FIXED_CONTROLS.find((control) => control.id === 'chat');
    expect(chat).toEqual({
      id: 'chat',
      section: 'interface',
      labelKey: 'ui.keybind.fixed_action.chat',
      keysKey: 'ui.keybind.fixed_action.chat_keys',
    });
  });
});

describe('chat collapse key', () => {
  it('chat_toggle is a press action in the interface section on a free default (H)', () => {
    const def = KEY_ACTIONS.find((entry) => entry.id === 'chat_toggle');
    expect(def).toEqual({
      id: 'chat_toggle',
      section: 'interface',
      kind: 'press',
      labelKey: 'ui.keybind.action.chat_toggle',
      defaults: ['KeyH', null],
    });
    const defaults = defaultBindings();
    // No other default uses H (M4.8 keys included: V sit, X stop, R run, F attack, M map, C).
    expect(actionsByCode(defaults).get('KeyH')).toEqual(['chat_toggle']);
    expect(findConflicts(defaults)).toEqual([]);
    expect(primaryKeyText(defaults, 'chat_toggle', t)).toBe('H');
  });
});

describe('M7 keys', () => {
  it('ships one slot key action per place of a page (HOTBAR_PAGE_SLOTS)', () => {
    expect(HOTBAR_KEY_ACTIONS).toHaveLength(HOTBAR_PAGE_SLOTS);
  });

  it('hotbar_1..10 (1–9, 0) and target_attacker (T) are combat presses, skill_book (K) interface', () => {
    const defaults = defaultBindings();
    HOTBAR_KEY_ACTIONS.forEach((id, i) => {
      // M4.9: slot 10 sits on 0.
      const digit = String((i + 1) % 10);
      expect(KEY_ACTIONS.find((entry) => entry.id === id)).toEqual({
        id,
        section: 'combat',
        kind: 'press',
        labelKey: `ui.skills.action_hotbar_${i + 1}`,
        defaults: [`Digit${digit}`, null],
      });
      expect(hotbarSlotOfAction(id)).toBe(i);
      expect(primaryKeyText(defaults, id, t)).toBe(digit);
    });
    expect(keyActionDef('target_attacker')).toMatchObject({
      section: 'combat',
      defaults: ['KeyT', null],
      labelKey: 'ui.skills.action_target_attacker',
    });
    expect(keyActionDef('skill_book')).toMatchObject({
      section: 'interface',
      defaults: ['KeyK', null],
      labelKey: 'ui.skills.action_skill_book',
    });
    expect(hotbarSlotOfAction('attack')).toBeNull();
    expect(V5_KEY_ACTIONS).toHaveLength(7);
    // V keeps its own action; no default conflicts.
    expect(defaults.sit).toEqual(['KeyV', null]);
    expect(findConflicts(defaults)).toEqual([]);
  });
});

describe('findConflicts', () => {
  it('reports a code bound to two actions', () => {
    const conflicts = findConflicts(bindings({ map: ['KeyX', null] }));
    expect(conflicts).toEqual([{ code: 'KeyX', actions: ['stop', 'map'] }]);
  });

  it('reports a code bound twice to one action', () => {
    expect(findConflicts(bindings({ map: ['KeyM', 'KeyM'] }))).toEqual([
      { code: 'KeyM', actions: ['map'] },
    ]);
  });

  it('sorts by code and ignores empty slots', () => {
    const conflicts = findConflicts(
      bindings({ map: ['KeyS', null], character: ['KeyF', null], run_toggle: [null, null] }),
    );
    expect(conflicts.map((conflict) => conflict.code)).toEqual(['KeyF', 'KeyS']);
  });
});

describe('actionsByCode', () => {
  it('maps every bound code to its actions', () => {
    const map = actionsByCode(defaultBindings());
    expect(map.get('KeyM')).toEqual(['map']);
    expect(map.get('KeyF')).toEqual(['pickup']);
    expect(map.get('Space')).toEqual(['pickup']);
    expect(map.get('NumpadAdd')).toEqual(['minimap_zoom_in']);
    expect(map.get('KeyW')).toEqual(['move_forward']);
    expect(map.get('KeyX')).toEqual(['stop']);
    // M5: pick up the nearest drop / open the inventory.
    expect(map.has('KeyG')).toBe(false); // M4.16
    expect(map.get('KeyI')).toEqual(['inventory']);
    // M6.1: the window „Úkoly“.
    expect(map.get('KeyJ')).toEqual(['quest_journal']);
    expect(map.get('KeyU')).toBeUndefined();
  });

  it('lists all actions of a conflicting code and skips reserved codes', () => {
    const map = actionsByCode(bindings({ map: ['KeyX', 'Escape'] }));
    expect(map.get('KeyX')).toEqual(['stop', 'map']);
    expect(map.has('Escape')).toBe(false);
  });
});

describe('keyLabel', () => {
  it('shows letters and digits as text', () => {
    expect(keyLabel('KeyM')).toEqual({ text: 'M' });
    expect(keyLabel('Digit1')).toEqual({ text: '1' });
  });

  it('names modifier, whitespace and arrow keys through i18n', () => {
    expect(keyLabel('ShiftLeft')).toEqual({ i18nKey: 'ui.keybind.key.shift_left' });
    expect(keyLabel('ShiftRight')).toEqual({ i18nKey: 'ui.keybind.key.shift_right' });
    expect(keyLabel('ControlLeft')).toEqual({ i18nKey: 'ui.keybind.key.control_left' });
    expect(keyLabel('AltRight')).toEqual({ i18nKey: 'ui.keybind.key.alt_right' });
    expect(keyLabel('Space')).toEqual({ i18nKey: 'ui.keybind.key.space' });
    expect(keyLabel('Enter')).toEqual({ i18nKey: 'ui.keybind.key.enter' });
    expect(keyLabel('Tab')).toEqual({ i18nKey: 'ui.keybind.key.tab' });
    expect(keyLabel('Escape')).toEqual({ i18nKey: 'ui.keybind.key.escape' });
    expect(keyLabel('ArrowUp')).toEqual({ i18nKey: 'ui.keybind.key.arrow_up' });
    expect(keyLabel('ArrowLeft')).toEqual({ i18nKey: 'ui.keybind.key.arrow_left' });
  });

  it('labels the numeric keypad', () => {
    expect(keyLabel('NumpadAdd')).toEqual({
      i18nKey: 'ui.keybind.key.numpad',
      params: { key: '+' },
    });
    expect(keyLabel('NumpadSubtract')).toEqual({
      i18nKey: 'ui.keybind.key.numpad',
      params: { key: '-' },
    });
    expect(keyLabel('Numpad7')).toEqual({ i18nKey: 'ui.keybind.key.numpad', params: { key: '7' } });
  });

  it('prints punctuation, function and navigation keys', () => {
    expect(keyLabel('Equal')).toEqual({ text: '=' });
    expect(keyLabel('Minus')).toEqual({ text: '-' });
    expect(keyLabel('Slash')).toEqual({ text: '/' });
    expect(keyLabel('F2')).toEqual({ text: 'F2' });
    expect(keyLabel('PageUp')).toEqual({ text: 'PgUp' });
  });

  it('falls back to the code for unknown keys', () => {
    expect(keyLabel('Lang1')).toEqual({
      i18nKey: 'ui.keybind.key.unknown',
      params: { code: 'Lang1' },
    });
    expect(keyLabel('F99')).toEqual({ i18nKey: 'ui.keybind.key.unknown', params: { code: 'F99' } });
  });
});

describe('keyText / primaryKeyText', () => {
  it('translates i18n labels and passes text through', () => {
    expect(keyText('KeyR', t)).toBe('R');
    expect(keyText('NumpadAdd', t)).toBe('ui.keybind.key.numpad(+)');
  });

  it('uses the first bound slot, else the unbound text', () => {
    expect(primaryKeyText(keySet('classic').bindings, 'run_hold', t)).toBe(
      'ui.keybind.key.shift_left',
    );
    expect(primaryKeyText(defaultBindings(), 'run_hold', t)).toBe('ui.keybind.unbound');
    expect(primaryKeyText(bindings({ map: [null, 'KeyN'] }), 'map', t)).toBe('N');
    expect(primaryKeyText(bindings({ map: [null, null] }), 'map', t)).toBe('ui.keybind.unbound');
  });
});

describe('M5 key actions', () => {
  it('adds pickup (F, Space) and inventory (I) without conflicts', () => {
    expect(keyActionDef('pickup')).toMatchObject({
      section: 'combat',
      kind: 'press',
      labelKey: 'ui.keybind.action.pickup',
      defaults: ['KeyF', 'Space'],
    });
    expect(keyActionDef('inventory')).toMatchObject({
      section: 'interface',
      kind: 'press',
      labelKey: 'ui.keybind.action.inventory',
      defaults: ['KeyI', null],
    });
    expect(findConflicts(defaultBindings())).toEqual([]);
  });

  it('lists the loot fixed rows in the combat section', () => {
    expect(FIXED_CONTROLS.filter((control) => control.id.startsWith('loot_'))).toEqual([
      {
        id: 'loot_click',
        section: 'combat',
        labelKey: 'ui.keybind.fixed_action.loot_click',
        keysKey: 'ui.keybind.fixed_action.loot_click_keys',
      },
      {
        id: 'loot_labels',
        section: 'combat',
        labelKey: 'ui.keybind.fixed_action.loot_labels',
        keysKey: 'ui.keybind.fixed_action.loot_labels_keys',
      },
    ]);
  });
});
