/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createTranslator, type Translate } from '../i18n/translator';
import {
  ABOUT_AUTHOR_ROLES,
  ABOUT_I18N_KEYS,
  aboutAuthorKey,
  aboutPanelModel,
} from './about-panel';

/**
 * Flat catalog of content/i18n/cs.yaml and cs.voice.yaml (plain nested maps of scalars; dotted top-level blocks like
 * `ui.about:` prefix their children). The client must not import the content tools, so the file is
 * read as text; single-quoted values are unquoted.
 */
function catalog(): Record<string, string> {
  const source = ['cs', 'cs.voice']
    .map((name) =>
      readFileSync(new URL(`../../../../content/i18n/${name}.yaml`, import.meta.url), 'utf8'),
    )
    .join('\n');
  const entries: Record<string, string> = {};
  const stack: Array<{ indent: number; key: string }> = [];
  for (const line of source.split('\n')) {
    const match = /^(\s*)([A-Za-z0-9_.]+):(.*)$/.exec(line);
    if (!match || line.trimStart().startsWith('#')) continue;
    const indent = match[1]?.length ?? 0;
    while (stack.length > 0 && (stack.at(-1)?.indent ?? 0) >= indent) stack.pop();
    const parent = stack.at(-1)?.key;
    const path = parent ? `${parent}.${match[2] ?? ''}` : (match[2] ?? '');
    const raw = (match[3] ?? '').trim();
    if (raw === '') {
      stack.push({ indent, key: path });
      continue;
    }
    entries[path] =
      raw.startsWith("'") && raw.endsWith("'") ? raw.slice(1, -1).replaceAll("''", "'") : raw;
  }
  return entries;
}

const echo: Translate = (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key);

describe('about panel model', () => {
  it('lays out story, authors, credits sentence, version and dedication in order', () => {
    expect(aboutPanelModel(echo, '20261221.2005')).toEqual({
      title: 'ui.about.title',
      story: ['ui.about.story_1', 'ui.about.story_2'],
      authorsTitle: 'ui.about.credits_title',
      authors: [
        'ui.about.authors.game',
        'ui.about.authors.characters',
        'ui.about.authors.creatures',
        'ui.about.authors.buildings',
        'ui.about.authors.textures',
        'ui.about.authors.music',
        'ui.about.authors.sounds',
        'ui.about.authors.voices',
        'ui.about.authors.fonts',
      ],
      contact: 'ui.about.contact',
      contacts: [
        { label: 'ui.about.contact_linkedin', url: 'https://www.linkedin.com/in/kralzdenek/' },
        { label: 'ui.about.contact_github', url: 'https://github.com/elvisek2020' },
      ],
      creditsTitle: 'ui.credits.title',
      creditsIntro: 'ui.credits.intro',
      version: 'ui.about.version {"version":"20261221.2005"}',
      ps: 'ui.about.ps',
      close: 'ui.about.close',
    });
  });

  it('no longer renders the pack list, the CREDITS.md link or the old texts', () => {
    for (const dropped of [
      'ui.credits.line',
      'ui.credits.file_hint',
      'ui.about.text',
      'ui.about.credits_text',
    ]) {
      expect(ABOUT_I18N_KEYS).not.toContain(dropped);
    }
    expect(JSON.stringify(aboutPanelModel(echo, '1'))).not.toContain('CREDITS.md');
  });

  it('uses only keys that exist in the Czech catalog', () => {
    const entries = catalog();
    const missing = ABOUT_I18N_KEYS.filter((key) => !Object.hasOwn(entries, key));
    expect(missing).toEqual([]);
  });

  it('renders every author line as "Role: names" with the real catalog', () => {
    const t = createTranslator('cs', catalog());
    const model = aboutPanelModel(t, '20261221.2005');
    expect(model.authors).toHaveLength(ABOUT_AUTHOR_ROLES.length);
    ABOUT_AUTHOR_ROLES.forEach((role, index) => {
      const line = model.authors[index] ?? '';
      expect(line).not.toBe(aboutAuthorKey(role));
      expect(line).toMatch(/^[^:]+: \S/);
    });
    expect(model.story).toHaveLength(2);
    expect(model.version).toContain('20261221.2005');
    expect(model.ps.startsWith('PS: ')).toBe(true);
  });
});
