/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  DESKTOP_LATEST_URL,
  isDesktopPage,
  isNewerVersion,
  loadDesktopRelease,
  parseDesktopRelease,
} from './release';

/** Written by desktop/scripts/release.js; desktop/test/release.test.js checks it has the same shape. */
const text = readFileSync(
  new URL('../../../../desktop/test/latest.example.json', import.meta.url),
  'utf8',
);
interface Draft {
  version: string;
  date: string;
  notes?: string;
  packages: Record<string, { file: string; size: number; sha256: string }>;
}
const changed = (change: (value: Draft) => void): string => {
  const value = JSON.parse(text) as Draft;
  change(value);
  return JSON.stringify(value);
};
const win = (value: Draft) => value.packages['win-x64']!;

describe('parseDesktopRelease', () => {
  it('reads what the release script writes', () => {
    expect(parseDesktopRelease(text)).toEqual(JSON.parse(text));
    // A newer script may add something.
    expect(parseDesktopRelease(changed((value) => (value.notes = 'x')))).not.toBeNull();
  });

  it('takes nothing incomplete, foreign or too long', () => {
    const bad: Record<string, string> = {
      'index.html of vite dev': '<!doctype html><html></html>',
      empty: '',
      null: 'null',
      cut: text.slice(0, -10),
      long: `${text}${' '.repeat(5_000)}`,
      'missing package': changed((value) => delete value.packages['mac-x64']),
      version: changed((value) => (value.version = '1.0.0-beta')),
      date: changed((value) => (value.date = 'dnes')),
      size: changed((value) => (win(value).size = 0)),
      sha: changed((value) => (win(value).sha256 = 'abc')),
    };
    for (const file of [
      '../../evil.exe',
      'https://evil.example/RonnAge-1.0.0-win-x64-setup.exe',
      '//evil.example/x-win-x64-setup.exe',
      'RonnAge-1.0.0-win-x64-setup.exe?x=1',
      'RonnAge-1.0.0-mac-x64.dmg',
    ]) {
      bad[file] = changed((value) => (win(value).file = file));
    }
    for (const [name, value] of Object.entries(bad)) {
      expect(parseDesktopRelease(value), name).toBeNull();
    }
  });
});

describe('loadDesktopRelease', () => {
  const answer = (body: string, status = 200) =>
    vi.fn(() => Promise.resolve(new Response(body, { status })));

  it('asks without the login and always for the current file', async () => {
    const fetchFile = answer(text);
    expect((await loadDesktopRelease(fetchFile))?.version).toBe('1.0.0');
    expect(fetchFile).toHaveBeenCalledWith(
      DESKTOP_LATEST_URL,
      expect.objectContaining({ cache: 'no-cache', credentials: 'omit' }),
    );
  });

  it('never rejects', async () => {
    expect(await loadDesktopRelease(answer(text, 404))).toBeNull();
    expect(await loadDesktopRelease(answer('nonsense'))).toBeNull();
    expect(await loadDesktopRelease(() => Promise.reject(new TypeError('offline')))).toBeNull();
    const timeout = () => Promise.reject(new DOMException('late', 'TimeoutError'));
    expect(await loadDesktopRelease(timeout)).toBeNull();
  });
});

describe('isNewerVersion', () => {
  it('compares by numbers', () => {
    for (const [offered, current, newer] of [
      ['1.0.1', '1.0.0', true],
      ['1.10.0', '1.9.9', true],
      ['2.0.0', '1.9.9', true],
      ['1.0.0', '1.0.0', false],
      ['1.0.0', '1.0.1', false],
      ['1.9.9', '2.0.0', false],
      ['nonsense', '1.0.0', false],
      ['1.0.1', 'dev', false],
    ] as const) {
      expect(isNewerVersion(offered, current), `${offered} > ${current}`).toBe(newer);
    }
  });
});

describe('isDesktopPage', () => {
  it('is only the title screen with the word', () => {
    expect(isDesktopPage({ pathname: '/', hash: '#download' })).toBe(true);
    expect(isDesktopPage({ pathname: '/', hash: '' })).toBe(false);
    expect(isDesktopPage({ pathname: '/reset-password', hash: '#download' })).toBe(false);
  });
});
