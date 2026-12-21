import { describe, expect, it } from 'vitest';
import { defaultBindings, findConflicts, KEY_ACTIONS, FIXED_CONTROLS } from '../../input/keymap';
import {
  ClientSettingsSchema,
  DEFAULT_SETTINGS,
  type ClientSettings,
} from '../../settings/settings-schema';
import {
  IDLE,
  INTERFACE_TOGGLES,
  captureKey,
  keybindModel,
  resetBindings,
  resolveConflict,
  startCapture,
  withAlwaysRun,
  withBindings,
  withInterfaceToggle,
  withUiScale,
  type CaptureState,
} from './settings-model';

const BASE: ClientSettings = structuredClone(DEFAULT_SETTINGS);

describe('controls and interface updates (M4.5)', () => {
  it('toggle always run and the interface checkboxes', () => {
    expect(withAlwaysRun(BASE, true).controls.alwaysRun).toBe(true);
    for (const { toggle } of INTERFACE_TOGGLES) {
      const next = withInterfaceToggle(BASE, toggle, !BASE.interface[toggle]);
      expect(next.interface[toggle]).toBe(!BASE.interface[toggle]);
      expect(ClientSettingsSchema.safeParse(next).success).toBe(true);
    }
  });

  it('snap and clamp the UI scale, ignore NaN', () => {
    expect(withUiScale(BASE, 1.12).interface.uiScale).toBe(1.1);
    expect(withUiScale(BASE, 3).interface.uiScale).toBe(1.4);
    expect(withUiScale(BASE, 0.1).interface.uiScale).toBe(0.8);
    expect(withUiScale(BASE, Number.NaN).interface.uiScale).toBe(1);
  });

  it('reset restores the default keys only', () => {
    const changed = withAlwaysRun(
      withBindings(BASE, { ...defaultBindings(), map: ['KeyN', null] }),
      true,
    );
    const reset = resetBindings(changed);
    expect(reset.controls.bindings).toEqual(defaultBindings());
    expect(reset.controls.alwaysRun).toBe(true);
  });
});

describe('keybindModel', () => {
  it('lists every action and fixed control once, by section', () => {
    const model = keybindModel(defaultBindings());
    expect(model.map((section) => section.titleKey)).toEqual([
      'ui.controls.section_movement',
      'ui.controls.section_combat',
      'ui.controls.section_camera',
      'ui.controls.section_interface',
    ]);
    expect(model.flatMap((section) => section.actions.map((row) => row.action))).toEqual(
      KEY_ACTIONS.map((def) => def.id),
    );
    expect(model.flatMap((section) => section.fixed.map((row) => row.id)).sort()).toEqual(
      FIXED_CONTROLS.map((control) => control.id).sort(),
    );
    const movement = model[0];
    expect(movement?.actions.find((row) => row.action === 'run_hold')?.slots).toEqual([
      'ShiftLeft',
      'ShiftRight',
    ]);
  });
});

describe('capture state machine', () => {
  const bindings = defaultBindings();
  const capturingMap = startCapture({ action: 'map', slot: 0 });

  it('assigns a free key and returns to idle', () => {
    const result = captureKey(capturingMap, 'KeyN', bindings);
    expect(result.state).toEqual(IDLE);
    expect(result.bindings?.map).toEqual(['KeyN', null]);
    expect(findConflicts(result.bindings ?? bindings)).toEqual([]);
  });

  it('Esc cancels and Backspace clears the slot', () => {
    expect(captureKey(capturingMap, 'Escape', bindings)).toEqual({ state: IDLE, bindings: null });
    const cleared = captureKey(capturingMap, 'Backspace', bindings);
    expect(cleared.state).toEqual(IDLE);
    expect(cleared.bindings?.map).toEqual([null, null]);
    const empty = startCapture({ action: 'map', slot: 1 });
    expect(captureKey(empty, 'Backspace', bindings)).toEqual({ state: IDLE, bindings: null });
  });

  it('refuses reserved keys and Ctrl/Alt, staying in capture', () => {
    for (const code of ['F5', 'MetaLeft', 'ControlLeft', 'AltRight']) {
      const result = captureKey(capturingMap, code, bindings);
      expect(result.bindings).toBeNull();
      expect(result.state).toEqual({
        kind: 'capturing',
        target: { action: 'map', slot: 0 },
        refused: code,
      });
    }
    const after = captureKey(captureKey(capturingMap, 'F5', bindings).state, 'KeyN', bindings);
    expect(after.bindings?.map).toEqual(['KeyN', null]);
  });

  it('the same key again changes nothing', () => {
    expect(captureKey(capturingMap, 'KeyM', bindings)).toEqual({ state: IDLE, bindings: null });
  });

  it('a key bound elsewhere opens a conflict; swap exchanges the slots', () => {
    const result = captureKey(capturingMap, 'KeyX', bindings);
    expect(result.bindings).toBeNull();
    expect(result.state).toEqual({
      kind: 'conflict',
      target: { action: 'map', slot: 0 },
      code: 'KeyX',
      other: { action: 'stop', slot: 0 },
    });
    const swapped = resolveConflict(result.state, 'swap', bindings);
    expect(swapped.state).toEqual(IDLE);
    expect(swapped.bindings?.map).toEqual(['KeyX', null]);
    expect(swapped.bindings?.stop).toEqual(['KeyM', null]);
    expect(findConflicts(swapped.bindings ?? bindings)).toEqual([]);
  });

  it('swapping into an empty slot leaves the other slot empty', () => {
    const conflict = captureKey(startCapture({ action: 'map', slot: 1 }), 'KeyF', bindings).state;
    const swapped = resolveConflict(conflict, 'swap', bindings);
    expect(swapped.bindings?.map).toEqual(['KeyM', 'KeyF']);
    expect(swapped.bindings?.attack).toEqual([null, null]);
  });

  it('conflicts with the other slot of the same action', () => {
    const conflict = captureKey(
      startCapture({ action: 'run_hold', slot: 0 }),
      'ShiftRight',
      bindings,
    ).state;
    expect(conflict).toMatchObject({ kind: 'conflict', other: { action: 'run_hold', slot: 1 } });
    const swapped = resolveConflict(conflict, 'swap', bindings);
    expect(swapped.bindings?.run_hold).toEqual(['ShiftRight', 'ShiftLeft']);
  });

  it('cancel and Esc leave a conflict without changes; other keys are ignored', () => {
    const conflict = captureKey(capturingMap, 'KeyS', bindings).state;
    expect(resolveConflict(conflict, 'cancel', bindings)).toEqual({ state: IDLE, bindings: null });
    expect(captureKey(conflict, 'Escape', bindings)).toEqual({ state: IDLE, bindings: null });
    expect(captureKey(conflict, 'KeyQ', bindings)).toEqual({ state: conflict, bindings: null });
  });

  it('idle ignores keys and resolve', () => {
    const idle: CaptureState = IDLE;
    expect(captureKey(idle, 'KeyN', bindings)).toEqual({ state: IDLE, bindings: null });
    expect(resolveConflict(idle, 'swap', bindings)).toEqual({ state: IDLE, bindings: null });
  });

  it('results always validate as settings', () => {
    const result = captureKey(capturingMap, 'NumpadMultiply', bindings);
    const next = withBindings(BASE, result.bindings ?? bindings);
    expect(ClientSettingsSchema.safeParse(next).success).toBe(true);
  });
});
