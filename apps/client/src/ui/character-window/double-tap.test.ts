/** M6.7: two quick taps of a finger put a thing on; a mouse keeps its own double click. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindTouchMode } from '../../input/touch-mode';
import { FakeElement, installFakeDocument } from '../admin/test-dom';
import type { DragLayer } from '../drag';
import { createSlotView, type SlotHooks } from './slot-view';

function mode(touch: boolean): void {
  bindTouchMode({
    touchPoints: touch ? 5 : 0,
    finePointer: !touch,
    search: '',
    root: new FakeElement('html') as unknown as HTMLElement,
    window: new EventTarget() as Window,
    gameKey: () => false,
    isTyping: () => false,
  });
}

function place() {
  const done: string[] = [];
  const hooks = {
    select: (key: string) => done.push(`select ${key}`),
    primary: (key: string) => done.push(`primary ${key}`),
    point: () => undefined,
  } as unknown as SlotHooks;
  const drag = { source: () => undefined, target: () => undefined } as unknown as DragLayer;
  const { element } = createSlotView('bag:3', null, hooks, drag);
  const event = (type: string, atMs: number) =>
    (element as unknown as FakeElement).dispatch(type, { timeStamp: atMs });
  return { done, event };
}

beforeEach(() => {
  installFakeDocument();
  vi.stubGlobal('window', new EventTarget());
});
afterEach(() => {
  mode(false);
  vi.unstubAllGlobals();
});

describe('two taps on a place of the bag', () => {
  it('count for a finger without a word of the browser, and only once with it', () => {
    mode(true);
    const { done, event } = place();
    event('click', 0);
    event('click', 300);
    event('dblclick', 301);
    expect(done).toEqual(['select bag:3', 'primary bag:3']);
    // A third tap begins anew, and slow taps only choose.
    event('click', 500);
    event('click', 1000);
    expect(done.slice(2)).toEqual(['select bag:3', 'select bag:3']);
  });

  it('a mouse: two clicks and its double click, as ever', () => {
    mode(false);
    const { done, event } = place();
    event('click', 0);
    event('click', 200);
    event('dblclick', 201);
    expect(done).toEqual(['select bag:3', 'select bag:3', 'primary bag:3']);
  });
});
