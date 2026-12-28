/** P6: „Given a rule behind a button, then its sentence and its numbers“, over the rules of the game, in the words of the game. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ContentBundle } from '@ronnage/content-schema';
import { createTranslator } from '../i18n/translator';
import { ruleLines, ruleSentence } from './rule-text';

const FILE = new URL('../../../../content/dist/content.bundle.json', import.meta.url);

it('without a rule there is no line', () => {
  expect(ruleLines(null, (key) => key)).toEqual([]);
});

describe.skipIf(!existsSync(FILE))('the twelve rules of the game', () => {
  const bundle = existsSync(FILE)
    ? (JSON.parse(readFileSync(FILE, 'utf8')) as ContentBundle)
    : null;
  const t = createTranslator('cs', bundle?.i18n.cs ?? {});
  const all = Object.values(bundle?.branches?.classes ?? {})
    .flatMap(({ stay, go }) => [stay, go])
    .flatMap(({ deeper = [] }) => deeper);

  it('each has two lines without a key or a hole in them', () => {
    expect(all).toHaveLength(12);
    for (const words of all) {
      const lines = ruleLines(words, t);
      expect(lines).toHaveLength(2);
      for (const line of lines)
        expect(line).not.toMatch(/ui\.|branch\.|skill\.|[{}]|undefined|NaN/u);
    }
  });

  it('says it as the content does', () => {
    const of = (kind: string) => all.find(({ rule }) => rule.kind === kind)!;
    expect(ruleSentence(of('held_readies'), t)).toBe(
      'Nabitá Opora: Když Opora hodně zadrží, máš hned zase Odvetu.',
    );
    expect(ruleLines(of('held_readies'), t)[1]).toContain('120');
    expect(ruleLines(of('held_readies'), t)[1]).toContain('Odveta');
    expect(ruleLines(of('full_jumps'), t)[1]).toContain('40');
  });
});
