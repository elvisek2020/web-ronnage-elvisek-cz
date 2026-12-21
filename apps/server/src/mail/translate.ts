/**
 * ICU MessageFormat for server-rendered texts (M4.1, docs/milestones/M4.1.md §6.3):
 * `intl-messageformat` over the content bundle's Czech catalog (`content/i18n/cs.yaml`).
 *
 * Unlike the client translator (which renders the key for a gap), the server fails loudly: a
 * missing or broken e-mail text must stop the server at startup, not reach a player's inbox.
 */
import type { I18nCatalog } from '@ronnage/content-schema';
import { IntlMessageFormat } from 'intl-messageformat';
import type { MailTranslate } from './types';

/** Locale of every server-rendered text (plural rules one/few/other). */
export const MAIL_LOCALE = 'cs';

function compile(catalog: I18nCatalog, key: string): IntlMessageFormat {
  const source = Object.hasOwn(catalog, key) ? catalog[key] : undefined;
  if (source === undefined) throw new Error(`Missing i18n key for e-mails: ${key}`);
  try {
    // ignoreTag: e-mail texts are plain text (the HTML part escapes them), so `<b>` is literal.
    return new IntlMessageFormat(source, MAIL_LOCALE, undefined, { ignoreTag: true });
  } catch (error) {
    throw new Error(`Invalid ICU message for i18n key ${key}`, { cause: error });
  }
}

/**
 * Throws at creation when one of `requiredKeys` is missing or does not parse (fail fast at
 * startup). The returned function formats with locale `cs`; an unknown key throws, and so does a
 * message whose parameters are missing.
 */
export function createMailTranslator(
  catalog: I18nCatalog,
  requiredKeys: readonly string[],
): MailTranslate {
  const compiled = new Map<string, IntlMessageFormat>();
  for (const key of requiredKeys) compiled.set(key, compile(catalog, key));

  return (key, params) => {
    let format = compiled.get(key);
    if (format === undefined) {
      format = compile(catalog, key);
      compiled.set(key, format);
    }
    const result = format.format(params);
    if (typeof result !== 'string') {
      throw new Error(`i18n key ${key} did not format to plain text`);
    }
    return result;
  };
}
