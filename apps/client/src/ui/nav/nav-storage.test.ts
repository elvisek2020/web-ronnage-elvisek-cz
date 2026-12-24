import { describe, expect, it } from 'vitest';
import {
  dropMapPins,
  fogStorageKey,
  safeGet,
  safeRemove,
  safeSet,
  type KeyValueStorage,
} from './nav-storage';

const failing: KeyValueStorage = {
  getItem: () => {
    throw new Error('denied');
  },
  setItem: () => {
    throw new Error('quota');
  },
  removeItem: () => {
    throw new Error('denied');
  },
};

describe('storage keys', () => {
  it('are per character and zone', () => {
    expect(fogStorageKey('c1', 'zone.greenhollow')).toBe('ronnage.mapfog.v1.c1.zone.greenhollow');
  });
});

describe('dropMapPins (M4.18)', () => {
  it('removes the records of the old map pin and nothing else', () => {
    const map = new Map([
      ['ronnage.mappin.v1.c1.zone.a', '{}'],
      ['ronnage.mapfog.v1.c1.zone.a', '{}'],
      ['ronnage.mappin.v1.c2.zone.a', '{}'],
    ]);
    const storage = {
      get length() {
        return map.size;
      },
      key: (index: number) => [...map.keys()][index] ?? null,
      removeItem: (key: string) => void map.delete(key),
    };
    dropMapPins(storage);
    expect([...map.keys()]).toEqual(['ronnage.mapfog.v1.c1.zone.a']);
    expect(() => dropMapPins({ ...failing, key: () => 'x', length: 1 })).not.toThrow();
  });
});

describe('safe storage access', () => {
  it('never throws and reports failures', () => {
    expect(safeGet(failing, 'k')).toBeNull();
    expect(safeSet(failing, 'k', 'v')).toBe(false);
    expect(safeRemove(failing, 'k')).toBe(false);
    expect(safeGet(null, 'k')).toBeNull();
    expect(safeSet(null, 'k', 'v')).toBe(false);
  });

  it('passes through to a working storage', () => {
    const map = new Map<string, string>();
    const storage: KeyValueStorage = {
      getItem: (key) => map.get(key) ?? null,
      setItem: (key, value) => void map.set(key, value),
      removeItem: (key) => void map.delete(key),
    };
    expect(safeSet(storage, 'k', 'v')).toBe(true);
    expect(safeGet(storage, 'k')).toBe('v');
    expect(safeRemove(storage, 'k')).toBe(true);
    expect(safeGet(storage, 'k')).toBeNull();
  });
});
