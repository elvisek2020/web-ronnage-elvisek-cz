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
  loadStoredSettings,
  migrateBindingsToV3,
  parseStoredSettings,
} from './settings-store';
import { defaultBindings, type KeyActionId, type KeySlots } from '../input/keymap';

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
    camera: { sensitivity: 1.5, invert: true, autoFollow: false },
  };
}

describe('parseStoredSettings', () => {
  it('returns defaults for null, broken JSON, non-objects and arrays', () => {
    for (const raw of [null, '', '{', 'null', '42', '"text"', 'true', '[]', '[1,2]']) {
      expect(parseStoredSettings(raw)).toEqual(DEFAULT_SETTINGS);
    }
  });

  it('returns defaults for a newer version', () => {
    const newer = { ...changed(DEFAULT_SETTINGS), version: 4 };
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
      version: 3,
      audio: {
        master: { volume: 100, muted: true },
        music: { volume: 56, muted: false },
        sfx: { volume: 0, muted: false },
        ui: { volume: 60, muted: false },
        ambient: { volume: 50, muted: false },
      },
      graphics: { quality: 'high', showFps: true },
      camera: { sensitivity: 0.35, invert: false, autoFollow: true },
      // M4.5: a v1 record gets the defaults of the v2 sections.
      controls: DEFAULT_SETTINGS.controls,
      interface: DEFAULT_SETTINGS.interface,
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
    const newer = JSON.stringify({ version: 4, future: true });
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
      { ...DEFAULT_SETTINGS, version: 4 },
      { ...DEFAULT_SETTINGS, graphics: { quality: 'ultra', showFps: false } },
      {
        ...DEFAULT_SETTINGS,
        audio: { ...DEFAULT_SETTINGS.audio, ui: { volume: 101, muted: false } },
      },
      {
        ...DEFAULT_SETTINGS,
        audio: { ...DEFAULT_SETTINGS.audio, ui: { volume: 5.5, muted: false } },
      },
      { ...DEFAULT_SETTINGS, camera: { sensitivity: 4, invert: false, autoFollow: true } },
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

describe('settings v2 → v3 key migration (M4.6)', () => {
  /** v2 default bindings (M4.5): no move actions, stop on S, camera Q/E without arrows. */
  function v2Bindings(): Record<string, KeySlots> {
    const bindings: Record<string, KeySlots> = { ...defaultBindings() };
    for (const id of ['move_forward', 'move_back', 'move_left', 'move_right']) delete bindings[id];
    bindings.stop = ['KeyS', null];
    bindings.camera_left = ['KeyQ', null];
    bindings.camera_right = ['KeyE', null];
    return bindings;
  }
  const v2Record = (bindings: Record<string, KeySlots>, version: number | null = 2) =>
    JSON.stringify({
      ...(version === null ? {} : { version }),
      controls: { bindings, alwaysRun: true },
    });

  it('moves stop from S to X and gives the move actions W/S/A/D', () => {
    const { settings, migration } = loadStoredSettings(v2Record(v2Bindings()));
    expect(migration.stopMoved).toBe(true);
    expect(settings.controls.bindings).toEqual(defaultBindings());
    expect(settings.controls.alwaysRun).toBe(true);
  });

  it('keeps a custom stop and leaves a move slot empty when its key is taken', () => {
    const bindings = v2Bindings();
    bindings.stop = ['KeyB', null];
    bindings.map = ['KeyW', null];
    const { settings, migration } = loadStoredSettings(v2Record(bindings));
    expect(migration.stopMoved).toBe(false);
    expect(settings.controls.bindings.stop).toEqual(['KeyB', null]);
    expect(settings.controls.bindings.map).toEqual(['KeyW', null]);
    expect(settings.controls.bindings.move_forward).toEqual([null, null]);
    expect(settings.controls.bindings.move_back).toEqual(['KeyS', null]);
    expect(settings.controls.bindings.move_left).toEqual(['KeyA', null]);
  });

  it('a custom stop on another key keeps S for walking back free only if unused', () => {
    const bindings = v2Bindings();
    bindings.stop = ['KeyS', 'KeyB'];
    const { settings } = loadStoredSettings(v2Record(bindings));
    expect(settings.controls.bindings.stop).toEqual(['KeyS', 'KeyB']);
    expect(settings.controls.bindings.move_back).toEqual([null, null]);
  });

  it('stop on its v2 default stays empty when X is taken by another action', () => {
    const bindings = v2Bindings();
    bindings.attack = ['KeyX', null];
    const { settings, migration } = loadStoredSettings(v2Record(bindings));
    expect(migration.stopMoved).toBe(false);
    expect(settings.controls.bindings.stop).toEqual([null, null]);
    expect(settings.controls.bindings.move_back).toEqual(['KeyS', null]);
  });

  it('adds the arrow keys to the camera rotation only when free and still on v2 defaults', () => {
    const bindings = v2Bindings();
    bindings.camera_right = ['KeyE', 'KeyG'];
    bindings.minimap_zoom_in = ['ArrowLeft', null];
    const { settings } = loadStoredSettings(v2Record(bindings));
    expect(settings.controls.bindings.camera_left).toEqual(['KeyQ', null]);
    expect(settings.controls.bindings.camera_right).toEqual(['KeyE', 'KeyG']);
  });

  it('a record without a version counts as old; a v1 record without controls gets v3 defaults', () => {
    expect(loadStoredSettings(v2Record(v2Bindings(), null)).migration.stopMoved).toBe(true);
    const v1 = loadStoredSettings(JSON.stringify({ version: 1, graphics: { quality: 'low' } }));
    expect(v1.migration.stopMoved).toBe(false);
    expect(v1.settings.controls.bindings).toEqual(defaultBindings());
  });

  it('a v3 record is not migrated (S on stop is a deliberate choice then)', () => {
    const bindings = { ...defaultBindings(), stop: ['KeyS', null] as KeySlots };
    const { settings, migration } = loadStoredSettings(
      JSON.stringify({ ...DEFAULT_SETTINGS, controls: { bindings, alwaysRun: false } }),
    );
    expect(migration.stopMoved).toBe(false);
    expect(settings.controls.bindings.stop).toEqual(['KeyS', null]);
  });

  it('migrateBindingsToV3 never creates a conflict', () => {
    const bindings = { ...defaultBindings() } as Record<KeyActionId, KeySlots>;
    bindings.stop = ['KeyS', null];
    bindings.tab_target = ['KeyD', 'KeyA'];
    const stored: Record<string, unknown> = {
      stop: bindings.stop,
      tab_target: bindings.tab_target,
    };
    expect(migrateBindingsToV3(bindings, stored)).toBe(true);
    const codes = Object.values(bindings)
      .flat()
      .filter((code): code is string => code !== null);
    expect(new Set(codes).size).toBe(codes.length);
    expect(bindings.move_left).toEqual([null, null]);
    expect(bindings.move_right).toEqual([null, null]);
  });

  it('the store exposes the migration and writes the migrated record once', () => {
    const storage = new MemoryStorage();
    storage.data.set(SETTINGS_STORAGE_KEY, v2Record(v2Bindings()));
    const store = createSettingsStore({ storage });
    expect(store.migration.stopMoved).toBe(true);
    expect(storage.writes).toHaveLength(1);
    const reloaded = createSettingsStore({ storage });
    expect(reloaded.migration.stopMoved).toBe(false);
    expect(reloaded.get().controls.bindings.stop).toEqual(['KeyX', null]);
    expect(storage.writes).toHaveLength(1);
  });
});
