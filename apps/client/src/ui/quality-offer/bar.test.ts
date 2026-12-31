import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorldContext } from '../../host/context';
import { SLOW_OFFER_KEY } from '../../settings/quality-answers';
import { DEFAULT_SETTINGS, type ClientSettings } from '../../settings/settings-schema';
import { byClass, findAll, installFakeDocument, type FakeElement } from '../admin/test-dom';
import { el } from '../dom';
import { qualityBar } from './bar';

const touch = vi.hoisted(() => ({ on: false }));
vi.mock('../../input/touch-mode', () => ({ isTouchMode: () => touch.on }));

/** A visit of the world on a slow computer; the same `store` = the same device. */
function visit(store = new Map<string, string>(), quality: 'low' | 'medium' | 'high' = 'high') {
  const state = { ready: true, fighting: false, dead: false, large: false };
  const picture = { slowRate: 25 as number | null };
  let settings: ClientSettings = { ...DEFAULT_SETTINGS, graphics: { quality, saveBattery: false } };
  const notices: string[] = [];
  const hud = el('section');
  const bar = qualityBar({
    t: (key: string) => key,
    hud: { element: hud },
    me: {
      get fighting() {
        return state.fighting;
      },
      get dead() {
        return state.dead;
      },
    },
    windows: {
      get largeOpen() {
        return state.large;
      },
    },
    ready: () => state.ready,
    world: { picture },
    notice: (key: string, params: { quality: string }) =>
      notices.push(`${key} ${params.quality} now ${settings.graphics.quality}`),
    settings: { get: () => settings, set: (next: ClientSettings) => (settings = next) },
    use: () => ({
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    }),
  } as unknown as WorldContext);
  let nowMs = 0;
  const found = (name: string) => findAll(hud as unknown as FakeElement, byClass(name));
  const count = () => found('quality-offer').filter((one) => !one.hidden).length;
  return {
    state,
    picture,
    store,
    hud,
    notices,
    look: () => {
      bar.frame((nowMs += 1000));
      return count();
    },
    press: (what: 'take' | 'close') => {
      found(`quality-offer__${what}`)[0]?.click();
      return [settings.graphics.quality, count()];
    },
  };
}

beforeEach(() => {
  installFakeDocument();
  vi.stubGlobal('window', { devicePixelRatio: 1 });
});
afterEach(() => {
  touch.on = false;
  vi.unstubAllGlobals();
});

it('one button lowers the quality at once and says where it is changed', () => {
  const s = visit();
  expect(s.look()).toBe(1);
  expect(s.press('take')).toEqual(['medium', 0]);
  expect(s.notices).toEqual(['ui.quality_offer.taken ui.settings.quality_medium now medium']);
  // Measured again: also too much.
  s.picture.slowRate = null;
  expect(s.look()).toBe(0);
  s.picture.slowRate = 28;
  expect(s.look()).toBe(1);
  expect(s.press('take')).toEqual(['low', 0]);
  s.picture.slowRate = 15;
  expect(s.look()).toBe(0);
  expect(s.store.get(SLOW_OFFER_KEY)).toBe('high,medium');
});

it('goes straight to „Nízká“ where one step would not be enough', () => {
  const s = visit();
  s.picture.slowRate = 14;
  s.look();
  expect(s.press('take')).toEqual(['low', 0]);
  // A dense screen: „Střední“ has less than half of the points of „Vysoká“.
  vi.stubGlobal('window', { devicePixelRatio: 2 });
  const dense = visit();
  dense.picture.slowRate = 14;
  dense.look();
  expect(dense.press('take')).toEqual(['medium', 0]);
});

it('the × changes nothing, says nothing, and nobody asks again', () => {
  const s = visit();
  s.look();
  expect(s.press('close')).toEqual(['high', 0]);
  expect(s.look()).toBe(0);
  expect(s.notices).toEqual([]);
  expect(visit(s.store).look()).toBe(0);
});

it('waits for a calm moment, and is not used up by waiting', () => {
  const s = visit();
  for (const [name, busy, free] of [
    ['fighting', true, false],
    ['dead', true, false],
    ['large', true, false],
    ['ready', false, true],
  ] as const) {
    s.state[name] = busy;
    expect(s.look(), name).toBe(0);
    s.state[name] = free;
  }
  s.hud.setAttribute('data-quest-moment', '');
  expect(s.look()).toBe(0);
  s.hud.removeAttribute('data-quest-moment');
  expect(s.store.size).toBe(0);
  expect(s.look()).toBe(1);
});

it('nothing without a slow picture', () => {
  const s = visit();
  s.picture.slowRate = null;
  for (let i = 0; i < 100; i++) expect(s.look()).toBe(0);
  expect(s.store.size).toBe(0);
});

it('a notebook with a touch screen: the first finger may take what already stands there, a new one never begins under fingers', () => {
  const s = visit();
  expect(s.look()).toBe(1);
  touch.on = true;
  expect(s.look()).toBe(1);
  expect(s.press('take')).toEqual(['medium', 0]);
  expect(s.look()).toBe(0);
  expect(visit().look()).toBe(0);
});
