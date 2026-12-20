/**
 * i18n catalogs: content/i18n/<locale>.yaml may nest keys for readability; the bundle stores a
 * flat `dotted.key -> ICU message` map.
 */

import { parse } from '@formatjs/icu-messageformat-parser';
import { ERROR_CODES } from '@ronnage/protocol';

/** Keys used directly by client UI code, not referenced from content. Keep in sync with docs/CONTRACTS.md. */
const CLIENT_I18N_KEYS = [
  'app.title',
  'ui.version',
  'ui.connecting',
  'ui.connected',
  'ui.disconnected',
  'ui.players_online',
  'error.server_unavailable',
  'error.webgl_unavailable',
] as const;

/** Every key code may render: client UI keys plus all protocol error keys. */
export const REQUIRED_I18N_KEYS: readonly string[] = [
  ...CLIENT_I18N_KEYS,
  ...Object.values(ERROR_CODES).map((error) => error.i18nKey),
];

export interface FlatEntry {
  key: string;
  value: unknown;
  /** Path in the YAML document (for line lookup). */
  yamlPath: string[];
}

/** Flatten nested maps into dotted keys; non-object leaves (strings, numbers, arrays) are entries. */
export function flattenCatalog(data: unknown): FlatEntry[] {
  const entries: FlatEntry[] = [];
  const walk = (value: unknown, yamlPath: string[]) => {
    if (isPlainObject(value) && Object.keys(value).length > 0) {
      for (const [key, child] of Object.entries(value)) walk(child, [...yamlPath, key]);
    } else {
      entries.push({ key: yamlPath.join('.'), value, yamlPath });
    }
  };
  if (isPlainObject(data)) walk(data, []);
  return entries;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const ICU_ERROR_MESSAGES: Record<string, string> = {
  MISSING_OTHER_CLAUSE: 'plural/select argument must have an "other" branch',
  EXPECT_ARGUMENT_CLOSING_BRACE: 'unclosed "{"',
};

/**
 * Validate an ICU MessageFormat string with the same parser intl-messageformat uses at runtime
 * (plural/select must have an `other` branch). Returns an error message or undefined.
 */
export function checkIcuMessage(message: string): string | undefined {
  try {
    parse(message, { requiresOtherClause: true, ignoreTag: true });
    return undefined;
  } catch (error) {
    const kind = error instanceof Error ? error.message : String(error);
    return ICU_ERROR_MESSAGES[kind] ?? `invalid ICU message (${kind})`;
  }
}
