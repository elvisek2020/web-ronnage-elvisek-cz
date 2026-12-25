import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorldContext } from '../../host/context';
import { type ClientSettings, DEFAULT_SETTINGS } from '../../settings';
import { lookFeature } from './feature';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  vi.useRealTimers();
});

function setup(hideHead = false) {
  const withHead = (hide: boolean): ClientSettings => ({
    ...DEFAULT_SETTINGS,
    interface: { ...DEFAULT_SETTINGS.interface, hideHead: hide },
  });
  let settings = withHead(hideHead);
  const listeners = new Set<(next: ClientSettings) => void>();
  const sent: boolean[] = [];
  const own: boolean[] = [];
  const part = lookFeature.create({
    settings: {
      get: () => settings,
      subscribe(listener: (next: ClientSettings) => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    send(type: string, payload: { hideHead: boolean }) {
      expect(type).toBe('set_look');
      sent.push(payload.hideHead);
      return true;
    },
    world: { setOwnHeadHidden: (hidden: boolean) => own.push(hidden) },
  } as unknown as WorldContext);
  const choose = (hide: boolean) => {
    settings = withHead(hide);
    for (const listener of listeners) listener(settings);
  };
  return { part, choose, sent, own, listeners };
}

it('says the wish after every `self`: the server forgets it with the entity', () => {
  const { part, sent, own } = setup(true);
  expect(own).toEqual([true]);
  expect(sent).toEqual([]);
  part.selfReady?.();
  expect(sent).toEqual([true]);
  vi.advanceTimersByTime(5000);
  part.selfReady?.();
  expect(sent).toEqual([true, true]);
});

it('says a change, the own figure at once and the server no more often than it may', () => {
  const { part, choose, sent, own } = setup();
  part.selfReady?.();
  vi.advanceTimersByTime(5000);
  for (const hide of [true, false, true, false, true]) choose(hide);
  choose(true);
  expect(own).toEqual([false, true, false, true, false, true]);
  vi.advanceTimersByTime(5000);
  expect(sent).toEqual([false, true, true]);
});

it('is silent between two rooms and after the visit', () => {
  const { part, choose, sent, listeners } = setup();
  choose(true);
  part.selfReady?.();
  choose(false);
  part.roomChanged?.(false);
  vi.advanceTimersByTime(5000);
  choose(true);
  expect(sent).toEqual([true]);
  part.selfReady?.();
  choose(false);
  part.dispose?.();
  vi.advanceTimersByTime(5000);
  expect(sent).toEqual([true, true]);
  expect(listeners.size).toBe(0);
});
