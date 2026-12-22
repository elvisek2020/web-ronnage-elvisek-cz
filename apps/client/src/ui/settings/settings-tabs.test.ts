/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  SETTINGS_TABS,
  SETTINGS_TABS_LABEL_KEY,
  SETTINGS_TAB_LABEL_KEYS,
  isSettingsTab,
  openingSettingsTab,
  rememberSettingsTab,
  rememberedSettingsTab,
  resetRememberedSettingsTab,
  tabKeyTarget,
} from './settings-tabs';

function requiredKeys(file: string): Set<string> {
  const source = readFileSync(
    new URL(`../../../../../tools/content-build/src/${file}`, import.meta.url),
    'utf8',
  );
  return new Set(
    [...source.matchAll(/'((?:ui|error)\.[a-z_.]+)'/g)].map((match) => match[1] ?? ''),
  );
}

afterEach(() => resetRememberedSettingsTab());

describe('settings tabs (M4.11)', () => {
  it('lists the five tabs in display order with required labels', () => {
    expect(SETTINGS_TABS).toEqual(['graphics', 'audio', 'interface', 'controls', 'camera']);
    const required = new Set([
      ...requiredKeys('shell-i18n-keys.ts'),
      ...requiredKeys('nav-i18n-keys.ts'),
      ...requiredKeys('lobby-hud-i18n-keys.ts'),
    ]);
    for (const tab of SETTINGS_TABS) {
      expect(required, tab).toContain(SETTINGS_TAB_LABEL_KEYS[tab]);
    }
    expect(required).toContain(SETTINGS_TABS_LABEL_KEY);
  });

  it('arrow keys move on both axes and wrap', () => {
    expect(tabKeyTarget('ArrowDown', 'graphics')).toBe('audio');
    expect(tabKeyTarget('ArrowRight', 'graphics')).toBe('audio');
    expect(tabKeyTarget('ArrowUp', 'audio')).toBe('graphics');
    expect(tabKeyTarget('ArrowLeft', 'audio')).toBe('graphics');
    expect(tabKeyTarget('ArrowDown', 'camera')).toBe('graphics');
    expect(tabKeyTarget('ArrowUp', 'graphics')).toBe('camera');
  });

  it('Home and End jump to the first and the last tab', () => {
    expect(tabKeyTarget('Home', 'controls')).toBe('graphics');
    expect(tabKeyTarget('End', 'audio')).toBe('camera');
  });

  it('other keys are not handled', () => {
    for (const key of ['Enter', ' ', 'Tab', 'Escape', 'a', 'PageDown']) {
      expect(tabKeyTarget(key, 'interface')).toBeNull();
    }
  });

  it('remembers the last tab for the page session (graphics by default)', () => {
    expect(rememberedSettingsTab()).toBe('graphics');
    expect(openingSettingsTab()).toBe('graphics');
    rememberSettingsTab('controls');
    expect(rememberedSettingsTab()).toBe('controls');
    expect(openingSettingsTab()).toBe('controls');
    expect(openingSettingsTab(null)).toBe('controls');
  });

  it('an explicit initial tab wins over the memory and an invalid one is ignored', () => {
    rememberSettingsTab('audio');
    expect(openingSettingsTab('camera')).toBe('camera');
    expect(openingSettingsTab('bogus' as never)).toBe('audio');
    rememberSettingsTab('bogus' as never);
    expect(rememberedSettingsTab()).toBe('audio');
  });

  it('isSettingsTab accepts only known ids', () => {
    expect(isSettingsTab('interface')).toBe(true);
    expect(isSettingsTab('chat')).toBe(false);
    expect(isSettingsTab(3)).toBe(false);
    expect(isSettingsTab(undefined)).toBe(false);
  });
});
