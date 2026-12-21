import { describe, expect, it } from 'vitest';
import {
  FIXED_CONTROLS,
  KEY_ACTIONS,
  KEY_ACTION_IDS,
  actionsByCode,
  defaultBindings,
  findConflicts,
  isBindableCode,
  keyLabel,
  keyText,
  primaryKeyText,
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

  it('defaults keep the pre-M4.5 keys (stop moved to X in M4.6) and have no conflicts', () => {
    const defaults = defaultBindings();
    expect(defaults.move_forward).toEqual(['KeyW', null]);
    expect(defaults.move_back).toEqual(['KeyS', null]);
    expect(defaults.move_left).toEqual(['KeyA', null]);
    expect(defaults.move_right).toEqual(['KeyD', null]);
    expect(defaults.stop).toEqual(['KeyX', null]);
    expect(defaults.attack).toEqual(['KeyF', null]);
    expect(defaults.tab_target).toEqual(['Tab', null]);
    expect(defaults.character).toEqual(['KeyC', null]);
    expect(defaults.camera_left).toEqual(['KeyQ', 'ArrowLeft']);
    expect(defaults.camera_tilt_up).toEqual(['ArrowUp', null]);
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
    expect(map.get('ShiftLeft')).toEqual(['run_hold']);
    expect(map.get('ShiftRight')).toEqual(['run_hold']);
    expect(map.get('NumpadAdd')).toEqual(['minimap_zoom_in']);
    expect(map.get('KeyW')).toEqual(['move_forward']);
    expect(map.get('KeyX')).toEqual(['stop']);
    expect(map.get('KeyZ')).toBeUndefined();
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
    expect(primaryKeyText(defaultBindings(), 'run_hold', t)).toBe('ui.keybind.key.shift_left');
    expect(primaryKeyText(bindings({ map: [null, 'KeyN'] }), 'map', t)).toBe('N');
    expect(primaryKeyText(bindings({ map: [null, null] }), 'map', t)).toBe('ui.keybind.unbound');
  });
});
