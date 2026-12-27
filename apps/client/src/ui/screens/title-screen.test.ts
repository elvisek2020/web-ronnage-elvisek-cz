/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TITLE_HINTS, titleAccountLine, titleMenuItems } from './title-screen';

function shellI18nKeys(): Set<string> {
  const source = readFileSync(
    new URL('../../../../../tools/content-build/src/shell-i18n-keys.ts', import.meta.url),
    'utf8',
  );
  return new Set([...source.matchAll(/'(ui\.[a-z_.]+)'/g)].map((match) => match[1] ?? ''));
}

describe('titleMenuItems', () => {
  it('signed out: Hrát first (primary), no logout', () => {
    expect(titleMenuItems(false).map((item) => item.id)).toEqual(['play', 'settings', 'about']);
    expect(titleMenuItems(false)[0]?.primary).toBe(true);
  });

  it('signed in: Pokračovat first (primary) and Odhlásit se last', () => {
    expect(titleMenuItems(true).map((item) => item.id)).toEqual([
      'continue',
      'settings',
      'about',
      'logout',
    ]);
    expect(titleMenuItems(true).filter((item) => item.primary)).toHaveLength(1);
  });

  it('G1: a guest has the way to an account right under Pokračovat', () => {
    expect(titleMenuItems(true, true).map((item) => item.id)).toEqual([
      'continue',
      'register',
      'settings',
      'about',
      'logout',
    ]);
    expect(titleMenuItems(true, true).filter((item) => item.primary)).toHaveLength(1);
  });

  it('M4.11: has no separate Ovládání item (it is a settings tab)', () => {
    for (const signedIn of [false, true]) {
      const ids: string[] = titleMenuItems(signedIn).map((item) => item.id);
      expect(ids).not.toContain('controls');
      expect(titleMenuItems(signedIn).map((item) => item.labelKey)).not.toContain(
        'ui.title.controls',
      );
    }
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

describe('titleAccountLine (M4.9)', () => {
  it('shows the signed-in account only with a session and an e-mail', () => {
    expect(titleAccountLine(true, 'hrac@example.test')).toEqual({
      key: 'ui.title.signed_in_as',
      params: { email: 'hrac@example.test' },
    });
    expect(titleAccountLine(true, null)).toBeNull();
    expect(titleAccountLine(false, 'hrac@example.test')).toBeNull();
    expect(shellI18nKeys()).toContain('ui.title.signed_in_as');
  });

  it('sits at the bottom of the title screen, centred under the menu (shell.css)', () => {
    const css = readFileSync(new URL('../styles/shell.css', import.meta.url), 'utf8');
    const rule = /\.title__account\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/position:\s*absolute/);
    expect(rule).toMatch(/bottom:/);
    expect(rule).toMatch(/grid-column:\s*1/);
    expect(rule).toMatch(/text-align:\s*center/);
    expect(rule).toMatch(/text-overflow:\s*ellipsis/);
  });
});
