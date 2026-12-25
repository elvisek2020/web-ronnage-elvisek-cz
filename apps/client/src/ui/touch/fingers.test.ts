/** The HUD under fingers (`second-finger.ts`, `hold.ts`, `held.ts`) in the browser of the traces; only events, no layout. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ClickedEntity } from '../../input/click-intent';
import type { PlayerActions } from '../../input/player-actions';
import type { WorldView } from '../../render';
import { closePage, dispatch, openPage, TraceElement, type Page } from '../../testing/fake-browser';
import { HOLD_MS } from '../drag/contracts';
import { bubblePlace } from './bubble';
import { showHeld } from './held';
import { bindHold } from './hold';
import { bindSecondFinger } from './second-finger';

let page: Page;
let log: string[];

const make = (tag: string, title = '', name = '') => {
  const node = new TraceElement(tag);
  node.title = title;
  node.addEventListener('click', () => void log.push(name));
  page.hud.append(node);
  return node;
};
let slot: TraceElement;
let other: TraceElement;

beforeEach(() => {
  page = openPage({ now: new Date('2026-06-01T10:00:00Z') });
  log = [];
  slot = make('button', 'Úder\nStojí 5 many', 'slot');
  other = make('button', '', 'other');
  const touch = { hud: page.hud as unknown as HTMLElement, t: (key: string) => key, view: null };
  bindSecondFinger(touch);
  bindHold(touch);
});
afterEach(closePage);

interface Over {
  readonly x?: number;
  readonly y?: number;
  readonly timeStamp?: number;
}
const event = (type: string, on: TraceElement, id: number, over: Over = {}) =>
  dispatch(on, type, {
    pointerType: 'touch',
    pointerId: id,
    isPrimary: id === 1,
    clientX: over.x ?? 500,
    clientY: over.y ?? 500,
    ...(over.timeStamp === undefined ? {} : { timeStamp: over.timeStamp }),
  });
const down = (on: TraceElement, id = 1, over?: Over) => event('pointerdown', on, id, over);
const move = (on: TraceElement, id: number, over: Over) => event('pointermove', on, id, over);
const up = (on: TraceElement, id = 1, over?: Over) => event('pointerup', on, id, over);
/** The click a browser makes. */
const click = (on: TraceElement) => dispatch(on, 'click', { isTrusted: true, detail: 1 });
const wait = (ms: number) => vi.advanceTimersByTime(ms);
const words = () => page.hud.querySelector<TraceElement>('.touch-bubble')?.textContent ?? null;

// --- the second finger ---

it('a finger that was alone is left to the browser', () => {
  down(slot);
  wait(80);
  up(slot);
  expect(log).toEqual([]);
  click(slot);
  expect(log).toEqual(['slot']);
});

it('a button under a second finger is pressed, whichever of the two began', () => {
  down(page.canvas);
  wait(300);
  down(slot, 2);
  wait(60);
  up(slot, 2);
  expect(log).toEqual(['slot']);
  up(page.canvas);
  expect(log).toEqual(['slot']);
  // Two quick thumbs, the first one is late to lift.
  down(slot);
  wait(50);
  down(other, 2);
  wait(30);
  up(slot);
  up(other, 2);
  expect(log).toEqual(['slot', 'slot', 'other']);
});

it('a finger on the world that came and went meanwhile counts, too', () => {
  down(slot);
  down(page.canvas, 2);
  up(page.canvas, 2);
  wait(50);
  up(slot);
  expect(log).toEqual(['slot']);
});

it('two that came down in the same moment press both, although Safari lifts each with the number of the other', () => {
  down(slot, 1, { x: 100 });
  down(other, 2, { x: 900 });
  wait(100);
  up(slot, 1, { x: 900 });
  expect(log).toEqual(['other']);
  up(other, 2, { x: 100 });
  expect(log).toEqual(['other', 'slot']);
  // One of them on the world: only the button is pressed.
  down(page.canvas, 1, { x: 100 });
  down(slot, 2, { x: 900 });
  wait(60);
  up(page.canvas, 1, { x: 900 });
  up(slot, 2, { x: 100 });
  expect(log.slice(2)).toEqual(['slot']);
});

it('a touch that is over in the moment it began presses nothing, the tap behind it does, once', () => {
  // As the simulator writes it down: thumb, a touch of 0 ms, the finger.
  down(page.canvas);
  wait(150);
  const began = performance.now();
  down(slot, 2);
  // A slow page hears of its end a little later.
  wait(24);
  up(slot, 2, { timeStamp: began });
  expect(log).toEqual([]);
  wait(450);
  down(slot, 3);
  wait(100);
  up(slot, 3);
  expect(log).toEqual(['slot']);
  // A real tap whose ends got one time from Safari, and one the page heard of late.
  const timeStamp = performance.now();
  down(slot, 4, { timeStamp });
  wait(80);
  up(slot, 4, { timeStamp });
  expect(log).toEqual(['slot', 'slot']);
  down(slot, 5, { timeStamp: performance.now() - 90 });
  up(slot, 5);
  expect(log).toEqual(['slot', 'slot', 'slot']);
});

it('a click the browser sends all the same is swallowed, once, and only until the next press', () => {
  down(page.canvas);
  down(slot, 2);
  wait(60);
  up(slot, 2);
  click(slot);
  click(slot);
  expect(log).toEqual(['slot', 'slot']);
  down(slot, 3);
  wait(60);
  up(slot, 3);
  click(other);
  expect(log.slice(2)).toEqual(['slot', 'other']);
  down(slot, 4);
  click(slot);
  expect(log.slice(4)).toEqual(['slot']);
});

it('a slip, a rest, a button that is gone and a cancelled touch press nothing', () => {
  down(page.canvas);
  down(slot, 2);
  up(slot, 2, { x: 525 });
  down(slot, 3);
  wait(HOLD_MS);
  up(slot, 3);
  down(slot, 4);
  event('pointercancel', slot, 4);
  down(other, 5);
  const { hud } = page;
  other.remove();
  dispatch(hud, 'pointerup', { pointerType: 'touch', pointerId: 5, clientX: 500, clientY: 500 });
  expect(log).toEqual([]);
});

it('a slow tap is a tap beside a resting thumb as well, unless the hold had something to say', () => {
  down(page.canvas);
  for (const button of [other, slot]) {
    down(button, 2);
    wait(HOLD_MS + 200);
    expect(words()).toBe(button === slot ? 'Úder\nStojí 5 many' : null);
    up(button, 2);
  }
  expect(log).toEqual(['other']);
  up(page.canvas);
  // A thumb that comes in between takes the words away, the hold stays a hold.
  down(slot);
  wait(200);
  down(page.canvas, 2);
  wait(HOLD_MS);
  up(slot);
  expect(log).toEqual(['other']);
});

it('a finger that never ended is forgotten: the next one is alone again', () => {
  down(page.canvas, 1);
  down(slot, 1);
  up(slot, 1);
  expect(log).toEqual([]);
  // Another browser calls the newest one a second finger, but says how many are on the glass.
  down(page.canvas, 7);
  down(slot, 8);
  dispatch(slot, 'touchstart', { touches: [{}] });
  up(slot, 8);
  expect(log).toEqual([]);
});

it('a finger that scrolls a list is taken away by the browser, but it is on the glass: the other one presses', () => {
  down(page.canvas);
  event('pointercancel', page.canvas, 1);
  down(slot, 2);
  dispatch(slot, 'touchstart', { touches: [{}, {}] });
  wait(60);
  up(slot, 2);
  expect(log).toEqual(['slot']);
});

// --- the hold ---

it('a finger that rests reads the tooltip, and letting go does nothing', () => {
  down(slot);
  wait(HOLD_MS - 1);
  expect(words()).toBeNull();
  wait(1);
  expect(words()).toBe('Úder\nStojí 5 many');
  up(slot);
  expect(words()).toBeNull();
  wait(120);
  click(slot);
  expect(log).toEqual([]);
  down(slot);
  up(slot);
  click(slot);
  expect(log).toEqual(['slot']);
});

it('a thing without words is left alone: a slow tap on it is a tap', () => {
  const panel = make('div', 'Panel', 'panel');
  const inside = new TraceElement('button');
  inside.addEventListener('click', () => void log.push('inside'));
  panel.append(inside);
  for (const button of [other, inside]) {
    down(button);
    wait(900);
    expect(words()).toBeNull();
    up(button);
  }
  click(inside);
  expect(log).toEqual(['inside', 'panel']);
  down(panel);
  wait(HOLD_MS);
  expect(words()).toBe('Panel');
  up(panel);
});

it('a tooltip of the game itself and the label of a drop are read, too', () => {
  const tip = new TraceElement('span');
  tip.setAttribute('role', 'tooltip');
  tip.textContent = 'Mapa';
  other.append(tip);
  down(other);
  wait(HOLD_MS);
  expect(words()).toBe('Mapa');
  up(other);
  const label = new TraceElement('div');
  label.setAttribute('data-loot-id', '31');
  label.title = 'Klikni a seber';
  label.textContent = 'Vlčí kůže';
  page.canvas.parent?.append(label);
  down(label);
  wait(HOLD_MS);
  expect(words()).toBe('Vlčí kůže');
  up(label);
});

it('who writes, slips, scrolls or uses a mouse sees no bubble', () => {
  const field = make('input', 'Zpráva');
  down(field);
  wait(HOLD_MS);
  up(field);
  down(slot);
  move(slot, 1, { y: 510 });
  wait(HOLD_MS);
  up(slot, 1, { y: 510 });
  down(slot);
  event('pointercancel', slot, 1);
  wait(HOLD_MS);
  dispatch(slot, 'pointerdown', { pointerType: 'mouse', pointerId: 1, isPrimary: true });
  wait(HOLD_MS);
  expect(words()).toBeNull();
  click(slot);
  expect(log).toEqual(['slot']);
});

it('the words go when the thing is carried away and when a second finger comes; the click stays swallowed', () => {
  down(slot);
  wait(HOLD_MS);
  move(slot, 1, { x: 509 });
  expect(words()).not.toBeNull();
  move(slot, 1, { x: 510 });
  expect(words()).toBeNull();
  up(slot, 1, { x: 510 });
  down(slot);
  wait(HOLD_MS);
  down(page.canvas, 2);
  expect(words()).toBeNull();
  up(slot);
  click(slot);
  expect(log).toEqual([]);
});

it('leaves nothing on the window after a finger is gone', () => {
  const before = page.bound().window;
  down(slot);
  wait(HOLD_MS);
  expect(page.bound().window.length).toBeGreaterThan(before.length);
  up(slot);
  wait(500);
  expect(page.bound().window).toEqual(before);
});

// --- the world ---

const thing = (kind: ClickedEntity['kind'], id: number): ClickedEntity => ({
  id,
  kind,
  dead: false,
});

it('a thing in the world says its name until the finger is lifted, a player opens the menu', () => {
  const playerMenu = vi.fn<PlayerActions['playerMenu']>();
  const context = {
    t: (key: string) => key,
    view: {
      nameOf: (id: number) => (id === 31 ? 'Vlčí kůže' : null),
      playerSnapshot: () => ({ name: 'Miki' }),
    } as unknown as WorldView,
    actions: { playerMenu } as unknown as PlayerActions,
  };
  const before = page.bound().window;
  showHeld(thing('loot', 31), { x: 5, y: 5 }, context);
  expect(words()).toBe('Vlčí kůže');
  up(page.canvas);
  expect(words()).toBeNull();
  expect(page.bound().window).toEqual(before);
  showHeld(thing('npc', -1000), { x: 5, y: 5 }, context);
  expect(words()).toBeNull();
  showHeld(thing('player', 8), { x: 5, y: 5 }, context);
  expect(playerMenu).toHaveBeenCalledExactlyOnceWith('Miki');
  showHeld(thing('player', 8), { x: 5, y: 5 }, { ...context, actions: null });
  expect(words()).toBeNull();
});

// --- its place ---

it('the bubble stands 16 px over the finger, inside the page, and beside it where there is no room', () => {
  const [size, room] = [
    { width: 200, height: 60 },
    { width: 1000, height: 600 },
  ];
  expect(bubblePlace({ x: 500, y: 400 }, size, room)).toEqual({ x: 400, y: 400 - 22 - 16 - 60 });
  expect(bubblePlace({ x: 10, y: 400 }, size, room).x).toBe(8);
  expect(bubblePlace({ x: 990, y: 400 }, size, room).x).toBe(1000 - 200 - 8);
  expect(bubblePlace({ x: 100, y: 60 }, size, room)).toEqual({ x: 138, y: 30 });
  expect(bubblePlace({ x: 900, y: 10 }, size, room)).toEqual({ x: 662, y: 8 });
});
