import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  BOT_EMAIL_DOMAIN,
  botCharacterName,
  botClassId,
  botEmail,
  botLabel,
  loadtestPassword,
  LOADTEST_PASSWORD_ENV,
  NAME_SPACE,
  nameVariant,
} from './identity';

/** How the server compares names: case-insensitive, without diacritics. */
const fold = (name: string): string => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

describe('bot identities', () => {
  it('builds e-mails on the reserved .test domain', () => {
    expect(botEmail('bot', 0)).toBe('bot-001@loadtest.ronnage.test');
    expect(botEmail('bot', 41)).toBe('bot-042@loadtest.ronnage.test');
    expect(botEmail('x', 999)).toBe('x-1000@loadtest.ronnage.test');
    expect(BOT_EMAIL_DOMAIN.endsWith('.test')).toBe(true);
    expect(botLabel('bot', 4)).toBe('bot-005');
  });

  it('generates deterministic, letter-only names within the length limits', () => {
    expect(botCharacterName('bot', 7)).toBe(botCharacterName('bot', 7));
    for (let i = 0; i < 300; i++) {
      const name = botCharacterName('bot', i);
      expect(name).toMatch(/^\p{Lu}\p{Ll}+$/u);
      expect(name.length).toBeGreaterThanOrEqual(3);
      expect(name.length).toBeLessThanOrEqual(16);
    }
  });

  it('never repeats a name (after case and diacritic folding) within a prefix', () => {
    const names = new Set(Array.from({ length: 1000 }, (_, i) => fold(botCharacterName('bot', i))));
    expect(names.size).toBe(1000);
    expect(NAME_SPACE).toBeGreaterThan(100_000);
  });

  it('starts other prefixes elsewhere in the name space', () => {
    expect(botCharacterName('bot', 0)).not.toBe(botCharacterName('soak', 0));
  });

  it('appends letters for taken names and keeps 16 letters at most', () => {
    expect(nameVariant('Brodyslav', 0)).toBe('Brodyslav');
    expect(nameVariant('Brodyslav', 1)).toBe('Brodyslava');
    expect(nameVariant('Brodyslav', 26)).toBe('Brodyslavz');
    expect(nameVariant('Brodyslav', 27)).toBe('Brodyslavaa');
    expect(nameVariant('Abcdefghijklmnop', 2)).toBe('Abcdefghijklmnob');
  });

  it('alternates classes in sorted order', () => {
    const classes = ['class.warden', 'class.rune_mage'];
    expect([0, 1, 2, 3].map((i) => botClassId(classes, i))).toEqual([
      'class.rune_mage',
      'class.warden',
      'class.rune_mage',
      'class.warden',
    ]);
    expect(() => botClassId([], 0)).toThrow(RangeError);
  });

  it('reads the password from the env with a test-only default', () => {
    expect(loadtestPassword({ [LOADTEST_PASSWORD_ENV]: 'from-env-123' })).toBe('from-env-123');
    const fallback = loadtestPassword({});
    expect(fallback).toMatch(/^loadtest-test-only-/);
    expect(loadtestPassword({ [LOADTEST_PASSWORD_ENV]: '' })).toBe(fallback);
  });

  it('keeps the default identical to tools/loadtest/.env.example', () => {
    const example = parseEnv(readFileSync(new URL('../.env.example', import.meta.url), 'utf8'));
    expect(loadtestPassword({})).toBe(example[LOADTEST_PASSWORD_ENV]);
  });
});
