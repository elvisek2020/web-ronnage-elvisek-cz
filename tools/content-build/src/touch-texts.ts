import { icuArgumentNames } from './tutorial';

/** M6.7: `touch.<key>` stands in for `<key>` while the client is used by fingers (`createTranslator` of the client). */
export const TOUCH_TEXT_PREFIX = 'touch.';
/** `phone.<key>` does the same on a phone, before the one for fingers (docs/modules/client-phone.md). */
export const PHONE_TEXT_PREFIX = 'phone.';

/**
 * Problems of the texts for fingers and for a phone as `[key, message]`: the original must exist, and only its arguments may be used,
 * because the code knows one text and gives what that one needs.
 */
export function checkTouchTexts(catalog: Readonly<Record<string, string>>): [string, string][] {
  const problems: [string, string][] = [];
  for (const [key, message] of Object.entries(catalog)) {
    const prefix = [TOUCH_TEXT_PREFIX, PHONE_TEXT_PREFIX].find((one) => key.startsWith(one));
    if (!prefix) continue;
    const original = key.slice(prefix.length);
    if (!Object.hasOwn(catalog, original)) {
      problems.push([key, `stands in for "${original}", and there is no such text`]);
      continue;
    }
    const known = icuArgumentNames(catalog[original] ?? '');
    const used = icuArgumentNames(message);
    // A message that does not parse is reported by itself.
    if (!known || !used) continue;
    for (const name of used)
      if (!known.has(name))
        problems.push([key, `argument "{${name}}" is not in "${original}", nobody gives it`]);
  }
  return problems;
}
