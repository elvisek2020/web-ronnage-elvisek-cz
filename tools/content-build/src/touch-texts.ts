import { icuArgumentNames } from './tutorial';

/** M6.7: `touch.<key>` stands in for `<key>` while the client is used by fingers (`createTranslator` of the client). */
export const TOUCH_TEXT_PREFIX = 'touch.';

/**
 * Problems of the texts for fingers as `[key, message]`: the original must exist, and only its arguments may be used,
 * because the code knows one text and gives what that one needs.
 */
export function checkTouchTexts(catalog: Readonly<Record<string, string>>): [string, string][] {
  const problems: [string, string][] = [];
  for (const [key, message] of Object.entries(catalog)) {
    if (!key.startsWith(TOUCH_TEXT_PREFIX)) continue;
    const original = key.slice(TOUCH_TEXT_PREFIX.length);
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
