import { readFileSync } from 'node:fs';
import type { SessionResponse } from '@ronnage/protocol';
import { describe, expect, it, vi } from 'vitest';
import { ApiClient, type FetchLike } from '../api';
import { createApiClient, IconApiClient, ICON_STORAGE_KEY, type IconStorage } from './icon-sign-in';
import { SessionManager } from './session-manager';

const CREDENTIALS = { email: 'hrac@example.test', password: 'tajne-heslo-1' };
const session: SessionResponse = {
  accessToken: 'token',
  expiresInS: 900,
  account: {
    id: '0b8f7a7e-4c55-4d7c-9a51-2f3e4d5c6b7a',
    email: CREDENTIALS.email,
    emailVerified: true,
  },
};

function icon(stored: string | null = null) {
  const data = new Map<string, string>(stored === null ? [] : [[ICON_STORAGE_KEY, stored]]);
  const storage: IconStorage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  };
  const answers: { status: number; body: unknown }[] = [];
  const fetch = vi.fn<FetchLike>(() => {
    const { status, body } = answers.shift() ?? { status: 200, body: session };
    return Promise.resolve(Response.json(body, { status }));
  });
  /** One start of the icon: a new page, the same storage. */
  const start = () => new SessionManager({ api: new IconApiClient(storage, { fetch }) });
  const asked = () => fetch.mock.calls.map(([path]) => path);
  return { data, storage, fetch, answers, start, asked };
}

describe('the icon on the home screen', () => {
  it('never uses the sign-in Safari copied into it and says why', async () => {
    const pad = icon();
    // The title screen shows the text of the error as its notice (`App.boot`).
    await expect(pad.start().restore()).rejects.toMatchObject({
      i18nKey: 'ui.title.icon_sign_in',
    });
    // Opened again without a login: still not.
    await expect(pad.start().restore()).rejects.toMatchObject({ status: 0 });
    expect(pad.fetch).not.toHaveBeenCalled();
    expect(pad.data.size).toBe(0);
  });

  it('after one login it renews its own sign-in, also after a new start', async () => {
    const pad = icon();
    const first = pad.start();
    await first.login(CREDENTIALS);
    await expect(first.refresh()).resolves.toBe(true);
    await expect(pad.start().restore()).resolves.toBe(true);
    expect(pad.asked()).toEqual(['/api/auth/login', '/api/auth/refresh', '/api/auth/refresh']);
  });

  it('G1: a guest of the icon has a cookie of its own as well', async () => {
    const pad = icon();
    pad.answers.push({
      status: 201,
      body: {
        ...session,
        account: { ...session.account, email: '', emailVerified: false, guest: true },
        character: {
          id: session.account.id,
          name: 'HostTichýRys',
          classId: 'class.warden',
          level: 1,
          zoneId: 'zone.greenhollow',
          nameGiven: true,
        },
      },
    });
    await pad.start().startGuest({ classId: 'class.warden' });
    await expect(pad.start().restore()).resolves.toBe(true);
    expect(pad.asked()).toEqual(['/api/guest', '/api/auth/refresh']);
  });

  it('a refused login changes nothing', async () => {
    const pad = icon();
    pad.answers.push({
      status: 401,
      body: { error: { code: 'invalid_credentials', i18nKey: 'error.invalid_credentials' } },
    });
    await expect(pad.start().login(CREDENTIALS)).rejects.toThrow();
    await expect(pad.start().restore()).rejects.toMatchObject({
      i18nKey: 'ui.title.icon_sign_in',
    });
    expect(pad.asked()).toEqual(['/api/auth/login']);
  });

  it('a storage that keeps nothing holds for the page', async () => {
    const pad = icon();
    pad.storage.setItem = () => undefined;
    const page = pad.start();
    await page.login(CREDENTIALS);
    await expect(page.refresh()).resolves.toBe(true);
  });
});

describe('createApiClient', () => {
  const { storage } = icon();
  it('is the ordinary client everywhere but in the icon', () => {
    for (const client of [
      { maxTouchPoints: 0 }, // Chrome, the desktop app
      { maxTouchPoints: 5, standalone: false }, // Safari on an iPad
      { maxTouchPoints: 0, standalone: true }, // the Dock of a Mac
    ]) {
      const api = createApiClient(client, storage);
      expect(api).toBeInstanceOf(ApiClient);
      expect(api).not.toBeInstanceOf(IconApiClient);
    }
    expect(createApiClient({ maxTouchPoints: 5, standalone: true }, storage)).toBeInstanceOf(
      IconApiClient,
    );
  });
});

it('the icon opens the title screen, not the address it was made from', () => {
  const manifest = new URL('../../public/site.webmanifest', import.meta.url);
  expect(JSON.parse(readFileSync(manifest, 'utf8'))).toMatchObject({
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'fullscreen',
  });
});
