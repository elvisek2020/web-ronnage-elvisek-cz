/**
 * Browser storage of the orientation HUD (docs/milestones/M4.5.md §7.4): the
 * explored-area fog, per character and zone. Every access is guarded: a failing storage (private
 * mode, quota, disabled) never reaches the player – the HUD simply keeps the value in memory.
 */
/** Same shape as `NavStorage` (index.ts): localStorage or a test fake. */
export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const FOG_STORAGE_PREFIX = 'ronnage.mapfog.v1';

export function fogStorageKey(characterId: string, zoneId: string): string {
  return `${FOG_STORAGE_PREFIX}.${characterId}.${zoneId}`;
}

/** `getItem` that never throws (null on failure). */
export function safeGet(storage: KeyValueStorage | null, key: string): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

/** `setItem` that never throws; false when the storage refused the write. */
export function safeSet(storage: KeyValueStorage | null, key: string, value: string): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/** `removeItem` that never throws; false on failure. */
export function safeRemove(storage: KeyValueStorage | null, key: string): boolean {
  if (!storage) return false;
  try {
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/** Records of the map pin (M4.5 to M4.17). */
const OLD_PIN_PREFIX = 'ronnage.mappin.v1.';

/** M4.18: the pin is gone; what an older client stored leaves at the start. */
export function dropMapPins(storage: Pick<Storage, 'key' | 'length' | 'removeItem'>): void {
  try {
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
    for (const key of keys) if (key?.startsWith(OLD_PIN_PREFIX)) storage.removeItem(key);
  } catch {
    // A blocked storage holds none.
  }
}
