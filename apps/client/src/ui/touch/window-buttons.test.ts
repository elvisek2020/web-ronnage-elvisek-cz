import { expect, it } from 'vitest';
import type { TouchPage } from './page';
import { bindWindowButtons, isSmallWindow } from './window-buttons';

/** `screen` says the upright sizes in every position (measured in iPadOS 27.3). */
const screen = { width: 834, height: 1210 };
const at = (outerWidth: number, outerHeight: number) => ({ outerWidth, outerHeight, screen });

it('knows a window that does not fill the screen, on its side and upright', () => {
  expect(isSmallWindow(at(1210, 834))).toBe(false);
  expect(isSmallWindow(at(834, 1210))).toBe(false);
  expect(isSmallWindow(at(603, 594))).toBe(true);
  // Half of the screen, and a window as wide as it is.
  expect(isSmallWindow(at(600, 834))).toBe(true);
  expect(isSmallWindow(at(1210, 700))).toBe(true);
});

it('makes room only in the icon and follows the size', () => {
  const classes = new Set<string>();
  const root = {
    classList: {
      toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)),
    } as unknown as DOMTokenList,
  };
  const win = Object.assign(new EventTarget(), at(603, 594)) as unknown as Window;
  bindWindowButtons({} as TouchPage, win, false, root);
  expect(classes.size).toBe(0);
  bindWindowButtons({} as TouchPage, win, true, root);
  expect([...classes]).toEqual(['in-window']);
  Object.assign(win, at(1210, 834)).dispatchEvent(new Event('resize'));
  expect(classes.size).toBe(0);
});
