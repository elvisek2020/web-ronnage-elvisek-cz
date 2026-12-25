import { IntlMessageFormat } from 'intl-messageformat';

export type MessageParams = Record<string, string | number>;

/** Looks up an i18n key and formats it as ICU MessageFormat (plurals, numbers, select). */
export type Translate = (key: string, params?: MessageParams) => string;

/** Block of the texts for fingers (content/i18n/cs.touch.yaml). */
export const TOUCH_TEXT_PREFIX = 'touch.';

/**
 * Creates a translator over a flat catalog. Messages are compiled lazily and cached.
 * A missing key or a broken message renders the key itself, so a gap is visible but never fatal.
 *
 * `touch` (docs/modules/client-touch.md): while it says yes, `touch.<key>` wins where the catalog has it: the same text
 * for somebody without a mouse and keys, with the same parameters or fewer (content-build checks that).
 */
export function createTranslator(
  locale: string,
  catalog: Readonly<Record<string, string>>,
  touch: () => boolean = () => false,
): Translate {
  const compiled = new Map<string, IntlMessageFormat | null>();

  const compile = (key: string): IntlMessageFormat | null => {
    if (compiled.has(key)) return compiled.get(key) ?? null;
    const source = Object.hasOwn(catalog, key) ? catalog[key] : undefined;
    let format: IntlMessageFormat | null = null;
    if (source !== undefined) {
      try {
        format = new IntlMessageFormat(source, locale);
      } catch {
        format = null;
      }
    }
    compiled.set(key, format);
    return format;
  };

  return (key, params) => {
    const own = touch() ? compile(TOUCH_TEXT_PREFIX + key) : null;
    const format = own ?? compile(key);
    if (!format) return key;
    try {
      return String(format.format(params));
    } catch {
      return key;
    }
  };
}
