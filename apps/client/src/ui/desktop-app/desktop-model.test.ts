/// <reference types="node" />
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseDesktopRelease, type DesktopRelease } from '../../desktop/release';
import type { Translate } from '../../i18n/translator';
import { desktopNoteKey, desktopOffer, packageModels } from './desktop-model';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const release = parseDesktopRelease(
  read('../../../../../desktop/test/latest.example.json'),
) as DesktopRelease;
const echo: Translate = (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key);

describe('desktopOffer', () => {
  it('is a download in a browser and an update only in an older app', () => {
    const shell = (version: string) => desktopOffer(release, { kind: 'shell', version });
    expect(desktopOffer(release, { kind: 'browser', system: 'win' })).toEqual({
      kind: 'download',
      system: 'win',
      release,
    });
    expect(shell('0.9.9')).toEqual({ kind: 'update', version: '1.0.0' });
    expect(shell('1.0.0')).toBeNull();
    expect(shell('1.0.1')).toBeNull();
    expect(desktopOffer(release, { kind: 'other' })).toBeNull();
    expect(desktopOffer(null, { kind: 'browser', system: 'mac' })).toBeNull();
  });
});

describe('desktopNoteKey', () => {
  it('answers the handed out address wherever no panel can open', () => {
    const other = { kind: 'other' } as const;
    const browser = { kind: 'browser', system: 'mac' } as const;
    expect(desktopNoteKey(null, other)).toBe('ui.desktop.other_system');
    expect(desktopNoteKey(release, other)).toBe('ui.desktop.other_system');
    expect(desktopNoteKey(null, browser)).toBe('ui.desktop.unavailable');
    expect(desktopNoteKey(release, browser)).toBeNull();
    expect(desktopNoteKey(null, { kind: 'shell', version: '1.0.0' })).toBeNull();
  });
});

describe('packageModels', () => {
  const ids = (detected: 'mac' | 'win') =>
    packageModels(release, detected, echo).map(({ id }) => id);

  it('lists every package, the detected system first and Apple chips before Intel', () => {
    expect(ids('mac')).toEqual(['mac-arm64', 'mac-x64', 'win-x64']);
    expect(ids('win')).toEqual(['win-x64', 'mac-arm64', 'mac-x64']);
  });

  it('links the files of the release with their size and the first start of their system', () => {
    expect(packageModels(release, 'win', echo)[0]).toMatchObject({
      url: '/download/RonnAge-1.0.0-win-x64-setup.exe',
      size: 'ui.desktop.size {"size":103}',
      firstStart: 'ui.desktop.first_start.win',
    });
  });
});

describe('texts', () => {
  it('the interface uses exactly the required keys', () => {
    const list = read('../../../../../tools/content-build/src/desktop-i18n-keys.ts');
    const required = new Set([...list.matchAll(/'(ui\.desktop\.[a-z0-9_.]+)'/g)].map((m) => m[1]));
    const used = new Set<string>();
    const note: Translate = (key) => (used.add(key), key);
    packageModels(release, 'mac', note);
    for (const file of readdirSync(new URL('.', import.meta.url))) {
      if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
      for (const [, key = ''] of read(`./${file}`).matchAll(/'(ui\.desktop\.[a-z0-9_.]+)'/g)) {
        used.add(key);
      }
    }
    expect([...used].sort()).toEqual([...required].sort());
  });
});
