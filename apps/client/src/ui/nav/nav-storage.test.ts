import { describe, expect, it } from 'vitest';
import {
  fogStorageKey,
  parsePin,
  pinStorageKey,
  safeGet,
  safeRemove,
  safeSet,
  serializePin,
  type KeyValueStorage,
} from './nav-storage';

const bounds = { width: 256, depth: 256 };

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
    expect(pinStorageKey('c1', 'zone.greenhollow')).toBe('ronnage.mappin.v1.c1.zone.greenhollow');
    expect(fogStorageKey('c1', 'zone.greenhollow')).toBe('ronnage.mapfog.v1.c1.zone.greenhollow');
  });
});

describe('pin', () => {
  it('round-trips (rounded to centimetres)', () => {
    const raw = serializePin({ x: 12.3456, z: 200.001 });
    expect(raw).toBe('{"x":12.35,"z":200}');
    expect(parsePin(raw, bounds)).toEqual({ x: 12.35, z: 200 });
  });

  it('rejects broken or out-of-zone values', () => {
    expect(parsePin(null, bounds)).toBeNull();
    expect(parsePin('{', bounds)).toBeNull();
    expect(parsePin('null', bounds)).toBeNull();
    expect(parsePin('[1,2]', bounds)).toBeNull();
    expect(parsePin('{"x":"1","z":2}', bounds)).toBeNull();
    expect(parsePin('{"x":-1,"z":2}', bounds)).toBeNull();
    expect(parsePin('{"x":10,"z":300}', bounds)).toBeNull();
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
