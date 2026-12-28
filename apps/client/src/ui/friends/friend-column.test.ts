/** D2: one column for the friends of a bond and for the companion, whoever comes first. */
import { beforeEach, expect, it } from 'vitest';
import { installFakeDocument, type FakeElement } from '../admin/test-dom';
import { COMPANION_ORDER, PARTY_ORDER, placeFriendFrame } from './friend-column';

beforeEach(() => void installFakeDocument());

const make = (id: string): HTMLElement => {
  const element = document.createElement('div');
  element.id = id;
  return element;
};
const shown = (hud: HTMLElement): string[][] =>
  (hud as unknown as FakeElement).children.map((column) =>
    column.children.map((frame) => (frame as unknown as HTMLElement).id),
  );

it('stands by the order, not by who came first, and goes with the last frame', () => {
  const hud = make('hud');
  const away = placeFriendFrame(hud, make('tonik'), COMPANION_ORDER);
  const bond = placeFriendFrame(hud, make('bond'), PARTY_ORDER);
  expect(shown(hud)).toEqual([['bond', 'tonik']]);
  away();
  away();
  expect(shown(hud)).toEqual([['bond']]);
  bond();
  expect(shown(hud)).toEqual([]);
  placeFriendFrame(hud, make('again'), COMPANION_ORDER);
  expect(shown(hud)).toEqual([['again']]);
});
