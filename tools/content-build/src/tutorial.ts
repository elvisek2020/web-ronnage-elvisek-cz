/**
 * M4.6 cross-check of the first-steps guide (content/tutorial.yaml, docs/milestones/M4.6.md §6.3):
 * the client fills the ICU arguments of a step text with the player's current key labels from
 * the step's `keys` map, so for every step and every locale the set of ICU arguments of
 * `text_key` must equal the set of `keys` param names and `title_key` may use only those names (a
 * title usually names no key). A missing param would render `{forward}` literally, an unused one
 * a key the text never mentions. M4.8: the `TUTORIAL_SETTING_PARAMS` (`{click_attack}`) are filled
 * from the settings for every step, so texts and titles may use them freely, but `keys` must not
 * reuse their names. Missing catalog keys are
 * reported by the generic `*_key` check, broken ICU by `checkIcuMessage`; both are skipped here.
 */
import { parse, TYPE, type MessageFormatElement } from '@formatjs/icu-messageformat-parser';
import {
  TUTORIAL_SETTING_PARAMS,
  type I18nCatalog,
  type Locale,
  type Tutorial,
} from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

export interface TutorialCatalog {
  locale: Locale;
  /** Catalog file for messages (`i18n/cs.yaml`). */
  file: string;
  catalog: I18nCatalog;
}

/**
 * ICU argument names of a message (plural/select selectors included, nested branches walked);
 * undefined when the message does not parse.
 */
export function icuArgumentNames(message: string): Set<string> | undefined {
  let elements: MessageFormatElement[];
  try {
    elements = parse(message, { requiresOtherClause: true, ignoreTag: true });
  } catch {
    return undefined;
  }
  const names = new Set<string>();
  const walk = (list: readonly MessageFormatElement[]) => {
    for (const element of list) {
      switch (element.type) {
        case TYPE.argument:
        case TYPE.number:
        case TYPE.date:
        case TYPE.time:
          names.add(element.value);
          break;
        case TYPE.select:
        case TYPE.plural:
          names.add(element.value);
          for (const option of Object.values(element.options)) walk(option.value);
          break;
        case TYPE.tag:
          walk(element.children);
          break;
        default:
          break;
      }
    }
  };
  walk(elements);
  return names;
}

const listOf = (names: Iterable<string>): string =>
  [...names]
    .sort()
    .map((name) => `{${name}}`)
    .join(', ');

/** Issues of `checkTutorial` (see the file comment). */
export function checkTutorial(
  tutorial: Loaded<Tutorial>,
  catalogs: readonly TutorialCatalog[],
): ContentIssue[] {
  const issues: ContentIssue[] = [];
  tutorial.value.steps.forEach((step, index) => {
    const params = new Set(Object.keys(step.keys ?? {}));
    const settingParams = new Set<string>(TUTORIAL_SETTING_PARAMS);
    const clashing = [...params].filter((name) => settingParams.has(name));
    if (clashing.length > 0) {
      issues.push(
        issueAt(
          tutorial.source,
          ['steps', index, 'keys'],
          `keys ${listOf(clashing)} of step "${step.id}" clash with params filled from the settings`,
        ),
      );
    }
    for (const field of ['title_key', 'text_key'] as const) {
      const key = step[field];
      for (const { catalog, file } of catalogs) {
        if (!Object.hasOwn(catalog, key)) continue; // reported by the *_key check
        const message = catalog[key];
        if (typeof message !== 'string') continue;
        const used = icuArgumentNames(message);
        if (!used) continue; // reported by checkIcuMessage
        // Titles may use a subset (usually none); texts must name every key exactly.
        const missing = [...used].filter((name) => !params.has(name) && !settingParams.has(name));
        const unused = field === 'text_key' ? [...params].filter((name) => !used.has(name)) : [];
        if (missing.length > 0) {
          issues.push(
            issueAt(
              tutorial.source,
              ['steps', index, 'keys'],
              `${key} in ${file} uses ${listOf(missing)}, which step "${step.id}" does not list in keys`,
            ),
          );
        }
        if (unused.length > 0) {
          issues.push(
            issueAt(
              tutorial.source,
              ['steps', index, 'keys'],
              `keys ${listOf(unused)} of step "${step.id}" are not used by ${key} in ${file}`,
            ),
          );
        }
      }
    }
  });
  return issues;
}
