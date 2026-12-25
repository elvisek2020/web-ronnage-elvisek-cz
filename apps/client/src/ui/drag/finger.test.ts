/**
 * Fingers on the action bar and in the bag (iPad): what lifts a thing, what stays a tap and what a long press does. The mouse
 * and the pen run through the same steps to show that nothing changed for them.
 */
import type { HotbarEntry } from '@ronnage/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_SKILL_CATALOG } from '../../skills/catalog';
import { createActionBar, initialActionBarState } from '../action-bar';
import { FakeElement, installFakeDocument } from '../admin/test-dom';
import { createSlotView } from '../character-window/slot-view';
import {
  createDragLayer,
  DRAG_START_PX,
  FINGER_DRAG_START_PX,
  HOLD_MS,
  HOLD_TRAVEL_PX,
} from './index';

const blow: HotbarEntry = { type: 'skill', id: 'skill.heavy_blow' };
/** The bar on the fake screen: slot n at x 100 + 46 n, 40 × 40. The bag place stands above it. */
const BAR = { left: 100, top: 700, width: 460, height: 40 };
const BAG = { left: 300, top: 300, width: 40, height: 40 };
const slotBox = (index: number) => ({ left: 100 + 46 * index, top: 700, width: 40, height: 40 });

type Box = typeof BAR;

function place(element: unknown, box: Box): void {
  const { left, top, width, height } = box;
  const rect = { left, top, width, height, right: left + width, bottom: top + height };
  Object.assign(element as object, { getBoundingClientRect: () => rect, offsetWidth: width });
}

function setup() {
  const page = new FakeElement('html');
  const host = new FakeElement('section');
  Object.defineProperty(host, 'ownerDocument', { value: { documentElement: page } });
  const scrim = new FakeElement('span');
  scrim.className = 'rl-scrim';
  host.append(scrim);
  const view = new EventTarget();
  const touchListeners: unknown[] = [];
  const listen = view.addEventListener.bind(view);
  view.addEventListener = (type, listener, options) => {
    if (type === 'touchmove') touchListeners.push(options);
    listen(type, listener, options);
  };
  const boxes: [FakeElement, Box][] = [];
  const drag = createDragLayer({
    t: (key) => key,
    host: host as unknown as HTMLElement,
    view,
    elementAt: (x, y) =>
      (boxes.find(
        ([, { left, top, width, height }]) =>
          x >= left && x < left + width && y >= top && y < top + height,
      )?.[0] ?? null) as unknown as Element,
  });
  const log: string[] = [];
  const bar = createActionBar({
    t: (key) => key,
    activate: (slot) => log.push(`use ${slot}`),
    clear: (slot) => log.push(`clear ${slot}`),
    drop: (slot, payload) => log.push(`drop ${payload.fromSlot ?? payload.fromBag} on ${slot}`),
    drag,
    slots: 10,
  });
  bar.render({
    ...initialActionBarState('melee'),
    catalog: TEST_SKILL_CATALOG,
    entries: [blow, ...Array<null>(9).fill(null)],
    attackable: true,
    hasTarget: true,
    mp: 100,
  });
  place(bar.element, BAR);
  const slot = (index: number) => bar.slot(index + 1) as unknown as FakeElement;
  for (let i = 0; i < 10; i += 1) {
    place(slot(i), slotBox(i));
    boxes.push([slot(i), slotBox(i)]);
  }
  const bag = createSlotView(
    'bag:3',
    null,
    {
      select: () => log.push('select'),
      primary: () => log.push('primary'),
      point: () => undefined,
      payload: () => ({ entry: { type: 'item', id: 'item.small_potion' }, fromBag: 'bag:3' }),
      picture: () => new FakeElement('div') as unknown as HTMLElement,
      dragStarted: () => log.push('lifted'),
      dragEnded: () => log.push('ended'),
      canDrop: () => false,
      drop: () => undefined,
    },
    drag,
  ).element as unknown as FakeElement;
  place(bag, BAG);
  boxes.push([bag, BAG]);

  /** A place of the open chest: its grid is higher than the window, or fits (`aside.fits`). */
  const shelf = new FakeElement('button');
  const aside = { fits: false };
  drag.source(shelf as unknown as HTMLElement, {
    get finger() {
      return aside.fits ? 'move' : 'aside';
    },
    payload: () => ({ entry: null, fromChest: 'chest:3' }),
    picture: () => new FakeElement('div') as unknown as HTMLElement,
    started: () => log.push('lifted'),
    ended: () => log.push('ended'),
  });
  place(shelf, BAG);

  const pointer = (type: string, x: number, y: number, buttons: number) => ({
    pointerId: 1,
    pointerType: type,
    isPrimary: true,
    button: 0,
    buttons,
    ctrlKey: false,
    clientX: x,
    clientY: y,
  });
  let kind = 'touch';
  /** Clock of the events, apart from the timers: a slow page gets them late. */
  const now = { ms: 0 };
  const fire = (type: string, init: object) => {
    const event = Object.assign(new Event(type, { cancelable: true }), init);
    Object.defineProperty(event, 'timeStamp', { value: now.ms });
    view.dispatchEvent(event);
    return event;
  };
  const wait = (ms: number) => {
    now.ms += ms;
    vi.advanceTimersByTime(ms);
  };
  return {
    drag,
    log,
    slot,
    bag,
    shelf,
    aside,
    ghost: () => host.querySelector('.drag-ghost'),
    now,
    wait,
    /** A window that dims the world opens. */
    openWindow: () => scrim.classList.add('is-on'),
    /** Another finger comes down anywhere. */
    secondFinger: () =>
      fire('pointerdown', { ...pointer('touch', 700, 300, 1), pointerId: 2, isPrimary: false }),
    as: (type: string) => (kind = type),
    down(on: FakeElement, x: number, y: number) {
      fire('pointerdown', pointer(kind, x, y, 1));
      on.dispatch('pointerdown', { ...pointer(kind, x, y, 1), timeStamp: now.ms });
    },
    move: (x: number, y: number) => fire('pointermove', pointer(kind, x, y, 1)),
    /** The same movement as the browser asks about it: true = the page may scroll with this finger. */
    mayScroll: (cancelable = true) => {
      const event = new Event('touchmove', { cancelable });
      view.dispatchEvent(event);
      return !event.defaultPrevented;
    },
    /** Options of the `touchmove` listeners now on the window. */
    touchListeners,
    /** Lifts it; the browser sends the click of a press that stayed on `on`, Safari on an iPad only `lateMs` later. */
    up(x: number, y: number, on?: FakeElement, lateMs = 0) {
      fire('pointerup', pointer(kind, x, y, 0));
      if (lateMs > 0) wait(lateMs);
      if (on && !fire('click', {}).defaultPrevented) on.click();
      vi.advanceTimersByTime(1);
    },
    /** The menu of a long press, or of the right button. */
    menu(on: FakeElement, pointerType: string) {
      let prevented = fire('contextmenu', { pointerType }).defaultPrevented;
      if (!prevented) {
        on.dispatch('contextmenu', {
          pointerType,
          preventDefault: () => (prevented = true),
        } as object);
      }
      return prevented;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  installFakeDocument();
  Object.assign(document, {
    createElement: (tag: string) => {
      const element = new FakeElement(tag);
      place(element, { left: 0, top: 0, width: 1000, height: 800 });
      return element;
    },
  });
});
afterEach(() => void vi.useRealTimers());

describe('a finger on the action bar', () => {
  it('a tap uses the skill', () => {
    const s = setup();
    s.down(s.slot(0), 120, 720);
    s.wait(80);
    s.up(120, 720, s.slot(0));
    expect(s.log).toEqual(['use 0']);
  });

  it('a tap that slips by 9 px still uses it', () => {
    const s = setup();
    s.down(s.slot(0), 120, 720);
    s.wait(40);
    s.move(120, 711);
    expect(s.drag.current).toBeNull();
    s.up(120, 711, s.slot(0));
    expect(s.log).toEqual(['use 0']);
  });

  it('a flick upwards never lifts it off the bar', () => {
    const s = setup();
    s.down(s.slot(0), 120, 720);
    for (const y of [710, 690, 660]) {
      s.wait(16);
      s.move(120, y);
      expect(s.drag.current).toBeNull();
    }
    // The finger may even stay there: the hold was over with the slip.
    s.wait(HOLD_MS * 2);
    s.move(120, 600);
    s.up(120, 600);
    expect(s.log).toEqual([]);
  });

  it('rests, lifts the slot and carries it to another one', () => {
    const s = setup();
    s.down(s.slot(0), 120, 720);
    s.move(120, 720 - HOLD_TRAVEL_PX + 1);
    s.wait(HOLD_MS - 1);
    expect(s.drag.current).toBeNull();
    s.wait(1);
    expect(s.drag.current).toEqual({ entry: blow, fromSlot: 0 });
    expect(s.slot(0).classList.contains('drag-source--lifted')).toBe(true);
    // The picture lies under the finger before it moves.
    expect(s.ghost()?.style).toMatchObject({ transform: 'translate3d(120px, 720px, 0)' });
    s.wait(100);
    s.move(210, 720);
    s.up(210, 720);
    expect(s.log).toEqual(['drop 0 on 2']);
  });

  it('after a hold it can be carried off the bar, too', () => {
    const s = setup();
    s.down(s.slot(0), 120, 720);
    s.wait(HOLD_MS + 50);
    s.move(120, 600);
    s.up(120, 600);
    expect(s.log).toEqual(['clear 0']);
  });

  it('a hold that ends where it began does nothing, and the next tap works', () => {
    const s = setup();
    s.down(s.slot(0), 120, 720);
    s.wait(HOLD_MS + 50);
    s.up(121, 719, s.slot(0));
    expect(s.log).toEqual([]);
    expect(s.drag.current).toBeNull();
    s.down(s.slot(0), 120, 720);
    s.up(120, 720, s.slot(0));
    expect(s.log).toEqual(['use 0']);
  });

  it('a click that Safari sends a moment after the release is swallowed, too', () => {
    const s = setup();
    s.down(s.slot(0), 120, 720);
    s.wait(HOLD_MS + 50);
    s.up(120, 720, s.slot(0), 25);
    expect(s.log).toEqual([]);
    // After a tap it counts.
    s.down(s.slot(0), 120, 720);
    s.wait(80);
    s.up(120, 720, s.slot(0), 25);
    expect(s.log).toEqual(['use 0']);
  });

  it('a tap right after a hold or a drag works, whether a click came in between or not', () => {
    const s = setup();
    s.down(s.slot(0), 120, 720);
    s.wait(HOLD_MS + 50);
    s.move(210, 720);
    s.up(210, 720);
    s.wait(30);
    s.down(s.slot(0), 120, 720);
    s.wait(40);
    s.up(120, 720, s.slot(0), 25);
    expect(s.log).toEqual(['drop 0 on 2', 'use 0']);
  });

  it('a trembling finger at the edge of a slot does not swap it with the next one', () => {
    const s = setup();
    s.down(s.slot(0), 138, 720);
    s.wait(HOLD_MS + 50);
    s.move(138 + HOLD_TRAVEL_PX - 1, 720);
    expect(s.slot(1).classList.contains('action-slot--drop')).toBe(false);
    s.up(138 + HOLD_TRAVEL_PX - 1, 720, s.slot(0));
    expect(s.log).toEqual([]);
  });

  it('a long press is no right button', () => {
    const s = setup();
    s.down(s.slot(0), 120, 720);
    s.wait(300);
    expect(s.menu(s.slot(0), 'touch')).toBe(true);
    s.wait(300);
    expect(s.menu(s.slot(0), 'touch')).toBe(true);
    s.up(120, 720);
    // Windows sends it only when the finger is gone.
    expect(s.menu(s.slot(0), 'touch')).toBe(true);
    expect(s.log).toEqual([]);
  });

  it('a page that stood still for a moment does not take a tap or a flick for a hold', () => {
    const s = setup();
    s.down(s.slot(0), 120, 720);
    // The timer comes first, then what the finger did long before it.
    vi.advanceTimersByTime(HOLD_MS + 100);
    s.now.ms += 70;
    s.up(120, 720, s.slot(0));
    expect(s.log).toEqual(['use 0']);
    s.down(s.slot(0), 120, 720);
    vi.advanceTimersByTime(HOLD_MS + 100);
    s.now.ms += 70;
    s.move(120, 640);
    s.up(120, 640);
    expect(s.log).toEqual(['use 0']);
  });

  it.each([
    ['a lifted finger', (s: ReturnType<typeof setup>) => s.up(120, 720)],
    ['a closed window', (s: ReturnType<typeof setup>) => s.drag.cancel()],
    ['the end of the visit', (s: ReturnType<typeof setup>) => s.drag.destroy()],
  ])('%s ends the wait', (_, end) => {
    const s = setup();
    s.down(s.slot(0), 120, 720);
    s.wait(100);
    end(s);
    s.wait(HOLD_MS * 2);
    expect(s.drag.current).toBeNull();
    expect(s.slot(0).classList.contains('drag-source--lifted')).toBe(false);
  });

  it('a free slot has nothing to lift', () => {
    const s = setup();
    s.down(s.slot(4), 300, 720);
    s.wait(HOLD_MS + 50);
    expect(s.drag.current).toBeNull();
    s.up(300, 720, s.slot(4));
    expect(s.log).toEqual([]);
  });
});

describe('a finger in the bag', () => {
  it('lifts a thing after 12 px, without a hold', () => {
    const s = setup();
    s.down(s.bag, 320, 320);
    s.wait(HOLD_MS * 2);
    s.move(320, 320 + FINGER_DRAG_START_PX - 1);
    expect(s.drag.current).toBeNull();
    s.move(320, 320 + FINGER_DRAG_START_PX);
    expect(s.drag.current).not.toBeNull();
    s.move(166, 720);
    s.up(166, 720);
    expect(s.log).toEqual(['lifted', 'drop bag:3 on 1', 'ended']);
  });

  it('from the moment it carries something the list under it may not scroll any more', () => {
    const s = setup();
    s.down(s.bag, 320, 320);
    s.move(320 + FINGER_DRAG_START_PX - 1, 320);
    // Nothing lifted: up and down still belongs to the list.
    expect(s.mayScroll()).toBe(true);
    s.move(320 + FINGER_DRAG_START_PX, 320);
    expect(s.mayScroll()).toBe(false);
    s.move(340, 180);
    expect(s.mayScroll()).toBe(false);
    // Closed window: the rest of the same touch moves nothing either.
    s.drag.cancel();
    expect(s.mayScroll()).toBe(false);
    s.up(340, 180);
    expect(s.mayScroll()).toBe(true);
    // A passive listener could not cancel it.
    expect(s.touchListeners).toEqual([{ capture: true, passive: false }]);
  });

  it('a tap and a scroll that the browser has taken over are left alone', () => {
    const s = setup();
    s.down(s.bag, 320, 320);
    expect(s.mayScroll()).toBe(true);
    s.move(320 + FINGER_DRAG_START_PX, 320);
    expect(s.mayScroll(false)).toBe(true);
    s.up(332, 320);
  });

  it('a long press neither puts it on nor drinks it', () => {
    const s = setup();
    s.down(s.bag, 320, 320);
    s.wait(600);
    expect(s.menu(s.bag, 'touch')).toBe(true);
    s.up(320, 320);
    expect(s.log).toEqual([]);
  });
});

describe('what ends a drag of a finger', () => {
  it('a second finger: the thing stays, and lifting the first one is no click', () => {
    const s = setup();
    s.down(s.slot(0), 120, 720);
    s.wait(HOLD_MS);
    s.move(120, 600);
    s.secondFinger();
    expect(s.drag.current).toBeNull();
    expect(s.ghost()).toBeNull();
    s.move(210, 720);
    s.up(210, 720, s.slot(2));
    expect(s.log).toEqual([]);
    s.down(s.slot(0), 120, 720);
    s.up(120, 720, s.slot(0));
    expect(s.log).toEqual(['use 0']);
  });

  it('a second finger before the rest was long enough: nothing is lifted any more', () => {
    const s = setup();
    s.down(s.slot(0), 120, 720);
    s.secondFinger();
    s.wait(HOLD_MS * 2);
    expect(s.drag.current).toBeNull();
  });

  it('a window that opens over the bar: letting go on it does not take the slot off', () => {
    const s = setup();
    s.down(s.slot(0), 120, 720);
    s.wait(HOLD_MS);
    s.move(120, 600);
    s.openWindow();
    s.up(120, 600);
    expect(s.log).toEqual([]);
    expect(s.drag.current).toBeNull();
    // Also when it came while the finger still rested.
    const early = setup();
    early.down(early.slot(0), 120, 720);
    early.openWindow();
    early.wait(HOLD_MS);
    early.move(120, 600);
    early.up(120, 600);
    expect(early.log).toEqual([]);
  });

  it('a drag that began in an open window goes on, and a mouse is asked neither', () => {
    const s = setup();
    s.openWindow();
    s.down(s.shelf, 320, 320);
    s.move(340, 320);
    s.move(350, 300);
    expect(s.drag.current).not.toBeNull();
    s.up(350, 300);
    const m = setup();
    m.as('mouse');
    m.down(m.slot(0), 120, 720);
    m.move(120, 600);
    m.secondFinger();
    m.openWindow();
    m.up(120, 600);
    expect(m.log).toEqual(['clear 0']);
  });
});

describe('a finger in a list that scrolls', () => {
  it('up and down scrolls and never lifts, also when it wanders to the side later', () => {
    const s = setup();
    s.down(s.shelf, 320, 320);
    s.move(323, 320 - FINGER_DRAG_START_PX);
    expect(s.mayScroll()).toBe(true);
    s.move(323, 240);
    s.move(420, 240);
    expect(s.mayScroll()).toBe(true);
    s.up(420, 240);
    expect(s.log).toEqual([]);
    // Neither more to the side nor more up: the list wins.
    s.down(s.shelf, 320, 320);
    s.move(332, 332);
    expect(s.drag.current).toBeNull();
    s.up(332, 332);
  });

  it('to the side it lifts and then goes every way', () => {
    const s = setup();
    s.down(s.shelf, 320, 320);
    s.move(320 - FINGER_DRAG_START_PX, 324);
    expect(s.drag.current).toEqual({ entry: null, fromChest: 'chest:3' });
    expect(s.mayScroll()).toBe(false);
    s.move(300, 180);
    expect(s.drag.current).not.toBeNull();
    s.up(300, 180);
    expect(s.log).toEqual(['lifted', 'ended']);
  });

  it('a list that fits lifts every way; it is asked at every press', () => {
    const s = setup();
    s.aside.fits = true;
    s.down(s.shelf, 320, 320);
    s.move(320, 320 - FINGER_DRAG_START_PX);
    expect(s.drag.current).not.toBeNull();
    s.up(320, 300);
  });

  it('a mouse lifts up and down, too', () => {
    const s = setup();
    s.as('mouse');
    s.down(s.shelf, 320, 320);
    s.move(320, 320 - DRAG_START_PX);
    expect(s.drag.current).not.toBeNull();
    s.up(320, 300);
  });
});

describe.each(['mouse', 'pen'])('the %s as before', (type) => {
  it('lifts a slot after 6 px, however short the press', () => {
    const s = setup();
    s.as(type);
    s.down(s.slot(0), 120, 720);
    s.wait(HOLD_MS * 2);
    s.move(120, 720 - DRAG_START_PX + 1);
    expect(s.drag.current).toBeNull();
    s.move(120, 720 - DRAG_START_PX);
    expect(s.drag.current).not.toBeNull();
    s.move(120, 600);
    s.up(120, 600);
    expect(s.log).toEqual(['clear 0']);
  });

  it('a slow click uses the skill, the right button clears the slot and puts on the thing', () => {
    const s = setup();
    s.as(type);
    s.down(s.slot(0), 120, 720);
    s.wait(HOLD_MS * 2);
    s.up(120, 720, s.slot(0));
    expect(s.menu(s.slot(0), type)).toBe(true);
    expect(s.menu(s.bag, type)).toBe(true);
    expect(s.log).toEqual(['use 0', 'clear 0', 'primary']);
  });
});
