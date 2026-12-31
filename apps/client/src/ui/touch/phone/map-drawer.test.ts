import { beforeEach, expect, it } from 'vitest';
import { installFakeDocument, type FakeElement } from '../../admin/test-dom';
import { mapDrawer } from './map-drawer';

beforeEach(() => installFakeDocument());

it('hides the list until somebody asks, and says so', () => {
  const side = document.createElement('aside');
  const drawer = mapDrawer((key) => key, side);
  const button = drawer.button as unknown as FakeElement;
  const state = () => [side.hidden, button.getAttribute('aria-expanded')];

  expect(state()).toEqual([true, 'false']);
  button.click();
  expect(state()).toEqual([false, 'true']);
  button.click();
  expect(state()).toEqual([true, 'false']);
  // At a stone the map opens with it.
  drawer.show(true);
  expect(state()).toEqual([false, 'true']);
});
