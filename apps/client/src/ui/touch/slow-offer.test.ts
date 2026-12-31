import { beforeEach, expect, it } from 'vitest';
import type { WorldContext } from '../../host/context';
import { DEFAULT_SETTINGS, type ClientSettings } from '../../settings/settings-schema';
import { byClass, findAll, installFakeDocument, type FakeElement } from '../admin/test-dom';
import { el } from '../dom';
import { SLOW_OFFER_KEY } from '../../settings/quality-answers';
import { slowOffer } from './slow-offer';

/** A visit of the world on a slow tablet; the same `store` = the same device. */
function visit(store = new Map<string, string>(), quality: 'low' | 'medium' | 'high' = 'high') {
  const state = { strained: true, ready: true, fighting: false, dead: false };
  let settings: ClientSettings = { ...DEFAULT_SETTINGS, graphics: { quality, saveBattery: false } };
  const hud = el('section');
  const part = slowOffer({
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
    ready: () => state.ready,
    world: {
      picture: {
        get strained() {
          return state.strained;
        },
      },
    },
    settings: { get: () => settings, set: (next: ClientSettings) => (settings = next) },
    use: () => ({
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    }),
  } as unknown as WorldContext);
  let nowMs = 0;
  const plates = () =>
    findAll(hud as unknown as FakeElement, byClass('slow-offer')).filter((one) => !one.hidden);
  return {
    state,
    store,
    part,
    /** The next look; how many offers are there then. */
    look: () => {
      part.frame?.((nowMs += 1000));
      return plates().length;
    },
    press: (index: number) => {
      const buttons = findAll(hud as unknown as FakeElement, byClass('slow-offer__button'));
      buttons[index]?.click();
      return [settings.graphics.quality, plates().length];
    },
    choose: (next: 'low' | 'medium' | 'high') =>
      (settings = { ...settings, graphics: { quality: next, saveBattery: false } }),
  };
}

beforeEach(() => void installFakeDocument());

it('offers the next lower quality, and only the button takes it', () => {
  const s = visit();
  expect(s.look()).toBe(1);
  expect(s.look()).toBe(1);
  expect(s.press(0)).toEqual(['medium', 0]);
  // Another quality, another offer; there is nothing under „Nízká“.
  expect(s.look()).toBe(1);
  expect(s.press(0)).toEqual(['low', 0]);
  expect(s.look()).toBe(0);
  expect(s.store.get(SLOW_OFFER_KEY)).toBe('high,medium');
});

it('comes once per device and quality, also after a no', () => {
  const s = visit();
  s.look();
  expect(s.press(1)).toEqual(['high', 0]);
  expect(s.look()).toBe(0);
  expect(visit(s.store).look()).toBe(0);
  expect(visit(s.store, 'medium').look()).toBe(1);
});

it('waits for a calm moment', () => {
  const s = visit();
  Object.assign(s.state, { fighting: true });
  expect(s.look()).toBe(0);
  Object.assign(s.state, { fighting: false, ready: false });
  expect(s.look()).toBe(0);
  Object.assign(s.state, { ready: true, dead: true });
  expect(s.look()).toBe(0);
  Object.assign(s.state, { dead: false, strained: false });
  expect(s.look()).toBe(0);
  s.state.strained = true;
  expect(s.look()).toBe(1);
});

it('steps aside for a fight that begins meanwhile, and comes back', () => {
  const s = visit();
  expect(s.look()).toBe(1);
  s.state.fighting = true;
  expect(s.look()).toBe(0);
  s.state.fighting = false;
  expect(s.look()).toBe(1);
  s.state.dead = true;
  expect(s.look()).toBe(0);
  s.state.dead = false;
  s.look();
  expect(s.press(0)).toEqual(['medium', 0]);
});

it('goes when the player chose a quality himself, or leaves', () => {
  const s = visit();
  s.look();
  s.choose('low');
  expect(s.look()).toBe(0);
  const other = visit();
  other.look();
  other.part.dispose?.();
  expect(other.press(0)).toEqual(['high', 0]);
});
