import { beforeEach, expect, it } from 'vitest';
import { installFakeDocument, type FakeElement } from '../admin/test-dom';
import { createInstallNote, INSTALL_NOTE_KEY, PLAYED_KEY } from './install-note';

beforeEach(() => installFakeDocument());

const memory = () => {
  const kept = new Map<string, string>();
  return {
    kept,
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
};
const t = (key: string) => key;

it('tells an iPad how the game gets on its home screen, until it is closed for good', () => {
  const storage = memory();
  const make = () =>
    createInstallNote({ t, hint: 'ipad', storage }) as unknown as FakeElement | null;
  const note = make();
  expect(note?.textContent).toContain('ui.fullscreen.install_ipad');
  // Seen is not closed.
  expect(make()).not.toBeNull();
  const close = note?.children.at(-1);
  expect(close?.getAttribute('aria-label')).toBe('ui.touch.install_close');
  close?.click();
  expect([...storage.kept.keys()]).toEqual([INSTALL_NOTE_KEY]);
  expect(make()).toBeNull();
});

it('says nothing on a computer and in the icon, and works without a storage', () => {
  for (const hint of ['safari', 'chromium', null] as const)
    expect(createInstallNote({ t, hint, storage: null })).toBeNull();
  const note = createInstallNote({
    t,
    hint: 'ipad',
    storage: null,
  }) as unknown as FakeElement | null;
  expect(() => note?.children.at(-1)?.click()).not.toThrow();
});

it('G1: tells a guest to get an account first', () => {
  const note = createInstallNote({ t, hint: 'ipad', storage: null, guest: true });
  expect((note as unknown as FakeElement).textContent).toContain('ui.guest.install_note');
});

it('tells an iPhone in its own words, and only after the first game', () => {
  const storage = memory();
  const make = (guest = false) =>
    createInstallNote({ t, hint: 'iphone', storage, guest }) as unknown as FakeElement | null;
  expect(make()).toBeNull();
  storage.setItem(PLAYED_KEY, '1');
  expect(make()?.textContent).toContain('ui.fullscreen.install_iphone');
  // The icon does not know the guest of the browser.
  expect(make(true)?.textContent).toContain('ui.guest.install_note');
  make()?.children.at(-1)?.click();
  expect(make()).toBeNull();
});
