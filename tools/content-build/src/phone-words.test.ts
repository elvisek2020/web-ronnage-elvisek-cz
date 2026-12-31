/**
 * The real texts on a phone (docs/modules/client-phone.md): what names a place of the tablet layout has a text of its own, and the
 * first steps fit their card.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { PHONE_TEXT_PREFIX, TOUCH_TEXT_PREFIX } from './touch-texts';

const root = new URL('../../../content/', import.meta.url);
const flat = (node: unknown, path: string): [string, string][] =>
  typeof node === 'object' && node !== null
    ? Object.entries(node).flatMap(([key, value]) => flat(value, path ? `${path}.${key}` : key))
    : [[path, String(node)]];
const texts = new Map(
  readdirSync(new URL('i18n/', root))
    .filter((file) => /^cs.*\.yaml$/.test(file))
    .flatMap((file) => flat(parse(readFileSync(new URL(`i18n/${file}`, root), 'utf8')), '')),
);

/** Places of a tablet or a computer that a phone does not have. */
const ELSEWHERE =
  /vlevo dole|dole vlevo|(?:nad|pod) chat|od lišty|vedle lišty|lištu dole|s ohněm|s postavičkou|na (?:lištu|konkrétní políčko)\. |přetáhni .*lišt|přetáhni sem|mapu přiblížíš/iu;

/** Read on a phone as they are. */
const RIGHT: readonly (readonly [RegExp, string])[] = [
  [/^news\./, 'what a release brought, on the device it speaks about'],
  [/^ui\.touch\.keys_stick$/, 'the stick is there on a phone too'],
];

describe('texts on a phone', () => {
  it('send nobody to a place of a tablet', () => {
    const shown = [...texts.keys()]
      .filter((key) => !key.startsWith(TOUCH_TEXT_PREFIX) && !key.startsWith(PHONE_TEXT_PREFIX))
      .filter((key) => !texts.has(PHONE_TEXT_PREFIX + key))
      .map((key) => [key, texts.get(TOUCH_TEXT_PREFIX + key) ?? texts.get(key) ?? ''] as const);
    const wrong = shown
      .filter(([, text]) => ELSEWHERE.test(text))
      .filter(([key]) => !RIGHT.some(([which]) => which.test(key)));
    expect(wrong).toEqual([]);
  });

  it('say every one of the first steps in one sentence of at most 70 characters', () => {
    const { steps } = parse(readFileSync(new URL('tutorial.yaml', root), 'utf8')) as {
      steps: { text_key: string }[];
    };
    for (const { text_key: key } of steps) {
      const text = texts.get(PHONE_TEXT_PREFIX + key) ?? '';
      // The longest form of a `select` in one level of braces.
      const said = text.replace(/\{\w+, select, \w+ \{([^}]*)\} other \{([^}]*)\}\}/u, '$1');
      expect(said.length, key).toBeGreaterThan(20);
      expect(said.length, `${key}: ${said}`).toBeLessThanOrEqual(70);
      expect(said, key).toMatch(/^[^.!?]+\.$/u);
    }
  });
});
