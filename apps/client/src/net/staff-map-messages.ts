/** Shape check of the S→C `gm_map` (staff with the atlas open). A malformed message gives null. */
import { type GmMapEntry, type GmMapMessage, STAFF_MAP_LIMITS } from '@ronnage/protocol';

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function toEntry(value: unknown): GmMapEntry | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, name, level, x, z, dead, bot } = value as Record<string, unknown>;
  if (!isNumber(id) || !isNumber(level) || !isNumber(x) || !isNumber(z)) return null;
  if (typeof name !== 'string' || name.length > 64) return null;
  return {
    id,
    name,
    level,
    x,
    z,
    ...(dead === true ? { dead: true } : {}),
    ...(bot === true ? { bot: true } : {}),
  };
}

export function toGmMap(value: unknown): GmMapMessage | null {
  if (typeof value !== 'object' || value === null) return null;
  const { zoneId, entries } = value as Record<string, unknown>;
  if (typeof zoneId !== 'string' || !Array.isArray(entries)) return null;
  if (entries.length > STAFF_MAP_LIMITS.maxEntries) return null;
  const parsed = entries.map(toEntry);
  return parsed.includes(null) ? null : { zoneId, entries: parsed as GmMapEntry[] };
}
