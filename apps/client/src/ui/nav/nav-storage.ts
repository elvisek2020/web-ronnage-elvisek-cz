/**
 * Browser storage of the orientation HUD (docs/milestones/M4.5.md §7.4): the map pin and the
 * explored-area fog, per character and zone. Every access is guarded: a failing storage (private
 * mode, quota, disabled) never reaches the player – the HUD simply keeps the value in memory.
 */
/** Same shape as `NavStorage` (index.ts): localStorage or a test fake. */
export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const PIN_STORAGE_PREFIX = 'ronnage.mappin.v1';
export const FOG_STORAGE_PREFIX = 'ronnage.mapfog.v1';

export function pinStorageKey(characterId: string, zoneId: string): string {
  return `${PIN_STORAGE_PREFIX}.${characterId}.${zoneId}`;
}

export function fogStorageKey(characterId: string, zoneId: string): string {
  return `${FOG_STORAGE_PREFIX}.${characterId}.${zoneId}`;
}

export interface MapPin {
  x: number;
  z: number;
}

/** Parses a stored pin `{"x":…,"z":…}`; null when missing, broken or outside the zone. */
export function parsePin(
  raw: string | null,
  bounds: { width: number; depth: number },
): MapPin | null {
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const { x, z } = parsed as Record<string, unknown>;
  if (typeof x !== 'number' || typeof z !== 'number') return null;
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  if (x < 0 || z < 0 || x > bounds.width || z > bounds.depth) return null;
  return { x, z };
}

/** The stored form of a pin (rounded to centimetres). */
export function serializePin(pin: MapPin): string {
  const round = (value: number) => Math.round(value * 100) / 100;
  return JSON.stringify({ x: round(pin.x), z: round(pin.z) });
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
