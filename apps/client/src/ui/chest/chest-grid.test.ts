import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FakeElement } from '../admin/test-dom';
import { installFakeDocument } from '../admin/test-dom';
import type { DragLayer, DragSource } from '../drag';
import { createThingGrid, type ThingGridOptions } from './chest-grid';

beforeEach(() => {
  installFakeDocument();
  vi.stubGlobal('HTMLOListElement', class {});
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => void vi.unstubAllGlobals());

it('a finger lifts every way out of a grid that fits, only to the side out of one that scrolls', () => {
  const sources: DragSource[] = [];
  const drag = {
    source: (_element: HTMLElement, source: DragSource) => {
      sources.push(source);
      return () => undefined;
    },
    target: () => () => undefined,
  } as unknown as DragLayer;
  const grid = createThingGrid({
    t: (key: string) => key,
    catalog: new Map(),
    drag,
    label: 'chest',
    slotOf: (index: number) => `chest:${index}`,
    at: () => undefined,
  } as unknown as ThingGridOptions);
  grid.update({
    places: 1,
    slots: 1,
    picked: null,
    fresh: new Set(),
    hit: () => null,
    waits: () => false,
  });
  const element = grid.element as unknown as FakeElement;
  expect(sources[0]?.finger).toBe('move');
  // The class `chest.css` gives `touch-action: pan-y` to.
  element.classList.toggle('is-long', true);
  expect(sources[0]?.finger).toBe('aside');
});
