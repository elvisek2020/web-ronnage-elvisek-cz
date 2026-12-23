import { encodeGroundRuns } from '@ronnage/content-schema';
import type { ZoneInfo } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { TEST_WORLD_GUIDE } from '../../world-guide';
import {
  createFog,
  encodeFog,
  FOG_REVEAL_RADIUS_M,
  isRevealed,
  revealAround,
  revealedCount,
} from './fog';
import { FOG_SAVE_INTERVAL_MS, NavModel } from './nav-model';
import { fogStorageKey, pinStorageKey, type KeyValueStorage } from './nav-storage';

const ZONE: ZoneInfo = {
  id: 'zone.test',
  nameKey: 'zone.test.name',
  width: 128,
  depth: 128,
  spawnX: 20,
  spawnZ: 20,
};

function memoryStorage() {
  const map = new Map<string, string>();
  const writes: string[] = [];
  const storage: KeyValueStorage = {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      writes.push(key);
      map.set(key, value);
    },
    removeItem: (key) => void map.delete(key),
  };
  return { map, writes, storage };
}

const model = (storage: KeyValueStorage | null) =>
  new NavModel({ guide: TEST_WORLD_GUIDE, storage, characterId: 'char-1' });

describe('NavModel zone and areas', () => {
  it('loads the zone guide and announces the first area', () => {
    const nav = model(null);
    nav.setZone(ZONE, 0);
    expect(nav.townArea?.id).toBe('town');
    expect(nav.zoneGuide.town).toEqual({ x: 20, z: 20 });
    expect(nav.tick({ x: 20, z: 20 }, 0).entered?.id).toBe('town');
    expect(nav.area?.id).toBe('town');
  });

  it('the same zone again (scene loaded, reconnect) does not repeat the banner', () => {
    const nav = model(null);
    nav.setZone(ZONE, 0);
    expect(nav.tick({ x: 20, z: 20 }, 0).entered?.id).toBe('town');
    nav.setZone({ ...ZONE }, 50);
    expect(nav.tick({ x: 20, z: 20 }, 100).entered).toBeNull();
    expect(nav.area?.id).toBe('town');
  });

  it('a jump to another place counts at once, without the confirmation time', () => {
    const nav = model(null);
    nav.setZone(ZONE, 0);
    nav.tick({ x: 20, z: 20 }, 0);
    nav.relocated();
    expect(nav.area).toBeNull();
    expect(nav.tick({ x: 20, z: 20 }, 100).entered?.id).toBe('town');
    expect(nav.area?.id).toBe('town');
  });

  it('another zone saves the fog of the previous one and starts fresh', () => {
    const { map, storage } = memoryStorage();
    const nav = model(storage);
    nav.setZone(ZONE, 0);
    nav.tick({ x: 20, z: 20 }, 10);
    nav.setZone({ ...ZONE, id: 'zone.other' }, 20);
    expect(map.has(fogStorageKey('char-1', 'zone.test'))).toBe(true);
    expect(nav.fog && revealedCount(nav.fog)).toBe(0);
    expect(nav.townArea).toBeNull();
  });

  it('does nothing before a zone or a pose', () => {
    const nav = model(null);
    expect(nav.tick({ x: 1, z: 1 }, 0)).toEqual({ current: null, entered: null });
    nav.setZone(ZONE, 0);
    expect(nav.tick(null, 0).entered).toBeNull();
    expect(nav.fog && revealedCount(nav.fog)).toBe(0);
  });

  it('works without a guide (no areas, no town)', () => {
    const nav = new NavModel({ guide: null, storage: null, characterId: 'c' });
    nav.setZone(ZONE, 0);
    expect(nav.townArea).toBeNull();
    expect(nav.conBands).toBeNull();
    expect(nav.tick({ x: 20, z: 20 }, 0).entered).toBeNull();
  });
});

describe('NavModel fog', () => {
  it('reveals on ticks and saves at most every 5 s, then on flush', () => {
    const { map, writes, storage } = memoryStorage();
    const nav = model(storage);
    nav.setZone(ZONE, 0);
    const version = nav.fogVersion;
    nav.tick({ x: 20, z: 20 }, 100);
    expect(nav.fogVersion).toBeGreaterThan(version);
    expect(writes).toEqual([]);
    nav.tick({ x: 60, z: 20 }, FOG_SAVE_INTERVAL_MS - 1);
    expect(writes).toEqual([]);
    nav.tick({ x: 100, z: 20 }, FOG_SAVE_INTERVAL_MS);
    expect(writes).toEqual([fogStorageKey('char-1', 'zone.test')]);
    // No change → nothing to write.
    nav.tick({ x: 100, z: 20 }, 3 * FOG_SAVE_INTERVAL_MS);
    nav.flush(3 * FOG_SAVE_INTERVAL_MS);
    expect(writes).toHaveLength(1);
    nav.tick({ x: 100, z: 100 }, 3 * FOG_SAVE_INTERVAL_MS + 10);
    nav.flush(3 * FOG_SAVE_INTERVAL_MS + 20);
    expect(writes).toHaveLength(2);
    // A new model for the same character continues with the stored fog.
    const again = model(storage);
    again.setZone(ZONE, 0);
    expect(again.fog && revealedCount(again.fog)).toBe(nav.fog && revealedCount(nav.fog));
    expect(map.size).toBe(1);
  });

  it('M6.2: migrates a grid stored for a smaller zone (same key, same origin) and saves it', () => {
    const { map, writes, storage } = memoryStorage();
    const other = createFog(64, 64); // 8 × 8 cells
    other.bits.fill(255);
    map.set(fogStorageKey('char-1', 'zone.test'), encodeFog(other));
    const nav = model(storage);
    nav.setZone(ZONE, 0); // 128 m = 16 × 16 cells
    expect(nav.fog?.cols).toBe(16);
    expect(nav.fog && revealedCount(nav.fog)).toBe(64);
    expect(nav.fog && isRevealed(nav.fog, 7, 7)).toBe(true);
    expect(nav.fog && isRevealed(nav.fog, 8, 0)).toBe(false);
    // The migrated grid is written under the same key (on the next save or flush).
    nav.flush(1);
    expect(writes).toEqual([fogStorageKey('char-1', 'zone.test')]);
    const stored = JSON.parse(map.get(fogStorageKey('char-1', 'zone.test')) ?? '{}') as {
      c: number;
      r: number;
    };
    expect([stored.c, stored.r]).toEqual([16, 16]);
  });

  it('starts empty when the stored fog is broken', () => {
    const { map, storage } = memoryStorage();
    map.set(fogStorageKey('char-1', 'zone.test'), '{"c":16,"r":16,"b":"!!"}');
    const nav = model(storage);
    nav.setZone(ZONE, 0);
    expect(nav.fog && revealedCount(nav.fog)).toBe(0);
  });

  it('keeps the explored places over a reload (M4.14: there is no way to forget them)', () => {
    const { storage } = memoryStorage();
    const nav = model(storage);
    nav.setZone(ZONE, 0);
    nav.tick({ x: 20, z: 20 }, 0);
    nav.flush(1);
    const revealed = nav.fog && revealedCount(nav.fog);
    expect(revealed).toBeGreaterThan(0);
    const reloaded = model(storage);
    reloaded.setZone(ZONE, 2);
    expect(reloaded.fog && revealedCount(reloaded.fog)).toBe(revealed);
  });

  it('falls back to memory when the storage refuses writes', () => {
    let attempts = 0;
    const storage: KeyValueStorage = {
      getItem: () => null,
      setItem: () => {
        attempts++;
        throw new Error('quota');
      },
      removeItem: () => {},
    };
    const nav = model(storage);
    nav.setZone(ZONE, 0);
    nav.tick({ x: 20, z: 20 }, FOG_SAVE_INTERVAL_MS);
    nav.tick({ x: 100, z: 100 }, 2 * FOG_SAVE_INTERVAL_MS);
    nav.setPin(5, 5);
    expect(attempts).toBe(1);
    expect(nav.pin).toEqual({ x: 5, z: 5 });
    expect(nav.fog && revealedCount(nav.fog)).toBeGreaterThan(0);
  });
});

describe('NavModel pin', () => {
  it('sets, stores, reloads and clears the pin per character and zone', () => {
    const { map, storage } = memoryStorage();
    const nav = model(storage);
    nav.setZone(ZONE, 0);
    expect(nav.pin).toBeNull();
    expect(nav.setPin(300, 40)).toEqual({ x: 127.99, z: 40 });
    expect(map.get(pinStorageKey('char-1', 'zone.test'))).toBe('{"x":127.99,"z":40}');
    const again = model(storage);
    again.setZone(ZONE, 0);
    expect(again.pin).toEqual({ x: 127.99, z: 40 });
    const otherCharacter = new NavModel({ guide: null, storage, characterId: 'char-2' });
    otherCharacter.setZone(ZONE, 0);
    expect(otherCharacter.pin).toBeNull();
    again.clearPin();
    expect(again.pin).toBeNull();
    expect(map.has(pinStorageKey('char-1', 'zone.test'))).toBe(false);
  });

  it('ignores an invalid stored pin and pins before a zone', () => {
    const { map, storage } = memoryStorage();
    map.set(pinStorageKey('char-1', 'zone.test'), '{"x":"a"}');
    const nav = model(storage);
    expect(nav.setPin(1, 1)).toBeNull();
    nav.setZone(ZONE, 0);
    expect(nav.pin).toBeNull();
  });
});

describe('NavModel regions of known waystones (M4.17)', () => {
  // 16 × 16 cells: the west half belongs to the stone everybody knows, the east half to `far`.
  const cells = Array.from({ length: 256 }, (_, i) => (i % 16 < 8 ? 0 : 1));
  const scene = {
    biome: {
      cell_size_m: 8,
      cols: 16,
      rows: 16,
      palette: ['valley' as const, 'glades' as const],
      runs: encodeGroundRuns(cells),
    },
  };
  const zone = TEST_WORLD_GUIDE.zones[ZONE.id];
  if (!zone) throw new Error('no test zone');
  const guide = {
    ...TEST_WORLD_GUIDE,
    zones: {
      ...TEST_WORLD_GUIDE.zones,
      [ZONE.id]: {
        ...zone,
        waystones: [
          { id: 'home', nameKey: 'waystone.home.name', x: 20, z: 20, knownByDefault: true },
          { id: 'far', nameKey: 'waystone.far.name', x: 100, z: 20, knownByDefault: false },
        ],
      },
    },
  };
  const shownCells = (nav: NavModel) => (nav.shownFog ? revealedCount(nav.shownFog) : -1);

  it('uncovers the region of a stone by default, and another one once found', () => {
    const nav = new NavModel({ guide, storage: null, characterId: 'char-1' });
    expect(nav.shownFog).toBeNull();
    nav.setZone(ZONE, 0);
    expect(shownCells(nav)).toBe(0);
    nav.setScene(scene);
    expect(shownCells(nav)).toBe(128);
    const before = nav.shownVersion;
    expect(nav.setDiscovered(new Set(['far']))).toBe(true);
    expect(nav.shownVersion).toBeGreaterThan(before);
    expect(shownCells(nav)).toBe(256);
    // The same again (reconnection) changes nothing.
    expect(nav.setDiscovered(new Set(['far']))).toBe(false);
  });

  it('never writes a region into the stored fog: that one holds the own steps', () => {
    const { map, storage } = memoryStorage();
    const nav = new NavModel({ guide, storage, characterId: 'char-1' });
    nav.setZone(ZONE, 0);
    nav.setScene(scene);
    nav.setDiscovered(new Set(['far']));
    nav.flush(1);
    expect(map.size).toBe(0);
    nav.tick({ x: 20, z: 20 }, FOG_SAVE_INTERVAL_MS + 1);
    const own = createFog(ZONE.width, ZONE.depth);
    revealAround(own, 20, 20, FOG_REVEAL_RADIUS_M);
    expect(map.get(fogStorageKey('char-1', ZONE.id))).toBe(encodeFog(own));
    expect(nav.fog && revealedCount(nav.fog)).toBe(revealedCount(own));
  });

  it('discoveries that came before the scene count as soon as it is there', () => {
    const nav = new NavModel({ guide, storage: null, characterId: 'char-1' });
    nav.setZone(ZONE, 0);
    expect(nav.setDiscovered(new Set(['far']))).toBe(false);
    nav.setScene(scene);
    expect(shownCells(nav)).toBe(256);
  });
});
