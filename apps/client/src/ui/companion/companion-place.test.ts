/** Under the tracked quests, on a low page among the friends on the left, unseen under a window. */
import { beforeEach, expect, it, vi } from 'vitest';
import { installFakeDocument, type FakeElement } from '../admin/test-dom';
import { placeCompanion } from './companion-place';

beforeEach(() => void installFakeDocument());

const make = (className: string, ...children: HTMLElement[]): HTMLElement => {
  const element = document.createElement('div');
  element.className = className;
  element.append(...children);
  return element;
};
const inside = (element: HTMLElement): string[] =>
  (element as unknown as FakeElement).children.map((one) => one.className);
const box = (element: HTMLElement, [left, top, right, bottom]: number[]) => {
  const rect = { left, top, right, bottom, width: right! - left!, height: bottom! - top! };
  element.getBoundingClientRect = () => rect as DOMRect;
  Object.defineProperty(element, 'offsetHeight', { configurable: true, value: rect.height });
};

it('stands under the quests while the column has room for both', () => {
  const [left, right] = [make('hud__left'), make('hud__right', make('quest-tracker'))];
  const hud = make('hud', left, right);
  const frame = make('companion-frame');
  const place = placeCompanion(hud, frame);
  expect(inside(right)).toEqual(['quest-tracker', 'companion-frame']);
  box(frame, [764, 400, 1000, 452]);
  box(right, [700, 250, 1000, 560]);

  const window = make('character-window');
  hud.querySelectorAll = (() => [window]) as unknown as typeof hud.querySelectorAll;
  box(window, [300, 60, 800, 560]);
  expect(place.look()).toBe(true);
  box(window, [300, 60, 760, 560]);
  expect(place.look()).toBe(false);

  // A low page: among the friends, where no window is asked.
  box(right, [700, 250, 1000, 330]);
  expect(place.look()).toBe(false);
  expect(inside(right)).toEqual(['quest-tracker']);
  expect(inside(left)).toEqual(['hud__friends']);

  // The panel of a stone makes the column higher for a while: he stays where he is.
  const stone = make('travel-panel');
  const looksUp = vi.spyOn(hud, 'querySelector').mockReturnValue(stone);
  box(right, [700, 250, 1000, 560]);
  place.look();
  expect(inside(left)).toEqual(['hud__friends']);
  looksUp.mockRestore();
  place.look();
  expect(inside(left)).toEqual([]);
  expect(inside(right)).toEqual(['quest-tracker', 'companion-frame']);
  place.remove();
  expect(inside(right)).toEqual(['quest-tracker']);
});
