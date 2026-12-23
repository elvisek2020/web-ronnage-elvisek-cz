/**
 * M4.16 (ADR 0056 §3): what may be stored and which change of a section is kept. Pure, shared by the
 * Drizzle and the memory repository.
 */
import {
  ACCOUNT_SETTINGS_SECTIONS,
  CHARACTER_SETTINGS_SECTIONS,
  isCharacterSection,
  type SettingsChange,
} from '@ronnage/protocol';
import { FOG_MAX_EDGE, mergeFogData } from '@ronnage/shared';
import type { AccountSettingInput, AccountSettingRecord } from './types';

/** Format of `fog` the server can merge. */
const FOG_FORMAT = 1;

/** One row per section of the account or of a character. */
export function settingKeyOf(row: { section: string; characterId: string | null }): string {
  return `${row.section}:${row.characterId?.toLowerCase() ?? ''}`;
}

/** `\u0000` and lone surrogates as `JSON.stringify` writes them (not the text of an escaped `\\u0000`). */
const NOT_IN_JSONB = /(?<!\\)(?:\\\\)*\\u(?:0000|d[89a-f][0-9a-f]{2})/;

/**
 * A change that may be stored: within the byte limit of its section (UTF-8 JSON) and without the
 * characters PostgreSQL refuses in `jsonb` (they would fail the whole request with a 500).
 */
export function isStorableSection({ section, data }: Pick<SettingsChange, 'section' | 'data'>) {
  const limit = isCharacterSection(section)
    ? CHARACTER_SETTINGS_SECTIONS[section]
    : ACCOUNT_SETTINGS_SECTIONS[section];
  const text = JSON.stringify(data);
  return Buffer.byteLength(text) <= limit && !NOT_IN_JSONB.test(text);
}

/**
 * About how large the merged fog would be. Asked before the merge: a few bytes of input can name a grid
 * of 1024 × 1024 cells, which would cost the server's event loop megabytes of base64.
 */
function fogUnionBytes(...parts: readonly Record<string, unknown>[]): number {
  const edges = new Map<string, { c: number; r: number }>();
  for (const { zones } of parts) {
    if (typeof zones !== 'object' || zones === null) continue;
    for (const [zoneId, value] of Object.entries(zones as Record<string, unknown>)) {
      const { c, r, b } = (value ?? {}) as Partial<Record<string, unknown>>;
      if (typeof c !== 'number' || typeof r !== 'number' || typeof b !== 'string') continue;
      // What the merge ignores anyway must not block it.
      if (c > FOG_MAX_EDGE || r > FOG_MAX_EDGE) continue;
      if (b.length !== Math.ceil(Math.ceil((c * r) / 8) / 3) * 4) continue;
      const known = edges.get(zoneId) ?? { c: 0, r: 0 };
      edges.set(zoneId, { c: Math.max(known.c, c), r: Math.max(known.r, r) });
    }
  }
  let bytes = 0;
  // 6 bits per character of base64, plus the key and the two numbers.
  for (const [zoneId, { c, r }] of edges) bytes += zoneId.length + 30 + (c * r) / 6;
  return bytes;
}

/**
 * - nothing stored → the input;
 * - a lower `format` never replaces a higher one (an old client must not damage a newer record), a
 *   higher one always wins (only a newer client writes it, and it read the old one first);
 * - `fog` → the union of both, with the later time; a union over the byte limit of the section (only
 *   with zones far larger than ours, or made up) is not computed, what is stored stays;
 * - else the later `changedAt`; the same time keeps what is stored.
 */
export function winnerOf(
  stored: AccountSettingRecord | undefined,
  input: AccountSettingInput,
): AccountSettingRecord {
  if (!stored) return { ...input };
  if (input.format !== stored.format) return input.format > stored.format ? { ...input } : stored;
  const newer = input.changedAt.getTime() > stored.changedAt.getTime();
  if (input.section === 'fog' && input.format === FOG_FORMAT) {
    if (fogUnionBytes(stored.data, input.data) > CHARACTER_SETTINGS_SECTIONS.fog) return stored;
    return {
      ...stored,
      data: { ...mergeFogData(stored.data, input.data) },
      changedAt: newer ? input.changedAt : stored.changedAt,
    };
  }
  return newer ? { ...input } : stored;
}
