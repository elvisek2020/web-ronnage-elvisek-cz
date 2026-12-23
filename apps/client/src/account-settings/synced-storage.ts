/**
 * M4.16 (ADR 0056 §2): the `Storage` the stores of the game get. It behaves like `localStorage` and tells
 * one listener about every write **before** it happens (the old value is still there). What the browser
 * refuses (blocked, full) is kept for this page, so the game and the account still work with it.
 */
export type StorageListener = (key: string, before: string | null, after: string | null) => void;

export interface SyncedStorage {
  readonly storage: Storage;
  /** The one listener; before it is set nobody hears about a write (the migrations of the stores). */
  listen(listener: StorageListener): void;
  /**
   * Called before a record is read or written: the last moment to `isolate` it. Must not touch the
   * record itself.
   */
  onAccess(hook: (key: string) => void): void;
  /**
   * The browser's copy of these records belongs to another player now (he signed in in another tab):
   * from here on this page keeps its own, given values and neither reads nor writes the shared ones.
   * null = back to the shared copy; what the page kept is dropped.
   */
  isolate(records: Readonly<Record<string, string>> | null): void;
}

export function createSyncedStorage(raw: Storage | null): SyncedStorage {
  /** Values the browser did not take; null = removed. */
  const kept = new Map<string, string | null>();
  let listener: StorageListener = () => {};
  let access: (key: string) => void = () => {};
  let isolated: ReadonlySet<string> = new Set();

  const read = (key: string): string | null => {
    access(key);
    const value = kept.get(key);
    if (value !== undefined) return value;
    try {
      return raw?.getItem(key) ?? null;
    } catch {
      return null;
    }
  };
  const write = (key: string, value: string | null): void => {
    const before = read(key);
    if (before !== value) listener(key, before, value);
    if (isolated.has(key)) {
      kept.set(key, value);
      return;
    }
    try {
      if (!raw) throw new Error('no storage');
      if (value === null) raw.removeItem(key);
      else raw.setItem(key, value);
      kept.delete(key);
    } catch {
      kept.set(key, value);
    }
  };
  const keys = (): string[] => {
    const all = new Set<string>();
    try {
      for (let i = 0; i < (raw?.length ?? 0); i++) {
        const key = raw?.key(i);
        if (key != null) all.add(key);
      }
    } catch {
      // Blocked: only what is kept here.
    }
    for (const [key, value] of kept) {
      if (value === null) all.delete(key);
      else all.add(key);
    }
    return [...all];
  };

  return {
    storage: {
      get length() {
        return keys().length;
      },
      key: (index) => keys()[index] ?? null,
      getItem: read,
      setItem: (key, value) => write(key, value),
      removeItem: (key) => write(key, null),
      clear: () => {
        for (const key of keys()) write(key, null);
      },
    },
    listen(next) {
      listener = next;
    },
    onAccess(hook) {
      access = hook;
    },
    isolate(records) {
      for (const key of isolated) kept.delete(key);
      isolated = new Set(Object.keys(records ?? {}));
      for (const [key, value] of Object.entries(records ?? {})) kept.set(key, value);
    },
  };
}

/** Every key of a storage; collected first, because removing while listing shifts the indexes. */
export function storageKeys(storage: Pick<Storage, 'key' | 'length'>): string[] {
  const keys: string[] = [];
  const { length } = storage;
  for (let i = 0; i < length; i++) {
    const key = storage.key(i);
    if (key !== null) keys.push(key);
  }
  return keys;
}
