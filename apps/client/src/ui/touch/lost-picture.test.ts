import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorldView } from '../../render';
import { FakeElement, installFakeDocument } from '../admin/test-dom';
import { bindLostPicture, RELOAD_AFTER_MS } from './lost-picture';

const page = { hidden: false, look: () => undefined as void };
beforeEach(() => {
  vi.useFakeTimers();
  installFakeDocument();
  page.hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => page.hidden });
  document.addEventListener = ((type: string, listener: () => void) => {
    if (type === 'visibilitychange') page.look = listener;
  }) as typeof document.addEventListener;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup() {
  let tell: (lost: boolean) => void = () => undefined;
  const reload = vi.fn();
  const hud = new FakeElement('body');
  bindLostPicture(
    {
      hud: hud as unknown as HTMLElement,
      t: (key) => key,
      view: {
        picture: { onPictureLost: (listener: typeof tell) => (tell = listener) },
      } as unknown as WorldView,
    },
    reload,
  );
  const button = () => hud.children[0]?.children[1];
  return { hud, reload, button, tell: (lost: boolean) => tell(lost) };
}

it('covers a world without a picture at once and goes away with it', () => {
  const { hud, tell, button } = setup();
  expect(hud.children).toHaveLength(0);
  tell(true);
  expect(hud.children[0]?.className).toBe('lost-picture');
  expect(hud.textContent).toContain('ui.touch.picture_lost');
  expect(button()?.hidden).toBe(true);
  tell(false);
  expect(hud.children).toHaveLength(0);
});

it('offers to load the page again after a while', () => {
  const { reload, tell, button } = setup();
  tell(true);
  vi.advanceTimersByTime(RELOAD_AFTER_MS - 1);
  expect(button()?.hidden).toBe(true);
  vi.advanceTimersByTime(1);
  expect(button()?.hidden).toBe(false);
  button()?.click();
  expect(reload).toHaveBeenCalledTimes(1);
  // The next time it waits again.
  tell(false);
  tell(true);
  expect(button()?.hidden).toBe(true);
});

it('counts only the time somebody looks at it', () => {
  const { tell, button } = setup();
  page.hidden = true;
  tell(true);
  vi.advanceTimersByTime(10 * RELOAD_AFTER_MS);
  expect(button()?.hidden).toBe(true);
  page.hidden = false;
  page.look();
  vi.advanceTimersByTime(RELOAD_AFTER_MS);
  expect(button()?.hidden).toBe(false);
});

it('does nothing without WebGL', () => {
  const hud = new FakeElement('body');
  bindLostPicture({ hud: hud as unknown as HTMLElement, t: (key) => key, view: null });
  expect(hud.children).toHaveLength(0);
});
