import type { HotbarEntry } from '@ronnage/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeElement, installFakeDocument } from '../admin/test-dom';
import type { DragPayload, DragSource, DropTarget } from './contracts';
import { createDragLayer } from './drag-layer';

const blow: HotbarEntry = { type: 'skill', id: 'skill.heavy_blow' };

/** A box on the fake screen. */
class Box extends FakeElement {
  offsetWidth = 1000;
  constructor(
    tag: string,
    private readonly at = { left: 0, top: 0, width: 1000, height: 800 },
  ) {
    super(tag);
  }
  getBoundingClientRect() {
    const { left, top, width, height } = this.at;
    return { left, top, width, height, right: left + width, bottom: top + height };
  }
  covers(x: number, y: number): boolean {
    const { left, top, width, height } = this.at;
    return x >= left && x < left + width && y >= top && y < top + height;
  }
}

function setup() {
  const documentElement = new Box('html');
  const host = new Box('section');
  Object.defineProperty(host, 'ownerDocument', { value: { documentElement } });
  const view = new EventTarget();
  const boxes: Box[] = [];
  const drag = createDragLayer({
    t: (key) => key,
    host: host as unknown as HTMLElement,
    view,
    elementAt: (x, y) => (boxes.find((box) => box.covers(x, y)) ?? null) as unknown as Element,
  });
  const box = (left: number) => {
    const slot = new Box('button', { left, top: 0, width: 40, height: 40 });
    host.append(slot);
    boxes.push(slot);
    return slot;
  };
  const log: string[] = [];
  const source = (at: Box, patch: Partial<DragSource> = {}) => {
    drag.source(at as unknown as HTMLElement, {
      payload: () => ({ entry: blow, fromSlot: 0 }),
      picture: () => new FakeElement('div') as unknown as HTMLElement,
      started: () => log.push('started'),
      ended: () => log.push('ended'),
      droppedOutside: (_, { x }) => log.push(`outside ${x}`),
      outside: (_, { x }) => (x > 500 ? 'remove' : 'nothing'),
      ...patch,
    });
  };
  const target = (at: Box, name: string, accepts: DropTarget['accepts'] = () => true) =>
    drag.target(at as unknown as HTMLElement, {
      accepts,
      over: (on) => log.push(`${name} ${on ? 'on' : 'off'}`),
      drop: (payload: DragPayload) => log.push(`${name} drop ${payload.fromSlot}`),
    });
  const base = { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1 };
  const down = (at: Box, x: number, init: object = {}) =>
    at.dispatch('pointerdown', {
      ...base,
      clientX: x,
      clientY: 10,
      ctrlKey: false,
      ...init,
    } as object);
  const fire = (type: string, init: object = {}) => {
    const event = Object.assign(new Event(type, { cancelable: true }), init);
    view.dispatchEvent(event);
    return event;
  };
  const move = (x: number, init: object = {}) =>
    fire('pointermove', { ...base, clientX: x, clientY: 10, ...init });
  const up = (x: number) => fire('pointerup', { ...base, buttons: 0, clientX: x, clientY: 10 });
  const ghosts = () => host.children.filter((node) => node.classList.contains('drag-layer'));
  return { drag, documentElement, box, source, target, log, down, move, up, fire, ghosts };
}

describe('createDragLayer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installFakeDocument();
    Object.assign(document, { createElement: (tag: string) => new Box(tag) });
  });
  afterEach(() => void vi.useRealTimers());

  it('a press with a small shake stays a click', () => {
    const s = setup();
    const a = s.box(0);
    s.source(a);
    s.down(a, 10);
    s.move(14);
    expect(s.drag.current).toBeNull();
    s.up(14);
    expect(s.fire('click').defaultPrevented).toBe(false);
    expect(s.log).toEqual([]);
  });

  it('carries a picture to the target, lights it and swallows the click', () => {
    const s = setup();
    const [a, b, c] = [s.box(0), s.box(50), s.box(100)];
    s.source(a);
    s.target(b, 'b');
    s.target(c, 'c');
    s.down(a, 10);
    s.move(20);
    expect(s.drag.current).toEqual({ entry: blow, fromSlot: 0 });
    expect(s.ghosts()).toHaveLength(1);
    expect(s.documentElement.classList.contains('is-dragging')).toBe(true);
    expect(a.classList.contains('drag-source--lifted')).toBe(true);
    s.move(60);
    s.move(65);
    s.move(110);
    s.up(110);
    expect(s.log).toEqual(['started', 'b on', 'b off', 'c on', 'c off', 'c drop 0', 'ended']);
    expect(s.drag.current).toBeNull();
    expect(s.ghosts()).toHaveLength(0);
    expect(s.documentElement.classList.contains('is-dragging')).toBe(false);
    expect(s.fire('click').defaultPrevented).toBe(true);
    vi.runAllTimers();
    expect(s.fire('click').defaultPrevented).toBe(false);
  });

  it('a place that takes nothing counts as outside; the label tells when that removes', () => {
    const s = setup();
    const [a, b] = [s.box(0), s.box(50)];
    s.source(a);
    s.target(b, 'b', () => false);
    s.down(a, 10);
    s.move(60);
    const label = () => s.ghosts()[0]?.querySelector('.drag-ghost__label');
    expect(label()?.hidden).toBe(true);
    s.move(600);
    expect(label()?.hidden).toBe(false);
    s.up(60);
    expect(s.log).toEqual(['started', 'outside 60', 'ended']);
  });

  it.each([
    ['Esc', (s: ReturnType<typeof setup>) => s.drag.cancel()],
    ['the right button', (s: ReturnType<typeof setup>) => void s.move(70, { buttons: 3 })],
    [
      'a lost pointer',
      (s: ReturnType<typeof setup>) => void s.fire('pointercancel', { pointerId: 1 }),
    ],
    ['a lost window', (s: ReturnType<typeof setup>) => void s.fire('blur')],
    ['a release nobody saw', (s: ReturnType<typeof setup>) => void s.move(70, { buttons: 0 })],
  ])('%s ends it without a change', (_, end) => {
    const s = setup();
    const [a, b] = [s.box(0), s.box(50)];
    s.source(a);
    s.target(b, 'b');
    s.down(a, 10);
    s.move(60);
    end(s);
    expect(s.drag.current).toBeNull();
    s.move(65);
    s.up(65);
    expect(s.log).toEqual(['started', 'b on', 'b off', 'ended']);
    // The next press works again.
    s.down(a, 10);
    s.move(60);
    s.up(60);
    expect(s.log.at(-2)).toBe('b drop 0');
  });

  it('after a cancel the menu of the right button and the click do not reach the slot', () => {
    const s = setup();
    const a = s.box(0);
    s.source(a);
    s.down(a, 10);
    s.move(60);
    s.drag.cancel();
    expect(s.fire('contextmenu').defaultPrevented).toBe(true);
    s.up(10);
    expect(s.fire('click').defaultPrevented).toBe(true);
    expect(s.fire('contextmenu').defaultPrevented).toBe(false);
  });

  it('leaves other buttons, a second finger and an empty place alone', () => {
    const s = setup();
    const a = s.box(0);
    s.source(a, { payload: () => null });
    for (const init of [{ button: 2, buttons: 2 }, { ctrlKey: true }, { isPrimary: false }, {}]) {
      s.down(a, 10, init);
      s.move(60, init);
      expect(s.drag.current).toBeNull();
      s.up(60);
    }
    expect(s.log).toEqual([]);
  });

  it('R2.1: every target hears that the drag is over, wherever it was let go', () => {
    const s = setup();
    const [a, b, c] = [s.box(0), s.box(50), s.box(100)];
    s.source(a);
    for (const [at, name] of [
      [b, 'b'],
      [c, 'c'],
    ] as const)
      s.drag.target(at as unknown as HTMLElement, {
        accepts: () => true,
        over: () => {},
        drop: () => s.log.push(`${name} drop`),
        ended: () => s.log.push(`${name} over`),
      });
    s.down(a, 10);
    s.move(60);
    s.up(60);
    expect(s.log).toEqual(['started', 'b drop', 'ended', 'b over', 'c over']);
    s.log.length = 0;
    s.down(a, 10);
    s.move(60);
    s.drag.cancel();
    expect(s.log).toEqual(['started', 'ended', 'b over', 'c over']);
  });

  it('a drag that dies with the room leaves nothing behind', () => {
    const s = setup();
    const a = s.box(0);
    s.source(a);
    s.down(a, 10);
    s.move(60);
    s.drag.destroy();
    expect(s.ghosts()).toHaveLength(0);
    expect(s.log).toEqual(['started', 'ended']);
  });
});
