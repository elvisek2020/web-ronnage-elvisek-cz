/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TITLE_HINTS, titleMenuItems } from './title-screen';

function shellI18nKeys(): Set<string> {
  const source = readFileSync(
    new URL('../../../../../tools/content-build/src/shell-i18n-keys.ts', import.meta.url),
    'utf8',
  );
  return new Set([...source.matchAll(/'(ui\.[a-z_.]+)'/g)].map((match) => match[1] ?? ''));
}

describe('titleMenuItems', () => {
  it('signed out: Hrát first (primary), no logout', () => {
    expect(titleMenuItems(false).map((item) => item.id)).toEqual([
      'play',
      'settings',
      'controls',
      'about',
    ]);
    expect(titleMenuItems(false)[0]?.primary).toBe(true);
  });

  it('signed in: Pokračovat first (primary) and Odhlásit se last', () => {
    expect(titleMenuItems(true).map((item) => item.id)).toEqual([
      'continue',
      'settings',
      'controls',
      'about',
      'logout',
    ]);
    expect(titleMenuItems(true).filter((item) => item.primary)).toHaveLength(1);
  });

  it('uses required i18n keys only', () => {
    const required = shellI18nKeys();
    const keys = [
      ...titleMenuItems(true).map((item) => item.labelKey),
      ...titleMenuItems(false).map((item) => item.labelKey),
      ...TITLE_HINTS.flat(),
    ];
    for (const key of keys) expect(required, key).toContain(key);
  });
});
