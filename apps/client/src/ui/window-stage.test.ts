/** M4.20: what an open window does around itself: classes and variables the styles read, the picture that moves. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorldView } from '../render';
import { FakeElement, installFakeDocument } from './admin/test-dom';
import { leftInHud } from './dom';
import { keyboardLift } from './touch/keyboard';
import { createWindowStage } from './window-stage';

vi.mock('./touch/keyboard', () => ({ keyboardLift: vi.fn(() => 0) }));

beforeEach(() => {
  installFakeDocument();
  vi.stubGlobal('window', { innerWidth: 1440, innerHeight: 900 });
});
afterEach(() => void vi.unstubAllGlobals());

function setup() {
  const vars = new Map<string, string>();
  const style = {
    getPropertyValue: (name: string) => vars.get(name) ?? '',
    setProperty: vi.fn((name: string, value: string) => void vars.set(name, value)),
  };
  let scrim: HTMLElement | null = null;
  const lit = new Map<string, string>();
  const slot = new FakeElement('div');
  const setViewShift = vi.fn<WorldView['setViewShift']>();
  const setPlatesHidden = vi.fn<WorldView['setPlatesHidden']>();
  const height = { px: 0 };
  const stage = createWindowStage({
    hud: {
      element: { style } as unknown as HTMLElement,
      mountScrim(element) {
        scrim = element;
        element.style.setProperty = (name, value) => void lit.set(name, value ?? '');
      },
    },
    slot: slot as unknown as HTMLElement,
    toastsAbove: () => height.px,
    chat: { setCovered: vi.fn() },
    world: { setPlatesHidden, setViewShift },
    changed: vi.fn(),
  });
  return { stage, vars, style, scrim: scrim!, lit, slot, setPlatesHidden, setViewShift, height };
}

it('dims the world and leaves the two who talk in the light', () => {
  const { stage, scrim, lit } = setup();
  stage.dim(true);
  expect(scrim.className).toBe('rl-scrim is-on');
  stage.arrange({ x: 0, y: 98 }, { x: 720, y: 225 }, 320);
  expect(scrim.classList.contains('is-lit')).toBe(true);
  expect(Object.fromEntries(lit)).toEqual({ '--lit-x': '50.0%', '--lit-y': '25.0%' });
  stage.arrange({ x: 0, y: 0 }, null, null);
  stage.dim(false);
  expect(scrim.classList.contains('is-lit') || scrim.classList.contains('is-on')).toBe(false);
});

it('gives the chat, the notices and the loot toasts their room and writes only what changed', () => {
  const { stage, vars, style, slot, setViewShift, height } = setup();
  height.px = 600;
  stage.arrange({ x: 0, y: 260 }, null, 240);
  expect(Object.fromEntries(vars)).toEqual({
    '--character-window-h': '600px',
    '--character-window-left': '240px',
  });
  expect(slot.classList.contains('hud__character-slot--raised')).toBe(true);
  expect(setViewShift).toHaveBeenLastCalledWith({ x: 0, y: 260 }, false);
  stage.arrange({ x: 100, y: 0 }, null, 240);
  expect(style.setProperty).toHaveBeenCalledTimes(2);
  expect(slot.classList.contains('hud__character-slot--raised')).toBe(false);
  // Closed: the chat keeps the last edge until another window says its own.
  height.px = 0;
  stage.arrange({ x: 0, y: 0 }, null, null);
  expect(vars.get('--character-window-h')).toBe('0px');
  expect(vars.get('--character-window-left')).toBe('240px');
});

it('puts the own figure beside the window and leaves it in the middle without one', () => {
  const { stage } = setup();
  expect(stage.beside(null)).toEqual({ x: 0, y: 0 });
  expect(stage.beside({ left: 720, top: 140 } as DOMRect)).toEqual({ x: 100, y: 0 });
});

it('lifts the picture above the software keyboard, beside what the window asks for', () => {
  const { stage, setViewShift } = setup();
  vi.mocked(keyboardLift).mockReturnValueOnce(214);
  stage.arrange({ x: 100, y: 0 }, null, null);
  expect(setViewShift).toHaveBeenLastCalledWith({ x: 100, y: 214 }, false);
  stage.arrange({ x: 100, y: 0 }, null, null);
  expect(setViewShift).toHaveBeenLastCalledWith({ x: 100, y: 0 }, false);
});

it('counts with the whole page while the keyboard makes the window smaller', () => {
  const { stage } = setup();
  Object.assign(document, { documentElement: { clientHeight: 900 } });
  vi.stubGlobal('window', { innerWidth: 1440, innerHeight: 402 });
  vi.mocked(keyboardLift).mockReturnValueOnce(249);
  expect(stage.beside({ left: 720, top: 400 } as DOMRect)).toEqual({ x: 100, y: 0 });
});

it('hides the names in the world for a window that asks for it', () => {
  const { stage, setPlatesHidden } = setup();
  stage.hidePlates(true);
  stage.hidePlates(false);
  expect(setPlatesHidden.mock.calls).toEqual([[true], [false]]);
});

it('reads the left edge inside the zoom of the HUD', () => {
  const element = (left: number, width: number, offsetWidth: number) =>
    ({ offsetWidth, getBoundingClientRect: () => ({ left, width }) }) as unknown as HTMLElement;
  expect(leftInHud(element(280, 1400, 1000))).toBe(200);
  expect(leftInHud(element(0, 0, 0))).toBeNull();
  expect(leftInHud(null)).toBeNull();
});
