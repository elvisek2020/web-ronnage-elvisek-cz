import { describe, expect, it, vi } from 'vitest';
import {
  ClientSettingsSchema,
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  type ClientSettings,
  type SettingsStorage,
} from './index';
import {
  createSettingsStore,
  deepEqual,
  normalizeSensitivity,
  normalizeVolume,
  parseStoredSettings,
} from './settings-store';

class MemoryStorage implements SettingsStorage {
  readonly data = new Map<string, string>();
  readonly writes: Array<[string, string]> = [];
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.writes.push([key, value]);
    this.data.set(key, value);
  }
}

function changed(settings: ClientSettings): ClientSettings {
  return {
    ...settings,
    audio: { ...settings.audio, music: { volume: 25, muted: true } },
    graphics: { quality: 'low', showFps: true },
    camera: { sensitivity: 1.5, invert: true },
  };
}

describe('parseStoredSettings', () => {
  it('returns defaults for null, broken JSON, non-objects and arrays', () => {
    for (const raw of [null, '', '{', 'null', '42', '"text"', 'true', '[]', '[1,2]']) {
      expect(parseStoredSettings(raw)).toEqual(DEFAULT_SETTINGS);
    }
  });

  it('returns defaults for a newer version', () => {
    const newer = { ...changed(DEFAULT_SETTINGS), version: 2 };
    expect(parseStoredSettings(JSON.stringify(newer))).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps fully valid settings', () => {
    const valid = changed(DEFAULT_SETTINGS);
    expect(parseStoredSettings(JSON.stringify(valid))).toEqual(valid);
  });

  it('salvages a partly invalid object leaf by leaf', () => {
    const raw = JSON.stringify({
      version: 1,
      extra: 'dropped',
      audio: {
        master: { volume: 150, muted: true, extra: 1 },
        music: { volume: 55.6, muted: 'yes' },
        sfx: { volume: -5 },
        ui: 'loud',
        ambient: { volume: null, muted: false },
        voice: { volume: 10, muted: false },
      },
      graphics: { quality: 'ultra', showFps: true },
      camera: { sensitivity: 0.33, invert: 1 },
    });
    expect(parseStoredSettings(raw)).toEqual({
      version: 1,
      audio: {
        master: { volume: 100, muted: true },
        music: { volume: 56, muted: false },
        sfx: { volume: 0, muted: false },
        ui: { volume: 60, muted: false },
        ambient: { volume: 50, muted: false },
      },
      graphics: { quality: 'high', showFps: true },
      camera: { sensitivity: 0.35, invert: false },
    } satisfies ClientSettings);
  });

  it('salvages when the version is missing and fills missing sections', () => {
    const raw = JSON.stringify({ graphics: { quality: 'medium' } });
    expect(parseStoredSettings(raw)).toEqual({
      ...DEFAULT_SETTINGS,
      graphics: { quality: 'medium', showFps: false },
    });
  });

  it('clamps the sensitivity to its range and rejects non-finite numbers', () => {
    const parse = (sensitivity: unknown) =>
      parseStoredSettings(JSON.stringify({ version: 1, camera: { sensitivity } })).camera
        .sensitivity;
    expect(parse(9)).toBe(3);
    expect(parse(0)).toBe(0.25);
    expect(parse('2')).toBe(1);
    // JSON cannot carry NaN/Infinity; they arrive as null.
    expect(parse(Number.NaN)).toBe(1);
  });

  it('never throws on hostile input', () => {
    for (const raw of ['{"audio":{"master":[]}}', '{"__proto__":{"x":1}}', '{"version":"2"}']) {
      expect(() => parseStoredSettings(raw)).not.toThrow();
    }
  });

  it('always returns settings that pass the Zod schema', () => {
    const inputs = [
      null,
      'not json',
      '{}',
      '{"version":0,"audio":{"master":{"volume":250.7,"muted":"yes"}}}',
      '{"audio":{"sfx":{"volume":-3}},"graphics":{"quality":"ultra","showFps":1}}',
      '{"camera":{"sensitivity":1.03,"invert":true},"extra":1}',
      '{"camera":{"sensitivity":1e9}}',
      JSON.stringify(DEFAULT_SETTINGS),
    ];
    for (const raw of inputs) {
      expect(ClientSettingsSchema.safeParse(parseStoredSettings(raw)).success).toBe(true);
    }
  });
});

describe('normalizers', () => {
  it('rounds and clamps volumes', () => {
    expect(normalizeVolume(55.4)).toBe(55);
    expect(normalizeVolume(55.5)).toBe(56);
    expect(normalizeVolume(-1)).toBe(0);
    expect(normalizeVolume(101)).toBe(100);
  });

  it('snaps the sensitivity to 0.05 without float noise', () => {
    expect(normalizeSensitivity(0.33)).toBe(0.35);
    expect(normalizeSensitivity(1.149)).toBe(1.15);
    expect(normalizeSensitivity(2.99)).toBe(3);
  });

  it('compares plain data structurally', () => {
    expect(deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true);
    expect(deepEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(deepEqual([1], { 0: 1 })).toBe(false);
    expect(deepEqual(null, {})).toBe(false);
  });
});

describe('createSettingsStore', () => {
  it('starts with defaults on empty storage and writes nothing on load', () => {
    const storage = new MemoryStorage();
    const store = createSettingsStore({ storage });
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    expect(storage.writes).toEqual([]);
  });

  it('does not overwrite settings of a newer version on load', () => {
    const storage = new MemoryStorage();
    const newer = JSON.stringify({ version: 2, future: true });
    storage.data.set(SETTINGS_STORAGE_KEY, newer);
    const store = createSettingsStore({ storage });
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    expect(storage.data.get(SETTINGS_STORAGE_KEY)).toBe(newer);
  });

  it('returns deep-frozen snapshots and never freezes the caller input', () => {
    const store = createSettingsStore({ storage: null });
    const snapshot = store.get();
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.audio.master)).toBe(true);
    expect(Object.isFrozen(snapshot.camera)).toBe(true);
    const next = changed(snapshot);
    store.set(next);
    expect(Object.isFrozen(next)).toBe(false);
    expect(store.get()).not.toBe(next);
    expect(Object.isFrozen(store.get().graphics)).toBe(true);
    expect(Object.isFrozen(DEFAULT_SETTINGS)).toBe(false);
  });

  it('persists under the versioned key and a new store reads the same settings', () => {
    const storage = new MemoryStorage();
    const store = createSettingsStore({ storage });
    store.set(changed(store.get()));
    expect(storage.writes).toHaveLength(1);
    expect(storage.writes[0]?.[0]).toBe('ronnage.settings.v1');
    const reloaded = createSettingsStore({ storage });
    expect(reloaded.get()).toEqual(changed(DEFAULT_SETTINGS));
    expect(reloaded.loaded).toEqual(changed(DEFAULT_SETTINGS));
  });

  it('uses a custom key', () => {
    const storage = new MemoryStorage();
    createSettingsStore({ storage, key: 'custom' }).set(changed(DEFAULT_SETTINGS));
    expect([...storage.data.keys()]).toEqual(['custom']);
  });

  it('rejects invalid settings and keeps the old value', () => {
    const storage = new MemoryStorage();
    const store = createSettingsStore({ storage });
    const listener = vi.fn();
    store.subscribe(listener);
    const bad = [
      { ...DEFAULT_SETTINGS, version: 2 },
      { ...DEFAULT_SETTINGS, graphics: { quality: 'ultra', showFps: false } },
      {
        ...DEFAULT_SETTINGS,
        audio: { ...DEFAULT_SETTINGS.audio, ui: { volume: 101, muted: false } },
      },
      {
        ...DEFAULT_SETTINGS,
        audio: { ...DEFAULT_SETTINGS.audio, ui: { volume: 5.5, muted: false } },
      },
      { ...DEFAULT_SETTINGS, camera: { sensitivity: 4, invert: false } },
      { ...DEFAULT_SETTINGS, extra: true },
    ];
    for (const value of bad) {
      expect(() => store.set(value as unknown as ClientSettings)).toThrow();
    }
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    expect(listener).not.toHaveBeenCalled();
    expect(storage.writes).toEqual([]);
  });

  it('notifies once per real change, not on an equal set, and unsubscribes', () => {
    const storage = new MemoryStorage();
    const store = createSettingsStore({ storage });
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    expect(listener).not.toHaveBeenCalled();

    store.set(structuredClone(DEFAULT_SETTINGS));
    expect(listener).not.toHaveBeenCalled();
    expect(storage.writes).toEqual([]);

    const next = changed(DEFAULT_SETTINGS);
    store.set(next);
    store.set(structuredClone(next));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith(store.get());

    unsubscribe();
    store.reset();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    expect(storage.writes).toHaveLength(2);
  });

  it('allows unsubscribing from inside a listener', () => {
    const store = createSettingsStore({ storage: null });
    const second = vi.fn();
    const unsubscribeFirst = store.subscribe(() => unsubscribeFirst());
    store.subscribe(second);
    store.set(changed(DEFAULT_SETTINGS));
    store.reset();
    expect(second).toHaveBeenCalledTimes(2);
  });

  it('reset goes back to defaults and persists them', () => {
    const storage = new MemoryStorage();
    const store = createSettingsStore({ storage });
    store.set(changed(DEFAULT_SETTINGS));
    store.reset();
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    expect(parseStoredSettings(storage.data.get(SETTINGS_STORAGE_KEY) ?? null)).toEqual(
      DEFAULT_SETTINGS,
    );
  });

  it('keeps `loaded` unchanged after set', () => {
    const store = createSettingsStore({ storage: new MemoryStorage() });
    const loaded = store.loaded;
    store.set(changed(DEFAULT_SETTINGS));
    expect(store.loaded).toBe(loaded);
    expect(store.loaded).toEqual(DEFAULT_SETTINGS);
    expect(Object.isFrozen(store.loaded)).toBe(true);
  });

  it('falls back to memory when getItem throws (logged once)', () => {
    const log = vi.fn();
    const storage: SettingsStorage = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: vi.fn(),
    };
    const store = createSettingsStore({ storage, log });
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    store.set(changed(DEFAULT_SETTINGS));
    expect(store.get()).toEqual(changed(DEFAULT_SETTINGS));
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]?.[1]).toBe('read');
  });

  it('keeps working in memory when setItem throws (logged once per kind)', () => {
    const log = vi.fn();
    const storage: SettingsStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    const store = createSettingsStore({ storage, log });
    const listener = vi.fn();
    store.subscribe(listener);
    store.set(changed(DEFAULT_SETTINGS));
    store.reset();
    store.set(changed(DEFAULT_SETTINGS));
    expect(listener).toHaveBeenCalledTimes(3);
    expect(store.get()).toEqual(changed(DEFAULT_SETTINGS));
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]?.[1]).toBe('write');
  });

  it('works without storage at all', () => {
    const store = createSettingsStore({ storage: null });
    store.set(changed(DEFAULT_SETTINGS));
    expect(store.get()).toEqual(changed(DEFAULT_SETTINGS));
  });
});
