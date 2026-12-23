import { describe, expect, it } from 'vitest';
import {
  defaultBindings,
  keySet,
  type KeyActionId,
  type KeyBindings,
  type KeySlots,
} from './keymap';
import {
  WorldKeys,
  effectiveRun,
  pitchDirection,
  yawDirection,
  type WorldKeyEvent,
  type WorldKeyState,
} from './world-keys';
import { SteerController } from './steer-controller';
import { moveAxesOf } from './steer-keys';

const WORLD: WorldKeyState = { enabled: true, mapOpen: false };
/** The real state while the map is open: the open overlay turns `App.inWorld` off (M4.14 §2). */
const MAP: WorldKeyState = { enabled: false, mapOpen: true };
/** Another overlay or the game menu is open, or the connection is lost. */
const OFF: WorldKeyState = { enabled: false, mapOpen: false };

function key(code: string, extra: Partial<WorldKeyEvent> = {}): WorldKeyEvent {
  return {
    code,
    repeat: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    typing: false,
    ...extra,
  };
}

function router(overrides: Partial<Record<KeyActionId, KeySlots>> = {}) {
  // The keys before M4.16 („Původní klávesy“): they have a `run_hold` key to test with.
  let bindings: KeyBindings = { ...keySet('classic').bindings, ...overrides };
  const keys = new WorldKeys(() => bindings);
  const rebind = (next: Partial<Record<KeyActionId, KeySlots>>) => {
    bindings = { ...bindings, ...next };
  };
  return { keys, rebind };
}

describe('WorldKeys presses', () => {
  it('maps the default keys to their actions', () => {
    const { keys } = router(defaultBindings());
    const pressOf = (code: string) => keys.keyDown(key(code), WORLD).presses;
    expect(pressOf('KeyX')).toEqual(['stop']);
    // M4.6: S is the `move_back` hold action now (no press).
    expect(pressOf('KeyS')).toEqual([]);
    // M4.16: F and Space talk, pick up and use; E attacks; B, G and Q are free.
    expect(pressOf('KeyF')).toEqual(['pickup']);
    expect(pressOf('Space')).toEqual(['pickup']);
    expect(pressOf('KeyG')).toEqual([]);
    expect(pressOf('KeyE')).toEqual(['attack']);
    for (const free of ['KeyB', 'KeyQ']) expect(pressOf(free)).toEqual([]);
    expect(pressOf('Tab')).toEqual(['tab_target']);
    expect(pressOf('KeyC')).toEqual(['character']);
    expect(pressOf('KeyM')).toEqual(['map']);
    expect(pressOf('KeyR')).toEqual(['run_toggle']);
    expect(pressOf('NumpadAdd')).toEqual(['minimap_zoom_in']);
    expect(pressOf('NumpadSubtract')).toEqual(['minimap_zoom_out']);
    // M5: the presses are performed by input/inventory-keys.ts (own listener).
    expect(pressOf('KeyI')).toEqual(['inventory']);
    // M6.1: `J` belongs to the window „Úkoly“ (inventory-keys.ts), `U` to nobody.
    expect(pressOf('KeyU')).toEqual([]);
  });

  it('follows rebinding at once', () => {
    const { keys, rebind } = router();
    rebind({ map: ['KeyN', null] });
    expect(keys.keyDown(key('KeyM'), WORLD).presses).toEqual([]);
    expect(keys.keyDown(key('KeyN'), WORLD).presses).toEqual(['map']);
  });

  it('ignores auto-repeat for presses', () => {
    const { keys } = router();
    expect(keys.keyDown(key('KeyF', { repeat: true }), WORLD).presses).toEqual([]);
  });

  it('ignores Ctrl/Alt/Meta, typing and a disabled world', () => {
    const { keys } = router();
    expect(keys.keyDown(key('KeyF', { ctrlKey: true }), WORLD).presses).toEqual([]);
    expect(keys.keyDown(key('KeyF', { altKey: true }), WORLD).presses).toEqual([]);
    expect(keys.keyDown(key('KeyF', { metaKey: true }), WORLD).presses).toEqual([]);
    expect(keys.keyDown(key('KeyF', { typing: true }), WORLD).presses).toEqual([]);
    expect(keys.keyDown(key('KeyF'), OFF).presses).toEqual([]);
  });

  it('prevents the default of Tab, arrows and the minimap zoom keys only', () => {
    const { keys } = router();
    expect(keys.keyDown(key('Tab'), WORLD).preventDefault).toBe(true);
    expect(keys.keyDown(key('ArrowUp'), WORLD).preventDefault).toBe(true);
    expect(keys.keyDown(key('Equal'), WORLD).preventDefault).toBe(true);
    expect(keys.keyDown(key('NumpadAdd'), WORLD).preventDefault).toBe(true);
    expect(keys.keyDown(key('KeyF'), WORLD).preventDefault).toBe(false);
    expect(keys.keyDown(key('KeyX'), WORLD).preventDefault).toBe(false);
  });
});

describe('WorldKeys holds', () => {
  it('tracks camera holds and turns them into directions', () => {
    const { keys } = router();
    const holding = (id: KeyActionId) => keys.holding(id);
    keys.keyDown(key('KeyQ'), WORLD);
    expect(yawDirection(holding)).toBe(1);
    keys.keyDown(key('KeyE'), WORLD);
    expect(yawDirection(holding)).toBe(0);
    keys.keyUp('KeyQ');
    expect(yawDirection(holding)).toBe(-1);
    keys.keyDown(key('ArrowUp'), WORLD);
    expect(pitchDirection(holding)).toBe(-1);
    keys.keyDown(key('ArrowDown'), WORLD);
    expect(pitchDirection(holding)).toBe(0);
    keys.keyUp('ArrowUp');
    expect(pitchDirection(holding)).toBe(1);
  });

  it('reports run_hold changes across both Shift keys', () => {
    const { keys } = router();
    expect(keys.keyDown(key('ShiftLeft'), WORLD).runHoldChanged).toBe(true);
    expect(keys.holding('run_hold')).toBe(true);
    expect(keys.keyDown(key('ShiftLeft', { repeat: true }), WORLD).runHoldChanged).toBe(false);
    expect(keys.keyDown(key('ShiftRight'), WORLD).runHoldChanged).toBe(false);
    expect(keys.keyUp('ShiftLeft').runHoldChanged).toBe(false);
    expect(keys.keyUp('ShiftRight')).toEqual({ runHoldChanged: true, moveChanged: false });
    expect(keys.holding('run_hold')).toBe(false);
    expect(keys.keyUp('KeyG')).toEqual({ runHoldChanged: false, moveChanged: false });
  });

  it('Shift held with another key still triggers that key', () => {
    const { keys } = router();
    keys.keyDown(key('ShiftLeft'), WORLD);
    expect(keys.keyDown(key('KeyF'), WORLD).presses).toEqual(['attack']);
  });

  it('M4.16: releasing Cmd releases every held key (macOS sends no other keyup)', () => {
    for (const meta of ['MetaLeft', 'MetaRight', 'OSLeft']) {
      const { keys } = router();
      // Measured in WebKit: D down, Cmd down, D up (nothing arrives), Cmd up.
      keys.keyDown(key('KeyD'), WORLD);
      keys.keyDown(key('ShiftLeft'), WORLD);
      expect(keys.keyDown(key(meta, { metaKey: true }), WORLD).moveChanged).toBe(false);
      expect(keys.keyUp(meta)).toEqual({ runHoldChanged: true, moveChanged: true });
      expect(keys.holding('move_right')).toBe(false);
      // Still held for real: its auto-repeat brings it back.
      expect(keys.keyDown(key('KeyD', { repeat: true }), WORLD).moveChanged).toBe(true);
    }
  });

  it('clear() drops every hold (window blur)', () => {
    const { keys } = router();
    expect(keys.clear()).toEqual({ runHoldChanged: false, moveChanged: false });
    keys.keyDown(key('ShiftLeft'), WORLD);
    keys.keyDown(key('KeyQ'), WORLD);
    expect(keys.clear()).toEqual({ runHoldChanged: true, moveChanged: false });
    expect(keys.holding('run_hold')).toBe(false);
    expect(keys.holding('camera_left')).toBe(false);
  });
});

describe('WorldKeys movement holds (M4.6)', () => {
  it('reports moveChanged when the held move set changes, not on repeat or other keys', () => {
    const { keys } = router();
    expect(keys.keyDown(key('KeyW'), WORLD).moveChanged).toBe(true);
    expect(keys.keyDown(key('KeyW', { repeat: true }), WORLD).moveChanged).toBe(false);
    expect(keys.keyDown(key('KeyD'), WORLD).moveChanged).toBe(true);
    expect(keys.keyDown(key('KeyQ'), WORLD).moveChanged).toBe(false);
    expect(keys.keyUp('KeyQ').moveChanged).toBe(false);
    expect(keys.keyUp('KeyW')).toEqual({ runHoldChanged: false, moveChanged: true });
    expect(keys.holding('move_right')).toBe(true);
    expect(keys.clear()).toEqual({ runHoldChanged: false, moveChanged: true });
    expect(keys.holding('move_right')).toBe(false);
  });

  it('S walks back, X stops, and rebinding moves the hold', () => {
    const { keys, rebind } = router();
    const down = keys.keyDown(key('KeyS'), WORLD);
    expect(down.presses).toEqual([]);
    expect(down.moveChanged).toBe(true);
    expect(keys.holding('move_back')).toBe(true);
    keys.clear();
    rebind({ move_forward: ['ArrowUp', null], camera_tilt_up: [null, null] });
    expect(keys.keyDown(key('KeyW'), WORLD).moveChanged).toBe(false);
    const arrow = keys.keyDown(key('ArrowUp'), WORLD);
    expect(arrow.moveChanged).toBe(true);
    expect(arrow.preventDefault).toBe(true);
    expect(keys.holding('move_forward')).toBe(true);
  });

  it('the open map clears held movement keys and reports it', () => {
    const { keys } = router();
    keys.keyDown(key('KeyA'), WORLD);
    const decision = keys.keyDown(key('KeyF'), MAP);
    expect(decision.moveChanged).toBe(true);
    expect(keys.holding('move_left')).toBe(false);
  });
});

describe('WorldKeys while typing in the chat (M4.7)', () => {
  const typing = (code: string, extra: Partial<WorldKeyEvent> = {}) =>
    key(code, { typing: true, ...extra });

  it('fires no game key while a text entry has the focus', () => {
    const { keys } = router();
    for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyX', 'KeyF', 'Tab', 'KeyM', 'KeyR']) {
      const decision = keys.keyDown(typing(code), WORLD);
      expect(decision.presses).toEqual([]);
      expect(decision.preventDefault).toBe(false);
      expect(decision.moveChanged).toBe(false);
    }
    expect(keys.holding('move_forward')).toBe(false);
    expect(keys.holding('run_hold')).toBe(false);
    expect(keys.holding('camera_left')).toBe(false);
  });

  it('Enter and NumpadEnter are never game keys, even when stored in a binding', () => {
    const { keys } = router({ move_forward: ['Enter', 'KeyW'], attack: ['NumpadEnter', null] });
    for (const code of ['Enter', 'NumpadEnter']) {
      const decision = keys.keyDown(key(code), WORLD);
      expect(decision.presses).toEqual([]);
      expect(decision.moveChanged).toBe(false);
    }
    expect(keys.holding('move_forward')).toBe(false);
  });

  it('textFocus releases held movement and run keys and reports it', () => {
    const { keys } = router();
    keys.keyDown(key('KeyW'), WORLD);
    keys.keyDown(key('KeyD'), WORLD);
    keys.keyDown(key('ShiftLeft'), WORLD);
    expect(keys.textFocus()).toEqual({ runHoldChanged: true, moveChanged: true });
    expect(moveAxesOf((id) => keys.holding(id))).toEqual({ forward: 0, right: 0 });
    // The later keyups change nothing; a second focus reports nothing.
    expect(keys.keyUp('KeyW')).toEqual({ runHoldChanged: false, moveChanged: false });
    expect(keys.textFocus()).toEqual({ runHoldChanged: false, moveChanged: false });
  });

  it('a keydown typed into a text field releases keys still held from the world', () => {
    const { keys } = router();
    keys.keyDown(key('KeyA'), WORLD);
    const decision = keys.keyDown(typing('KeyH'), WORLD);
    expect(decision).toEqual({
      preventDefault: false,
      presses: [],
      runHoldChanged: false,
      moveChanged: true,
    });
    expect(keys.holding('move_left')).toBe(false);
    // Typing W into the chat does not start walking.
    expect(keys.keyDown(typing('KeyW'), WORLD).moveChanged).toBe(false);
    expect(keys.holding('move_forward')).toBe(false);
  });

  it('holding W while Enter opens the chat stops the steering (steer angle null)', () => {
    const { keys } = router();
    const steer = new SteerController();
    const frame = (nowMs: number) => ({
      nowMs,
      axes: moveAxesOf((id) => keys.holding(id)),
      cameraYaw: 0,
      userRotating: false,
      run: false,
      enabled: true,
    });
    keys.keyDown(key('KeyW'), WORLD);
    expect(steer.update(frame(0))?.angle).not.toBeNull();
    // Enter (not a game key) opens the chat; its input gains the focus.
    expect(keys.keyDown(key('Enter'), WORLD).moveChanged).toBe(false);
    expect(keys.textFocus().moveChanged).toBe(true);
    expect(steer.update(frame(1000))).toEqual({ angle: null, run: false, heartbeat: false });
    // W typed into the chat (with auto-repeat) never restarts it.
    keys.keyDown(typing('KeyW'), WORLD);
    keys.keyDown(typing('KeyW', { repeat: true }), WORLD);
    expect(steer.update(frame(2000))).toBeNull();
    expect(steer.steering).toBe(false);
  });
});

describe('WorldKeys while the world map is open (M4.14)', () => {
  it('only processes the map key and clears the holds', () => {
    const { keys } = router();
    keys.keyDown(key('ShiftLeft'), WORLD);
    const decision = keys.keyDown(key('KeyF'), MAP);
    expect(decision.presses).toEqual([]);
    expect(decision.runHoldChanged).toBe(true);
    expect(keys.holding('run_hold')).toBe(false);
    expect(keys.keyDown(key('KeyM'), MAP)).toEqual({
      preventDefault: true,
      presses: ['map'],
      runHoldChanged: false,
      moveChanged: false,
    });
    for (const code of ['KeyQ', 'KeyC', 'KeyK', 'KeyI', 'KeyW', 'Digit1', 'Equal', 'ArrowUp']) {
      const other = keys.keyDown(key(code), MAP);
      expect(other.presses).toEqual([]);
      expect(other.preventDefault).toBe(false);
    }
    expect(keys.holding('camera_left')).toBe(false);
    expect(keys.holding('move_forward')).toBe(false);
  });

  it('opens and closes ten times in a row', () => {
    const { keys } = router();
    let open = false;
    for (let press = 1; press <= 20; press++) {
      if (keys.keyDown(key('KeyM'), open ? MAP : WORLD).presses.includes('map')) open = !open;
      keys.keyUp('KeyM');
      expect(open).toBe(press % 2 === 1);
    }
  });

  it('ignores auto-repeat (a held key does not flicker), modifiers and typing', () => {
    const { keys } = router();
    expect(keys.keyDown(key('KeyM', { repeat: true }), MAP).presses).toEqual([]);
    expect(keys.keyDown(key('KeyM', { ctrlKey: true }), MAP).presses).toEqual([]);
    expect(keys.keyDown(key('KeyM', { metaKey: true }), MAP).presses).toEqual([]);
    expect(keys.keyDown(key('KeyM', { altKey: true }), MAP).presses).toEqual([]);
    expect(keys.keyDown(key('KeyM', { typing: true }), MAP).presses).toEqual([]);
  });

  it('follows a rebinding, also to the keys the map viewport uses', () => {
    for (const code of ['KeyN', 'Equal', 'Minus', 'Home', 'ArrowLeft']) {
      const { keys } = router({
        map: [code, null],
        minimap_zoom_in: [null, null],
        minimap_zoom_out: [null, null],
        camera_left: [null, null],
      });
      expect(keys.keyDown(key('KeyM'), MAP).presses).toEqual([]);
      expect(keys.keyDown(key(code), MAP)).toMatchObject({
        presses: ['map'],
        preventDefault: true,
      });
    }
    const { keys } = router({ map: ['KeyN', 'KeyM'] });
    expect(keys.keyDown(key('KeyM'), MAP).presses).toEqual(['map']);
  });

  it('does not prevent Tab (the overlay keeps focus inside)', () => {
    const { keys } = router();
    expect(keys.keyDown(key('Tab'), MAP).preventDefault).toBe(false);
  });

  it('under another overlay the map key does nothing', () => {
    const { keys } = router();
    expect(keys.keyDown(key('KeyM'), OFF)).toMatchObject({ presses: [], preventDefault: false });
  });
});

describe('effectiveRun', () => {
  it('is alwaysRun XOR the held run key', () => {
    expect(effectiveRun(false, false)).toBe(false);
    expect(effectiveRun(false, true)).toBe(true);
    expect(effectiveRun(true, false)).toBe(true);
    expect(effectiveRun(true, true)).toBe(false);
  });
});
