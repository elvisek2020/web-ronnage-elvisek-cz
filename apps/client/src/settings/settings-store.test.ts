import { describe, expect, it, vi } from 'vitest';
import {
  ClientSettingsSchema,
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  type ClientSettings,
  type SettingsStorage,
  type SettingsStore,
} from './index';
import {
  createSettingsStore,
  deepEqual,
  normalizeSensitivity,
  normalizeVolume,
  loadStoredSettings,
  migrateBindingsToV3,
  migrateBindingsToV4,
  migrateBindingsToV5,
  migrateBindingsToV6,
  migrateChatToggleBinding,
  migrateM410ToV6,
  parseStoredSettings,
  bindingsFrom,
  giveAttackItsKey,
} from './settings-store';
import { SETTINGS_VERSION } from './settings-schema';
import {
  V6_KEY_ACTIONS,
  defaultBindings,
  m416Bindings,
  findConflicts,
  keySet,
  KEYS_NOTICE_CHANGES,
  type KeyActionId,
  type KeySlots,
} from '../input/keymap';

/** M4.16: what the migration to v7 changes for a player with untouched defaults. */
/** Of a player with the old defaults: the attack had a key (`attack`, not `attack_key`). */
const ALL_CHANGES = KEYS_NOTICE_CHANGES.filter((change) => change !== 'attack_key');

/** What untouched older keys become: the first v7 set, then the attack on E (M4.18). */
function migratedBindings(): Record<KeyActionId, KeySlots> {
  const bindings = m416Bindings();
  giveAttackItsKey(bindings);
  return bindings;
}
/** The same for a record that knows nothing of the pages of the bar (R2.1): Shift is free by then. */
const migratedWithPage = (): Record<KeyActionId, KeySlots> => ({
  ...migratedBindings(),
  hotbar_page: ['ShiftLeft', 'ShiftRight'],
});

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
    graphics: { quality: 'low', saveBattery: false },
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
    const newer = { ...changed(DEFAULT_SETTINGS), version: SETTINGS_VERSION + 1 };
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
        drums: { volume: 10, muted: false },
      },
      graphics: { quality: 'ultra', showFps: true },
      camera: { sensitivity: 0.33, invert: 1 },
    });
    expect(parseStoredSettings(raw)).toEqual({
      version: SETTINGS_VERSION,
      audio: {
        master: { volume: 100, muted: true },
        music: { volume: 56, muted: false },
        sfx: { volume: 0, muted: false },
        ui: { volume: 60, muted: false },
        ambient: { volume: 50, muted: false },
        voice: { volume: 85, muted: false },
      },
      graphics: { quality: 'high', saveBattery: false },
      camera: { sensitivity: 0.35, invert: false, autoFollow: true },
      // M4.5: a v1 record gets the defaults of the v2 sections.
      controls: {
        ...DEFAULT_SETTINGS.controls,
        bindings: migratedWithPage(),
        keysNotice: ALL_CHANGES,
      }, // M4.16: an older record
      // M4.16: the FPS counter was on, so the monitor is.
      interface: { ...DEFAULT_SETTINGS.interface, monitor: true },
    } satisfies ClientSettings);
  });

  it('gives a record from before M6.5 the voices and the shown helmet, and keeps the rest', () => {
    const { voice: _voice, ...audio } = changed(DEFAULT_SETTINGS).audio;
    const { hideHead: _hideHead, ...rest } = DEFAULT_SETTINGS.interface;
    const parsed = parseStoredSettings(
      JSON.stringify({ ...DEFAULT_SETTINGS, audio, interface: rest }),
    );
    expect(parsed.audio).toEqual({ ...audio, voice: { volume: 85, muted: false } });
    expect(parsed.interface).toEqual({ ...rest, hideHead: false });
    const hidden = { ...DEFAULT_SETTINGS, interface: { ...rest, hideHead: true } };
    expect(parseStoredSettings(JSON.stringify(hidden)).interface.hideHead).toBe(true);
  });

  it('gives a record from before it the switch for the next attacker, on, and keeps the rest', () => {
    const { nextAttacker: _next, ...controls } = { ...DEFAULT_SETTINGS.controls, autoLoot: false };
    const load = (record: object) =>
      parseStoredSettings(JSON.stringify({ ...DEFAULT_SETTINGS, controls: record })).controls;
    expect(load(controls)).toEqual({ ...controls, nextAttacker: true });
    expect(load({ ...controls, nextAttacker: false }).nextAttacker).toBe(false);
    expect(load({ ...controls, nextAttacker: 'no' }).nextAttacker).toBe(true);
  });

  it('salvages when the version is missing and fills missing sections', () => {
    const raw = JSON.stringify({ graphics: { quality: 'medium' } });
    expect(parseStoredSettings(raw)).toEqual({
      ...DEFAULT_SETTINGS,
      graphics: { quality: 'medium', saveBattery: false },
      controls: {
        ...DEFAULT_SETTINGS.controls,
        bindings: migratedWithPage(),
        keysNotice: ALL_CHANGES,
      },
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

  it('loads a record with the location switch of M4.18, which is gone', () => {
    const stored = structuredClone(DEFAULT_SETTINGS);
    stored.audio.master.volume = 35;
    stored.interface.uiScale = 1.2;
    const raw = JSON.stringify({
      ...stored,
      interface: { ...stored.interface, showLocation: true },
    });
    expect(parseStoredSettings(raw)).toEqual(stored);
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
    const newer = JSON.stringify({ version: SETTINGS_VERSION + 1, future: true });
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
      { ...DEFAULT_SETTINGS, version: SETTINGS_VERSION + 1 },
      { ...DEFAULT_SETTINGS, graphics: { quality: 'ultra' } },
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

  it('an iPad starts on its own first quality, and another setting stores that one', () => {
    const storage = new MemoryStorage();
    const store = createSettingsStore({ storage, firstQuality: 'medium' });
    expect(store.get()).toEqual({
      ...DEFAULT_SETTINGS,
      graphics: { quality: 'medium', saveBattery: false },
    });
    expect(storage.writes).toEqual([]);
    store.set({ ...store.get(), interface: { ...store.get().interface, showCompass: false } });
    const raw = storage.data.get(SETTINGS_STORAGE_KEY) ?? null;
    expect(parseStoredSettings(raw).graphics.quality).toBe('medium');
    store.set({ ...store.get(), graphics: { quality: 'high', saveBattery: false } });
    expect(createSettingsStore({ storage, firstQuality: 'medium' }).get().graphics.quality).toBe(
      'high',
    );
    store.reset();
    expect(store.get().graphics.quality).toBe('medium');
  });

  it('a record without a readable quality, also from another tab, falls back to the first one', () => {
    const storage = new MemoryStorage();
    const record = { version: SETTINGS_VERSION, graphics: { quality: 'ultra' } };
    storage.data.set(SETTINGS_STORAGE_KEY, JSON.stringify(record));
    const store = createSettingsStore({ storage, firstQuality: 'medium' });
    expect(store.get().graphics.quality).toBe('medium');
    storage.data.set(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ ...record, interface: { showCompass: false } }),
    );
    store.reread();
    expect(store.get()).toMatchObject({
      graphics: { quality: 'medium', saveBattery: false },
      interface: { showCompass: false },
    });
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
    const bindings: Record<string, KeySlots> = { ...m416Bindings() };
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
    expect(settings.controls.bindings).toEqual(migratedBindings());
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
    expect(v1.settings.controls.bindings).toEqual(migratedWithPage());
  });

  it('a v3 record is not migrated (S on stop is a deliberate choice then)', () => {
    const bindings = { ...m416Bindings(), stop: ['KeyS', null] as KeySlots };
    const { settings, migration } = loadStoredSettings(
      JSON.stringify({ ...DEFAULT_SETTINGS, controls: { bindings, alwaysRun: false } }),
    );
    expect(migration.stopMoved).toBe(false);
    expect(settings.controls.bindings.stop).toEqual(['KeyS', null]);
  });

  it('migrateBindingsToV3 never creates a conflict', () => {
    const bindings = { ...m416Bindings() } as Record<KeyActionId, KeySlots>;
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

describe('settings v3 → v4 migration (M4.8)', () => {
  /** v3 default bindings (M4.6/M4.7): everything but the new `sit` action. */
  function v3Bindings(): Record<string, KeySlots> {
    const bindings: Record<string, KeySlots> = { ...m416Bindings() };
    delete bindings.sit;
    delete bindings.chat_toggle;
    delete bindings.pickup;
    delete bindings.inventory;
    return bindings;
  }
  const record = (bindings: Record<string, KeySlots>, version: number, extra = {}) =>
    JSON.stringify({
      ...DEFAULT_SETTINGS,
      version,
      controls: { bindings, alwaysRun: true, ...extra },
    });

  it('gives sit V and clickAttack the default when V is free', () => {
    const { settings } = loadStoredSettings(record(v3Bindings(), 3));
    expect(settings.version).toBe(SETTINGS_VERSION);
    expect(settings.controls.bindings.sit).toEqual(['KeyV', null]);
    expect(settings.controls.bindings).toEqual(migratedBindings());
    expect(settings.controls.clickAttack).toBe('instant');
    expect(settings.controls.alwaysRun).toBe(true);
  });

  it('leaves sit empty when another action already uses V (no conflict)', () => {
    const bindings = v3Bindings();
    bindings.attack = ['KeyV', null];
    const { settings } = loadStoredSettings(record(bindings, 3));
    expect(settings.controls.bindings.attack).toEqual(['KeyV', null]);
    expect(settings.controls.bindings.sit).toEqual([null, null]);
  });

  it('keeps a v4 record untouched (an empty sit is a deliberate choice then)', () => {
    const bindings = { ...m416Bindings(), sit: [null, 'KeyB'] as KeySlots };
    const { settings } = loadStoredSettings(record(bindings, 4, { clickAttack: 'second_click' }));
    expect(settings.controls.bindings.sit).toEqual([null, 'KeyB']);
    expect(settings.controls.clickAttack).toBe('second_click');
  });

  it('an invalid clickAttack falls back to instant', () => {
    const { settings } = loadStoredSettings(record(v3Bindings(), 3, { clickAttack: 'never' }));
    expect(settings.controls.clickAttack).toBe('instant');
  });

  it('a newer record gives defaults', () => {
    expect(parseStoredSettings(record(v3Bindings(), SETTINGS_VERSION + 1))).toEqual(
      DEFAULT_SETTINGS,
    );
  });

  it('a v2 record runs the v3 migration first, then v4', () => {
    const bindings: Record<string, KeySlots> = { ...v3Bindings() };
    for (const id of ['move_forward', 'move_back', 'move_left', 'move_right']) delete bindings[id];
    bindings.stop = ['KeyS', null];
    bindings.camera_left = ['KeyQ', null];
    bindings.camera_right = ['KeyE', null];
    const { settings, migration } = loadStoredSettings(record(bindings, 2));
    expect(migration.stopMoved).toBe(true);
    expect(settings.controls.bindings).toEqual(migratedBindings());
  });

  it('a v2 record with V on a game action keeps it there and sit stays empty', () => {
    const bindings: Record<string, KeySlots> = { ...v3Bindings() };
    for (const id of ['move_forward', 'move_back', 'move_left', 'move_right']) delete bindings[id];
    bindings.map = ['KeyV', null];
    const { settings } = loadStoredSettings(record(bindings, 2));
    expect(settings.controls.bindings.map).toEqual(['KeyV', null]);
    expect(settings.controls.bindings.sit).toEqual([null, null]);
    expect(settings.controls.bindings.move_forward).toEqual(['KeyW', null]);
  });

  it('migrateBindingsToV4 never overrides a stored sit entry', () => {
    const bindings = { ...m416Bindings(), sit: [null, null] as KeySlots };
    expect(migrateBindingsToV4(bindings, { sit: [null, null] })).toBe(false);
    expect(bindings.sit).toEqual([null, null]);
    const fresh = { ...m416Bindings(), sit: [null, null] as KeySlots };
    expect(migrateBindingsToV4(fresh, {})).toBe(true);
    expect(fresh.sit).toEqual(['KeyV', null]);
  });

  it('M6.1: a stored record without quest_journal gets J only when J is free (still v6)', () => {
    const bindings: Record<string, KeySlots> = { ...m416Bindings() };
    delete bindings.quest_journal;
    const free = loadStoredSettings(record({ ...bindings }, 6)).settings;
    expect(free.version).toBe(SETTINGS_VERSION);
    expect(free.controls.bindings.quest_journal).toEqual(['KeyJ', null]);
    const taken = loadStoredSettings(record({ ...bindings, map: ['KeyJ', null] }, 6)).settings;
    expect(taken.controls.bindings.map).toEqual(['KeyJ', null]);
    expect(taken.controls.bindings.quest_journal).toEqual([null, null]);
  });

  it('M4.8.1: a v4 record without chat_toggle gets H when H is free', () => {
    const bindings: Record<string, KeySlots> = { ...m416Bindings() };
    delete bindings.chat_toggle;
    const { settings } = loadStoredSettings(record(bindings, 4));
    expect(settings.controls.bindings.chat_toggle).toEqual(['KeyH', null]);
    expect(settings.controls.bindings).toEqual(migratedBindings());
  });

  it('M4.8.1: H already on another action keeps it there and chat_toggle stays empty', () => {
    const bindings: Record<string, KeySlots> = { ...m416Bindings() };
    delete bindings.chat_toggle;
    bindings.map = ['KeyH', null];
    const { settings } = loadStoredSettings(record(bindings, 4));
    expect(settings.controls.bindings.map).toEqual(['KeyH', null]);
    expect(settings.controls.bindings.chat_toggle).toEqual([null, null]);
    const fromV3 = v3Bindings();
    fromV3.character = ['KeyH', null];
    const migrated = loadStoredSettings(record(fromV3, 3)).settings.controls.bindings;
    expect(migrated.character).toEqual(['KeyH', null]);
    expect(migrated.chat_toggle).toEqual([null, null]);
    expect(migrated.sit).toEqual(['KeyV', null]);
  });

  it('M5: a record without pickup / inventory gets G and I when they are free', () => {
    const bindings: Record<string, KeySlots> = { ...m416Bindings() };
    delete bindings.pickup;
    delete bindings.inventory;
    const { settings } = loadStoredSettings(record(bindings, 4));
    expect(settings.controls.bindings.pickup).toEqual(['KeyF', 'Space']); // M4.16: G, moved by v7
    expect(settings.controls.bindings.inventory).toEqual(['KeyI', 'KeyB']);
    expect(settings.controls.bindings).toEqual(migratedBindings());
  });

  it('M5: G or I already on another action stays there and the new action stays empty', () => {
    const bindings: Record<string, KeySlots> = { ...m416Bindings() };
    delete bindings.pickup;
    delete bindings.inventory;
    delete bindings.chat_toggle;
    bindings.map = ['KeyG', null];
    bindings.character = ['KeyI', 'KeyC'];
    const migrated = loadStoredSettings(record(bindings, 4)).settings.controls.bindings;
    expect(migrated.map).toEqual(['KeyG', null]);
    expect(migrated.character).toEqual(['KeyI', 'KeyC']);
    expect(migrated.pickup).toEqual([null, null]);
    expect(migrated.inventory).toEqual([null, null]);
    expect(migrated.chat_toggle).toEqual(['KeyH', null]);
    // A stored entry (even empty) is a deliberate choice and is kept.
    const kept = loadStoredSettings(record({ ...m416Bindings(), pickup: [null, null] }, 4)).settings
      .controls.bindings;
    expect(kept.pickup).toEqual([null, null]);
  });

  it('migrateChatToggleBinding never overrides a stored chat_toggle entry', () => {
    const bindings = { ...m416Bindings(), chat_toggle: [null, null] as KeySlots };
    expect(migrateChatToggleBinding(bindings, { chat_toggle: [null, null] })).toBe(false);
    expect(bindings.chat_toggle).toEqual([null, null]);
    const fresh = { ...m416Bindings(), chat_toggle: [null, null] as KeySlots };
    expect(migrateChatToggleBinding(fresh, {})).toBe(true);
    expect(fresh.chat_toggle).toEqual(['KeyH', null]);
  });
});

describe('settings v4 → v5 migration (M7)', () => {
  const V5_ACTIONS = [
    'hotbar_1',
    'hotbar_2',
    'hotbar_3',
    'hotbar_4',
    'hotbar_5',
    'target_attacker',
    'skill_book',
  ] as const;
  /** v4 default bindings: everything but the M7 (and M4.9) actions. */
  function v4Bindings(): Record<string, KeySlots> {
    const bindings: Record<string, KeySlots> = { ...m416Bindings() };
    for (const id of [...V5_ACTIONS, ...V6_KEY_ACTIONS]) delete bindings[id];
    return bindings;
  }
  const record = (bindings: Record<string, KeySlots>, version = 4) =>
    JSON.stringify({ ...DEFAULT_SETTINGS, version, controls: { bindings, alwaysRun: false } });

  it('gives the hotbar keys 1–5, T and K when they are free', () => {
    const { settings } = loadStoredSettings(record(v4Bindings()));
    expect(settings.version).toBe(SETTINGS_VERSION);
    expect(settings.controls.bindings).toEqual(migratedBindings());
    expect(settings.controls.bindings.hotbar_1).toEqual(['Digit1', null]);
    expect(settings.controls.bindings.hotbar_5).toEqual(['Digit5', null]);
    expect(settings.controls.bindings.target_attacker).toEqual(['KeyT', null]);
    expect(settings.controls.bindings.skill_book).toEqual(['KeyK', null]);
  });

  it('keeps keys of other actions: the new action stays empty (no conflict)', () => {
    const bindings = v4Bindings();
    bindings.map = ['Digit3', 'KeyK'];
    bindings.character = ['KeyT', null];
    const { settings } = loadStoredSettings(record(bindings));
    const migrated = settings.controls.bindings;
    expect(migrated.map).toEqual(['Digit3', 'KeyK']);
    expect(migrated.character).toEqual(['KeyT', null]);
    expect(migrated.hotbar_3).toEqual([null, null]);
    expect(migrated.target_attacker).toEqual([null, null]);
    expect(migrated.skill_book).toEqual([null, null]);
    expect(migrated.hotbar_2).toEqual(['Digit2', null]);
  });

  it('V (sit) keeps its own action', () => {
    const { settings } = loadStoredSettings(record(v4Bindings()));
    expect(settings.controls.bindings.attack).toEqual(['KeyE', null]); // M4.16 took F, M4.18 gave E
    expect(settings.controls.bindings.sit).toEqual(['KeyV', null]);
  });

  it('a v3 record runs every migration (sit V, chat H, hotbar 1–5, T, K)', () => {
    const bindings = v4Bindings();
    delete bindings.sit;
    delete bindings.chat_toggle;
    const { settings } = loadStoredSettings(record(bindings, 3));
    expect(settings.controls.bindings).toEqual(migratedBindings());
  });

  it('one v4 → v5 migration carries both M5 (G, I) and M7 (1–5, T, K) actions', () => {
    // A real v4 record has neither the M5 nor the M7 actions: both arrive in the single v5 bump.
    const bindings = v4Bindings();
    delete bindings.pickup;
    delete bindings.inventory;
    const { settings } = loadStoredSettings(record(bindings));
    expect(settings.version).toBe(SETTINGS_VERSION);
    expect(settings.controls.bindings.pickup).toEqual(['KeyF', 'Space']); // M4.16: G, moved by v7
    expect(settings.controls.bindings.inventory).toEqual(['KeyI', 'KeyB']);
    expect(settings.controls.bindings.hotbar_1).toEqual(['Digit1', null]);
    expect(settings.controls.bindings.skill_book).toEqual(['KeyK', null]);
    expect(settings.controls.bindings).toEqual(migratedBindings());
    // A key already used in the v4 record wins over both milestones' defaults.
    const taken = v4Bindings();
    delete taken.pickup;
    delete taken.inventory;
    taken.map = ['KeyG', 'Digit1'];
    const migrated = loadStoredSettings(record(taken)).settings.controls.bindings;
    expect(migrated.map).toEqual(['KeyG', 'Digit1']);
    expect(migrated.pickup).toEqual([null, null]);
    expect(migrated.hotbar_1).toEqual([null, null]);
    expect(migrated.inventory).toEqual(['KeyI', 'KeyB']);
  });

  it('keeps a v5 record untouched (an empty slot is a deliberate choice then)', () => {
    const bindings = { ...m416Bindings(), hotbar_1: [null, null] as KeySlots };
    const { settings } = loadStoredSettings(record(bindings, 5));
    expect(settings.controls.bindings.hotbar_1).toEqual([null, null]);
  });

  it('migrateBindingsToV5 never overrides a stored entry and reports what it assigned', () => {
    const bindings = m416Bindings();
    for (const id of V5_ACTIONS) bindings[id] = [null, null];
    bindings.stop = ['KeyK', null];
    const assigned = migrateBindingsToV5(bindings, { hotbar_1: [null, null] });
    expect(assigned).toEqual(['hotbar_2', 'hotbar_3', 'hotbar_4', 'hotbar_5', 'target_attacker']);
    expect(bindings.hotbar_1).toEqual([null, null]);
    expect(bindings.skill_book).toEqual([null, null]);
  });
});

describe('settings v5 → v6 migration (M4.9)', () => {
  /** v5 default bindings: everything but the M4.9 hotbar slots 6–10. */
  function v5Bindings(): Record<string, KeySlots> {
    const bindings: Record<string, KeySlots> = { ...m416Bindings() };
    for (const id of V6_KEY_ACTIONS) delete bindings[id];
    return bindings;
  }
  const record = (bindings: Record<string, KeySlots>, version = 5) =>
    JSON.stringify({ ...DEFAULT_SETTINGS, version, controls: { bindings, alwaysRun: false } });

  it('adds exactly the hotbar slots 6–10', () => {
    expect(SETTINGS_VERSION).toBe(8);
    expect(V6_KEY_ACTIONS).toEqual(['hotbar_6', 'hotbar_7', 'hotbar_8', 'hotbar_9', 'hotbar_10']);
  });

  it('gives slots 6–10 the keys 6–9 and 0 when they are free', () => {
    const { settings } = loadStoredSettings(record(v5Bindings()));
    expect(settings.version).toBe(SETTINGS_VERSION);
    expect(settings.controls.bindings).toEqual(migratedBindings());
    expect(settings.controls.bindings.hotbar_6).toEqual(['Digit6', null]);
    expect(settings.controls.bindings.hotbar_9).toEqual(['Digit9', null]);
    expect(settings.controls.bindings.hotbar_10).toEqual(['Digit0', null]);
    // The M7 slots stay where they were.
    expect(settings.controls.bindings.hotbar_1).toEqual(['Digit1', null]);
    expect(settings.controls.bindings.hotbar_5).toEqual(['Digit5', null]);
  });

  it('leaves a slot empty when another action already uses its key (no conflict)', () => {
    const bindings = v5Bindings();
    bindings.map = ['KeyM', 'Digit7'];
    bindings.inventory = ['Digit0', null];
    const migrated = loadStoredSettings(record(bindings)).settings.controls.bindings;
    expect(migrated.map).toEqual(['KeyM', 'Digit7']);
    expect(migrated.inventory).toEqual(['Digit0', null]);
    expect(migrated.hotbar_7).toEqual([null, null]);
    expect(migrated.hotbar_10).toEqual([null, null]);
    expect(migrated.hotbar_6).toEqual(['Digit6', null]);
    expect(migrated.hotbar_8).toEqual(['Digit8', null]);
    expect(migrated.hotbar_9).toEqual(['Digit9', null]);
  });

  it('a key moved onto an M7 slot also blocks the new slot (hotbar_1 on 6)', () => {
    const bindings = v5Bindings();
    bindings.hotbar_1 = ['Digit6', null];
    const migrated = loadStoredSettings(record(bindings)).settings.controls.bindings;
    expect(migrated.hotbar_1).toEqual(['Digit6', null]);
    expect(migrated.hotbar_6).toEqual([null, null]);
  });

  it('a v4 record runs every step (v5: 1–5, T, K; v6: 6–9, 0)', () => {
    const bindings: Record<string, KeySlots> = { ...m416Bindings() };
    for (const id of [
      'hotbar_1',
      'hotbar_2',
      'hotbar_3',
      'hotbar_4',
      'hotbar_5',
      'target_attacker',
      'skill_book',
      ...V6_KEY_ACTIONS,
    ]) {
      delete bindings[id];
    }
    const { settings } = loadStoredSettings(record(bindings, 4));
    expect(settings.version).toBe(SETTINGS_VERSION);
    expect(settings.controls.bindings).toEqual(migratedBindings());
    // A key taken in the v4 record blocks the v6 slot as well as the v5 ones.
    bindings.camera_left = ['KeyQ', 'Digit9'];
    bindings.character = ['Digit2', null];
    const taken = loadStoredSettings(record(bindings, 4)).settings.controls.bindings;
    expect(taken.hotbar_9).toEqual([null, null]);
    expect(taken.hotbar_2).toEqual([null, null]);
    expect(taken.hotbar_10).toEqual(['Digit0', null]);
  });

  it('a v3 record runs the v4, v5 and v6 steps too', () => {
    const bindings = v5Bindings();
    delete bindings.sit;
    const { settings } = loadStoredSettings(record(bindings, 3));
    expect(settings.controls.bindings).toEqual(migratedBindings());
  });

  it('keeps a v6 record untouched (an empty slot is a deliberate choice then)', () => {
    const bindings = { ...m416Bindings(), hotbar_10: [null, null] as KeySlots };
    const { settings } = loadStoredSettings(record(bindings, 6));
    expect(settings.controls.bindings.hotbar_10).toEqual([null, null]);
  });

  it('a record of a newer version gives defaults', () => {
    const changedKeys = { ...m416Bindings(), hotbar_6: ['KeyP', null] as KeySlots };
    expect(parseStoredSettings(record(changedKeys, SETTINGS_VERSION + 1))).toEqual(
      DEFAULT_SETTINGS,
    );
  });

  it('migrateBindingsToV6 never overrides a stored entry and reports what it assigned', () => {
    const bindings = m416Bindings();
    for (const id of V6_KEY_ACTIONS) bindings[id] = [null, null];
    bindings.stop = ['Digit8', null];
    const assigned = migrateBindingsToV6(bindings, { hotbar_6: [null, null] });
    expect(assigned).toEqual(['hotbar_7', 'hotbar_9', 'hotbar_10']);
    expect(bindings.hotbar_6).toEqual([null, null]);
    expect(bindings.hotbar_8).toEqual([null, null]);
  });
});

describe('settings v6 (M4.10: autoLoot, admin_menu)', () => {
  function v5Bindings(): Record<string, KeySlots> {
    const bindings: Record<string, KeySlots> = { ...m416Bindings() };
    delete bindings.admin_menu;
    return bindings;
  }
  const record = (bindings: Record<string, KeySlots>, controls: Record<string, unknown> = {}) =>
    JSON.stringify({
      ...DEFAULT_SETTINGS,
      version: 5,
      controls: { bindings, alwaysRun: false, clickAttack: 'second_click', ...controls },
    });

  it('a v5 record gets autoLoot on and admin_menu F10 when F10 is free', () => {
    const { settings } = loadStoredSettings(record(v5Bindings()));
    expect(settings.version).toBe(SETTINGS_VERSION);
    expect(settings.controls.autoLoot).toBe(true);
    expect(settings.controls.bindings.admin_menu).toEqual(['F10', null]);
    expect(settings.controls.bindings).toEqual(migratedBindings());
    // Everything else of the v5 record is kept.
    expect(settings.controls.clickAttack).toBe('second_click');
  });

  it('F10 used by another action: admin_menu stays empty (no conflict)', () => {
    const bindings = v5Bindings();
    bindings.map = ['KeyM', 'F10'];
    const migrated = loadStoredSettings(record(bindings)).settings.controls.bindings;
    expect(migrated.map).toEqual(['KeyM', 'F10']);
    expect(migrated.admin_menu).toEqual([null, null]);
  });

  it('keeps a stored autoLoot and a stored admin_menu entry', () => {
    const stored = { ...m416Bindings(), admin_menu: ['F9', null] as KeySlots };
    const raw = JSON.stringify({
      ...DEFAULT_SETTINGS,
      version: 6,
      controls: { ...DEFAULT_SETTINGS.controls, bindings: stored, autoLoot: false },
    });
    const { settings } = loadStoredSettings(raw);
    expect(settings.controls.autoLoot).toBe(false);
    expect(settings.controls.bindings.admin_menu).toEqual(['F9', null]);
  });

  it('an invalid autoLoot falls back to the default (on)', () => {
    const { settings } = loadStoredSettings(record(v5Bindings(), { autoLoot: 'yes' }));
    expect(settings.controls.autoLoot).toBe(true);
  });

  it('migrateM410ToV6 is a separate step: assigns F10 only to a missing entry', () => {
    const bindings = m416Bindings();
    bindings.admin_menu = [null, null];
    expect(migrateM410ToV6(bindings, {}, {})).toEqual({ autoLoot: true, adminMenuBound: true });
    expect(bindings.admin_menu).toEqual(['F10', null]);
    const kept = m416Bindings();
    kept.admin_menu = [null, null];
    expect(migrateM410ToV6(kept, { admin_menu: [null, null] }, { autoLoot: false })).toEqual({
      autoLoot: false,
      adminMenuBound: false,
    });
    expect(kept.admin_menu).toEqual([null, null]);
  });
});

describe('interface.showStatus inside v6 (M4.11)', () => {
  const v6Record = (iface: Record<string, unknown>) =>
    JSON.stringify({ ...DEFAULT_SETTINGS, interface: iface });

  it('defaults to shown and is valid in the schema', () => {
    expect(SETTINGS_VERSION).toBe(8);
    expect(DEFAULT_SETTINGS.interface.showStatus).toBe(true);
    expect(ClientSettingsSchema.safeParse(DEFAULT_SETTINGS).success).toBe(true);
  });

  it('a stored v6 record without the field loads with true and keeps everything else', () => {
    const { showStatus: _omitted, ...withoutField } = DEFAULT_SETTINGS.interface;
    const iface = { ...withoutField, showMinimap: false, uiScale: 1.2 };
    const settings = parseStoredSettings(v6Record(iface));
    expect(settings.version).toBe(SETTINGS_VERSION);
    expect(settings.interface.showStatus).toBe(true);
    expect(settings.interface.showMinimap).toBe(false);
    expect(settings.interface.uiScale).toBe(1.2);
  });

  it('keeps a stored false', () => {
    const settings = parseStoredSettings(
      v6Record({ ...DEFAULT_SETTINGS.interface, showStatus: false }),
    );
    expect(settings.interface.showStatus).toBe(false);
  });

  it('garbage falls back to true without touching the other fields', () => {
    for (const garbage of ['no', 0, 1, null, {}, []]) {
      const settings = parseStoredSettings(
        v6Record({ ...DEFAULT_SETTINGS.interface, showStatus: garbage, showCompass: false }),
      );
      expect(settings.interface.showStatus, JSON.stringify(garbage)).toBe(true);
      expect(settings.interface.showCompass).toBe(false);
    }
  });

  it('an older (v5) record gets the default too', () => {
    const { showStatus: _omitted, ...withoutField } = DEFAULT_SETTINGS.interface;
    const settings = parseStoredSettings(
      JSON.stringify({ ...DEFAULT_SETTINGS, version: 5, interface: withoutField }),
    );
    expect(settings.interface.showStatus).toBe(true);
  });

  it('the store persists a change of the field', () => {
    const storage = new MemoryStorage();
    const store = createSettingsStore({ storage });
    store.set({ ...store.get(), interface: { ...store.get().interface, showStatus: false } });
    const reloaded = createSettingsStore({ storage });
    expect(reloaded.get().interface.showStatus).toBe(false);
  });
});

describe('settings v6 → v7 migration (M4.16)', () => {
  /** The bindings a v6 record had when the player changed nothing. */
  const v6Bindings = () => ({
    ...m416Bindings(),
    run_hold: ['ShiftLeft', 'ShiftRight'],
    attack: ['KeyF', null],
    pickup: ['KeyG', null],
    inventory: ['KeyI', null],
  });
  const load = (
    bindings: Record<string, unknown>,
    controls: Record<string, unknown> = {},
    rest: Record<string, unknown> = {},
  ) =>
    loadStoredSettings(
      JSON.stringify({
        version: 6,
        controls: {
          bindings,
          alwaysRun: false,
          clickAttack: 'instant',
          autoLoot: true,
          ...controls,
        },
        ...rest,
      }),
    );

  it('moves untouched defaults, turns running on and asks for one notice', () => {
    const { settings, migration } = load(v6Bindings());
    expect(settings.controls.bindings).toEqual(migratedBindings());
    expect(settings.controls.alwaysRun).toBe(true);
    expect(settings.controls.keysNotice).toEqual(ALL_CHANGES);
    expect(migration.toV7).toBe(true);
  });

  it('a fresh player gets the new keys without a notice', () => {
    const { settings, migration } = loadStoredSettings(null);
    expect(settings.controls.bindings).toEqual(defaultBindings());
    expect(settings.controls.keysNotice).toEqual([]);
    expect(migration.toV7).toBe(false);
  });

  it('never overwrites a key the player changed', () => {
    const own = {
      ...v6Bindings(),
      attack: ['KeyF', 'KeyZ'],
      inventory: ['KeyB', null],
      run_hold: ['ShiftLeft', null],
    };
    const { bindings } = load(own).settings.controls;
    expect(bindings.attack).toEqual(['KeyF', 'KeyZ']);
    expect(bindings.inventory).toEqual(['KeyB', null]);
    expect(bindings.run_hold).toEqual(['ShiftLeft', null]);
    // F belongs to the attack, so talking keeps G and gets Space.
    expect(bindings.pickup).toEqual(['KeyG', 'Space']);
    expect(findConflicts(bindings)).toEqual([]);
  });

  it('skips new keys another action uses', () => {
    const own = { ...v6Bindings(), map: ['KeyB', null], stop: ['Space', null] };
    const { bindings } = load(own).settings.controls;
    expect(bindings.inventory).toEqual(['KeyI', null]);
    expect(bindings.pickup).toEqual(['KeyF', null]);
    expect(findConflicts(bindings)).toEqual([]);
  });

  it('Shift stays the key to walk for a player who had chosen to run always', () => {
    const { controls } = load(v6Bindings(), { alwaysRun: true }).settings;
    expect(controls.bindings.run_hold).toEqual(['ShiftLeft', 'ShiftRight']);
    expect(controls.alwaysRun).toBe(true);
    expect(controls.keysNotice).toEqual(['attack', 'pickup', 'inventory', 'camera']);
  });

  it('runs once: the old keys set by hand afterwards stay', () => {
    const storage = new MemoryStorage();
    storage.data.set(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ version: 6, controls: { bindings: v6Bindings(), alwaysRun: false } }),
    );
    const store = createSettingsStore({ storage });
    expect(JSON.parse(storage.data.get(SETTINGS_STORAGE_KEY) ?? '{}')).toMatchObject({
      version: SETTINGS_VERSION,
    });
    const classic = keySet('classic');
    store.set({ ...store.get(), controls: { ...store.get().controls, ...classic } });
    const again = createSettingsStore({ storage }).get().controls;
    expect(again.bindings).toEqual(classic.bindings);
    expect(again.alwaysRun).toBe(false);
  });

  it('the monitor starts on only for those who had switched the FPS counter on', () => {
    const monitor = (showFps: boolean, showPing: boolean) =>
      load(v6Bindings(), {}, { graphics: { quality: 'high', showFps }, interface: { showPing } })
        .settings.interface.monitor;
    expect(monitor(true, false)).toBe(true);
    expect(monitor(false, true)).toBe(false); // on by default: says nothing
    expect(monitor(false, false)).toBe(false);
  });
});

describe('settings v7 → v8 migration (R2.1: the second page of the bar)', () => {
  const SHIFT: KeySlots = ['ShiftLeft', 'ShiftRight'];
  /** A v7 record: it has never heard of `hotbar_page`. */
  const v7 = (own: Partial<Record<KeyActionId, KeySlots>> = {}, controls: object = {}) => {
    const { hotbar_page: _page, ...bindings } = { ...defaultBindings(), ...own };
    return JSON.stringify({
      version: 7,
      controls: { ...DEFAULT_SETTINGS.controls, ...controls, bindings },
    });
  };
  const page = (raw: string) => loadStoredSettings(raw).settings.controls.bindings.hotbar_page;

  it('gives it Shift and changes nothing else, without a notice', () => {
    const { settings, migration } = loadStoredSettings(v7());
    expect(settings).toEqual(DEFAULT_SETTINGS);
    expect(migration).toEqual({ stopMoved: false, toV7: false });
  });

  it('takes Shift from nobody: who runs with it turns the page on the bar', () => {
    const classic = keySet('classic');
    expect(classic.bindings.hotbar_page).toEqual([null, null]);
    const { controls } = loadStoredSettings(v7(classic.bindings, { alwaysRun: false })).settings;
    expect(controls.bindings).toEqual(classic.bindings);
    expect(controls.alwaysRun).toBe(false);
    expect(page(v7({ sit: ['ShiftLeft', null] }))).toEqual([null, 'ShiftRight']);
  });

  it('a key chosen or taken away under v8 stays', () => {
    for (const own of [
      [null, null],
      ['KeyQ', null],
    ] as KeySlots[]) {
      const bindings = { ...defaultBindings(), hotbar_page: own };
      const raw = JSON.stringify({ version: 8, controls: { bindings } });
      expect(page(raw)).toEqual(own);
    }
  });

  it('comes last: a v6 record gives Shift up from running first', () => {
    const { hotbar_page: _page, ...bindings } = keySet('classic').bindings;
    const old = (alwaysRun: boolean) =>
      page(JSON.stringify({ version: 6, controls: { bindings, alwaysRun } }));
    expect(old(false)).toEqual(SHIFT);
    // He had chosen to run always, for him Shift is the key to walk.
    expect(old(true)).toEqual([null, null]);
  });

  it('keys of the account from before it: Shift when it is free', () => {
    const { hotbar_page: _page, ...older } = defaultBindings();
    expect(bindingsFrom(older, keySet('classic').bindings).hotbar_page).toEqual(SHIFT);
    const { hotbar_page: _none, ...classic } = keySet('classic').bindings;
    expect(bindingsFrom(classic, defaultBindings()).hotbar_page).toEqual([null, null]);
  });
});

describe('the attack without a key gets E (M4.18)', () => {
  const load = (bindings: Record<KeyActionId, KeySlots>) =>
    loadStoredSettings(
      JSON.stringify({ version: 7, controls: { ...DEFAULT_SETTINGS.controls, bindings } }),
    ).settings.controls;

  it('for the untouched keys of the first v7 release, with lines about the attack and the camera', () => {
    const { bindings, keysNotice } = load(m416Bindings());
    expect(bindings).toEqual({
      ...m416Bindings(),
      attack: ['KeyE', null],
      camera_left: [null, 'ArrowLeft'],
      camera_right: [null, 'ArrowRight'],
    });
    expect(keysNotice).toEqual(['attack_key', 'camera']);
    expect(load(bindings)).toMatchObject({ bindings, keysNotice: [] }); // nothing left to do
  });

  it('also for the keys that come from the account', () => {
    expect(bindingsFrom(m416Bindings(), defaultBindings())).toEqual(migratedBindings());
  });

  it('never against a choice: unbound by hand, own camera keys, E in use', () => {
    const own: Partial<Record<KeyActionId, KeySlots>>[] = [
      { ...defaultBindings(), attack: [null, null] },
      { camera_right: ['KeyE', null] },
      { attack: ['KeyZ', null] },
      { sit: ['KeyE', null] },
    ];
    for (const change of own) {
      const bindings = { ...m416Bindings(), ...change };
      expect(load(bindings)).toMatchObject({ bindings, keysNotice: [] });
    }
  });
});

describe('two tabs of one browser (M4.16)', () => {
  function tabs() {
    const storage = new MemoryStorage();
    return { storage, a: createSettingsStore({ storage }), b: createSettingsStore({ storage }) };
  }
  const zoomed = (store: SettingsStore, uiScale: number) =>
    store.set({ ...store.get(), interface: { ...store.get().interface, uiScale } });

  it('a tab that does not know about a change yet does not put the old value back', () => {
    const { a, b } = tabs();
    a.set({ ...a.get(), controls: { ...a.get().controls, ...keySet('classic') } });
    a.set({ ...a.get(), interface: { ...a.get().interface, monitor: true } });
    zoomed(b, 1.2);
    expect(b.get().controls.bindings).toEqual(keySet('classic').bindings);
    expect(b.get().interface).toMatchObject({ uiScale: 1.2, monitor: true });
  });

  it('reread follows the other tab, tells the listeners and writes nothing', () => {
    const { storage, a, b } = tabs();
    const seen: number[] = [];
    b.subscribe((next) => seen.push(next.interface.uiScale));
    zoomed(a, 1.2);
    const stored = storage.data.get(SETTINGS_STORAGE_KEY);
    b.reread();
    b.reread();
    expect(seen).toEqual([1.2]);
    expect(storage.data.get(SETTINGS_STORAGE_KEY)).toBe(stored);
  });

  it('a record of a newer game, a broken or a removed one changes nothing', () => {
    const { storage, a } = tabs();
    zoomed(a, 1.2);
    for (const raw of ['{"version":99}', '{', null]) {
      if (raw === null) storage.data.delete(SETTINGS_STORAGE_KEY);
      else storage.data.set(SETTINGS_STORAGE_KEY, raw);
      a.reread();
      expect(a.get().interface.uiScale).toBe(1.2);
    }
  });
});

it('interface.showMapBots (atlas of staff): shown by default, also in an older record', () => {
  const { showMapBots, ...older } = DEFAULT_SETTINGS.interface;
  const stored = (iface: object) =>
    parseStoredSettings(JSON.stringify({ ...DEFAULT_SETTINGS, interface: iface })).interface;
  expect(showMapBots).toBe(true);
  expect(stored(older)).toEqual(DEFAULT_SETTINGS.interface);
  expect(stored({ ...older, showMapBots: false }).showMapBots).toBe(false);
});
