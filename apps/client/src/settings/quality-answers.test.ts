import { beforeEach, expect, it } from 'vitest';
import {
  answeredQualities,
  answerQualities,
  rememberChosenQuality,
  SLOW_OFFER_KEY,
  takeOfferedQuality,
} from './quality-answers';
import { SETTINGS_STORAGE_KEY, type QualityPreset } from './settings-schema';
import { createSettingsStore, type SettingsStore } from './settings-store';

let stored: Map<string, string>;
const storage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
};
beforeEach(() => void (stored = new Map()));

/** The page is loaded on a device that starts on `first`. */
const load = (first: QualityPreset = 'high', fingers = false): SettingsStore =>
  rememberChosenQuality(createSettingsStore({ storage, firstQuality: first }), storage, {
    first,
    fingers: () => fingers,
  });
const choose = (store: SettingsStore, quality: QualityPreset) => {
  const now = store.get();
  store.set({ ...now, graphics: { ...now.graphics, quality } });
};
const answered = () => stored.get(SLOW_OFFER_KEY);

it('remembers what the player chooses, also when he comes back to the first one', () => {
  const store = load();
  expect(answered()).toBeUndefined();
  choose(store, 'low');
  choose(store, 'medium');
  choose(store, 'high');
  expect(answeredQualities(storage)).toEqual(new Set(['low', 'medium', 'high']));
});

it('the button is no choice of his: the lower quality may be too much as well', () => {
  const store = load();
  answerQualities(storage, ['high']);
  takeOfferedQuality(store, 'medium');
  expect([store.get().graphics.quality, answered()]).toEqual(['medium', 'high']);
  // Not after the next start either.
  expect(load().get().graphics.quality).toBe('medium');
  expect(answered()).toBe('high');
  // Chosen himself afterwards.
  choose(store, 'low');
  choose(store, 'medium');
  expect(answered()).toBe('low,high,medium');
});

it('a quality from before anybody asked is his own, unless it is the first one of the device', () => {
  choose(createSettingsStore({ storage }), 'medium');
  load('medium');
  expect(answered()).toBeUndefined();
  load('high');
  expect(answered()).toBe('medium');
});

it('other settings and another tab say nothing', () => {
  const store = load();
  const other = load();
  store.set({ ...store.get(), graphics: { quality: 'high', saveBattery: true } });
  expect(answered()).toBeUndefined();
  answerQualities(storage, ['high']);
  takeOfferedQuality(other, 'medium');
  store.reread();
  expect([store.get().graphics.quality, answered()]).toEqual(['medium', 'high']);
});

it('back to the defaults counts when it brings another quality', () => {
  const store = load();
  store.reset();
  expect(answered()).toBeUndefined();
  choose(store, 'low');
  store.reset();
  expect(answered()).toBe('low,high');
});

it('a tablet is asked as before', () => {
  const store = load('medium', true);
  choose(store, 'high');
  expect(answered()).toBeUndefined();
  load('medium', true);
  expect(answered()).toBeUndefined();
});

it('a closed or full storage breaks nothing', () => {
  const closed = {
    getItem: (): string => {
      throw new Error('closed');
    },
    setItem: () => {
      throw new Error('closed');
    },
  };
  expect(answeredQualities(closed)).toEqual(new Set());
  expect(answeredQualities(null)).toEqual(new Set());
  answerQualities(closed, ['high']);
  answerQualities(null, ['high']);
  stored.set(SETTINGS_STORAGE_KEY, '{');
  stored.set(SLOW_OFFER_KEY, 'ultra,,high');
  expect(answeredQualities(storage)).toEqual(new Set(['high']));
});
