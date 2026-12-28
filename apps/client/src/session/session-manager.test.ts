import type { SessionResponse } from '@ronnage/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import {
  REFRESH_CONFLICT_RETRY_MS,
  REFRESH_RETRY_MS,
  SessionManager,
  refreshDelayMs,
  type SessionApi,
  type SessionManagerOptions,
} from './session-manager';

const ACCOUNT = {
  id: '0b8f7a7e-4c55-4d7c-9a51-2f3e4d5c6b7a',
  email: 'hrac@example.test',
  emailVerified: true,
};
/** G1. */
const GUEST = {
  id: '5f0d3c1b-4c55-4d7c-9a51-2f3e4d5c6b7a',
  email: '',
  emailVerified: false,
  guest: true,
} as const;
const HOST = {
  id: '6a1e4d2c-4c55-4d7c-9a51-2f3e4d5c6b7a',
  name: 'HostTichýRys',
  classId: 'class.warden',
  level: 1,
  zoneId: 'zone.greenhollow',
  appearance: {},
  nameGiven: true,
} as const;
const CREDENTIALS = { email: ACCOUNT.email, password: 'tajne-heslo-1' };

const session = (accessToken: string, expiresInS = 900): SessionResponse => ({
  accessToken,
  expiresInS,
  account: ACCOUNT,
});
const expired = () => new ApiError(401, 'session_expired', 'error.session_expired');
const conflict = () => new ApiError(409, 'refresh_conflict', 'error.session_expired');
const offline = () => new ApiError(0, 'network', 'error.server_unavailable');

function fakeApi() {
  return {
    login: vi.fn<SessionApi['login']>(() => Promise.resolve(session('login-token'))),
    register: vi.fn<SessionApi['register']>(() => Promise.resolve({ account: ACCOUNT })),
    refresh: vi.fn<SessionApi['refresh']>(),
    logout: vi.fn<SessionApi['logout']>(() => Promise.resolve()),
    startGuest: vi.fn<SessionApi['startGuest']>(() =>
      Promise.resolve({ ...session('guest-token'), account: GUEST, character: HOST }),
    ),
  };
}

function setup() {
  const api = fakeApi();
  const onExpired = vi.fn<NonNullable<SessionManagerOptions['onExpired']>>();
  const manager = new SessionManager({ api, onExpired });
  return { api, onExpired, manager };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('refreshDelayMs', () => {
  it('refreshes a minute before expiry, but not before half the lifetime', () => {
    expect(refreshDelayMs(900)).toBe(840_000);
    expect(refreshDelayMs(60)).toBe(30_000);
  });
});

describe('SessionManager', () => {
  it('restores the session from the refresh cookie and keeps the token in memory', async () => {
    const { api, manager } = setup();
    api.refresh.mockResolvedValueOnce(session('restored'));
    await expect(manager.restore()).resolves.toBe(true);
    expect(manager.isAuthenticated).toBe(true);
    expect(manager.accessToken).toBe('restored');
    expect(manager.account).toEqual(ACCOUNT);
  });

  it('restore resolves false without a valid cookie and rejects when offline', async () => {
    const { api, manager, onExpired } = setup();
    api.refresh.mockRejectedValueOnce(expired());
    await expect(manager.restore()).resolves.toBe(false);
    expect(manager.isAuthenticated).toBe(false);
    expect(onExpired).not.toHaveBeenCalled();

    api.refresh.mockRejectedValueOnce(offline());
    await expect(manager.restore()).rejects.toMatchObject({ code: 'network' });
  });

  it('schedules a refresh 60 s before the access token expires', async () => {
    const { api, manager } = setup();
    api.refresh.mockResolvedValue(session('refreshed'));
    await manager.login(CREDENTIALS);
    expect(manager.accessToken).toBe('login-token');

    await vi.advanceTimersByTimeAsync(839_999);
    expect(api.refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(api.refresh).toHaveBeenCalledTimes(1);
    expect(manager.accessToken).toBe('refreshed');

    // And again for the new token.
    await vi.advanceTimersByTimeAsync(840_000);
    expect(api.refresh).toHaveBeenCalledTimes(2);
  });

  it('waits 500 ms and retries once after 409 refresh_conflict', async () => {
    const { api, manager } = setup();
    api.refresh.mockRejectedValueOnce(conflict()).mockResolvedValueOnce(session('second'));
    const restoring = manager.restore();
    await vi.advanceTimersByTimeAsync(REFRESH_CONFLICT_RETRY_MS - 1);
    expect(api.refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(restoring).resolves.toBe(true);
    expect(api.refresh).toHaveBeenCalledTimes(2);
    expect(manager.accessToken).toBe('second');
  });

  it('gives up after a second conflict', async () => {
    const { api, manager } = setup();
    api.refresh.mockRejectedValue(conflict());
    const restoring = manager.restore();
    await vi.advanceTimersByTimeAsync(REFRESH_CONFLICT_RETRY_MS);
    await expect(restoring).resolves.toBe(false);
    expect(api.refresh).toHaveBeenCalledTimes(2);
  });

  it('shares one request between concurrent refreshes', async () => {
    const { api, manager } = setup();
    await manager.login(CREDENTIALS);
    api.refresh.mockResolvedValue(session('shared'));
    const results = await Promise.all([manager.refresh(), manager.refresh()]);
    expect(results).toEqual([true, true]);
    expect(api.refresh).toHaveBeenCalledTimes(1);
  });

  it('drops the session and reports why when the refresh cookie is no longer valid', async () => {
    const { api, manager, onExpired } = setup();
    await manager.login(CREDENTIALS);
    api.refresh.mockRejectedValueOnce(expired());
    await vi.advanceTimersByTimeAsync(840_000);
    expect(manager.isAuthenticated).toBe(false);
    expect(manager.accessToken).toBeNull();
    expect(onExpired).toHaveBeenCalledWith('error.session_expired', ACCOUNT);
  });

  it('keeps the session and retries later when the server is unreachable', async () => {
    const { api, manager, onExpired } = setup();
    await manager.login(CREDENTIALS);
    api.refresh.mockRejectedValueOnce(offline()).mockResolvedValueOnce(session('later'));
    await vi.advanceTimersByTimeAsync(840_000);
    expect(manager.isAuthenticated).toBe(true);
    expect(manager.accessToken).toBe('login-token');
    await vi.advanceTimersByTimeAsync(REFRESH_RETRY_MS);
    expect(manager.accessToken).toBe('later');
    expect(onExpired).not.toHaveBeenCalled();
  });

  it('renew says for sure whether the session is over: a server that is away is no answer', async () => {
    const { api, manager, onExpired } = setup();
    await manager.login(CREDENTIALS);
    api.refresh.mockRejectedValueOnce(offline());
    await expect(manager.renew()).rejects.toThrow();
    expect(manager.isAuthenticated).toBe(true);
    api.refresh.mockResolvedValueOnce(session('later'));
    await expect(manager.renew()).resolves.toBe(true);
    expect(onExpired).not.toHaveBeenCalled();
    api.refresh.mockRejectedValueOnce(expired());
    await expect(manager.renew()).resolves.toBe(false);
    expect(onExpired).toHaveBeenCalledTimes(1);
  });

  it('freshAccessToken refreshes a token that is about to expire', async () => {
    const { api, manager } = setup();
    api.login.mockResolvedValueOnce(session('short', 900));
    await manager.login(CREDENTIALS);
    await expect(manager.freshAccessToken()).resolves.toBe('short');
    expect(api.refresh).not.toHaveBeenCalled();

    // Timers throttled in a background tab: the scheduled refresh did not run yet.
    vi.setSystemTime(Date.now() + 850_000);
    api.refresh.mockResolvedValueOnce(session('fresh'));
    await expect(manager.freshAccessToken()).resolves.toBe('fresh');
  });

  it('withAccessToken refreshes once and retries after 401 unauthorized', async () => {
    const { api, manager } = setup();
    await manager.login(CREDENTIALS);
    api.refresh.mockResolvedValueOnce(session('renewed'));
    const call = vi
      .fn<(token: string) => Promise<string>>()
      .mockRejectedValueOnce(new ApiError(401, 'unauthorized', 'error.unauthorized'))
      .mockResolvedValueOnce('ok');
    await expect(manager.withAccessToken(call)).resolves.toBe('ok');
    expect(call.mock.calls.map(([token]) => token)).toEqual(['login-token', 'renewed']);
  });

  it('withAccessToken rejects as unauthorized when logged out', async () => {
    const { manager } = setup();
    await expect(manager.withAccessToken(() => Promise.resolve(1))).rejects.toMatchObject({
      status: 401,
      code: 'unauthorized',
    });
  });

  it('register creates the account and logs in with the same credentials', async () => {
    const { api, manager } = setup();
    await expect(manager.register(CREDENTIALS)).resolves.toEqual(ACCOUNT);
    expect(api.register).toHaveBeenCalledWith(CREDENTIALS);
    expect(api.login).toHaveBeenCalledWith(CREDENTIALS);
    expect(manager.isAuthenticated).toBe(true);
  });

  it('updateAccount replaces the cached account and keeps the token (M4.1)', async () => {
    const { api, manager } = setup();
    manager.updateAccount({ ...ACCOUNT, emailVerified: false });
    expect(manager.account).toBeNull();

    api.login.mockResolvedValueOnce({
      ...session('login-token'),
      account: { ...ACCOUNT, emailVerified: false },
    });
    await manager.login(CREDENTIALS);
    expect(manager.account?.emailVerified).toBe(false);

    manager.updateAccount({ ...ACCOUNT, emailVerified: true });
    expect(manager.account).toEqual(ACCOUNT);
    expect(manager.accessToken).toBe('login-token');
    expect(manager.isAuthenticated).toBe(true);

    // A view of another account (e.g. a stale answer after re-login) is ignored.
    manager.updateAccount({ ...ACCOUNT, id: 'ffffffff-4c55-4d7c-9a51-2f3e4d5c6b7a' });
    expect(manager.account?.id).toBe(ACCOUNT.id);

    // The scheduled refresh still runs with the kept expiry.
    api.refresh.mockResolvedValueOnce(session('renewed'));
    await vi.advanceTimersByTimeAsync(840_000);
    expect(manager.accessToken).toBe('renewed');
  });

  it('logout forgets the session, stops refreshing and ignores server failures', async () => {
    const { api, manager, onExpired } = setup();
    await manager.login(CREDENTIALS);
    api.logout.mockRejectedValueOnce(offline());
    await manager.logout();
    expect(api.logout).toHaveBeenCalledTimes(1);
    expect(manager.isAuthenticated).toBe(false);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(api.refresh).not.toHaveBeenCalled();
    expect(onExpired).not.toHaveBeenCalled();
  });

  it('G1: a new guest is signed in like after a login', async () => {
    const { api, manager } = setup();
    await expect(manager.startGuest({ classId: 'class.warden' })).resolves.toEqual(HOST);
    expect(manager.account).toEqual(GUEST);
    expect(manager.accessToken).toBe('guest-token');
    api.refresh.mockResolvedValueOnce({ ...session('renewed'), account: GUEST });
    await vi.advanceTimersByTimeAsync(840_000);
    expect(manager.accessToken).toBe('renewed');
  });

  it('G1: a renewal that brings somebody else ends the session, for a player and for a guest', async () => {
    const other = { ...ACCOUNT, id: 'ffffffff-4c55-4d7c-9a51-2f3e4d5c6b7a' };
    for (const [who, begin] of [
      [ACCOUNT, (manager: SessionManager) => manager.login(CREDENTIALS)],
      [GUEST, (manager: SessionManager) => manager.startGuest({ classId: 'class.warden' })],
    ] as const) {
      const { api, manager, onExpired } = setup();
      await begin(manager);
      api.refresh.mockResolvedValueOnce({ ...session('foreign'), account: other });
      const call = vi.fn(() => Promise.resolve(1));
      await expect(manager.refresh()).resolves.toBe(false);
      expect(onExpired.mock.calls).toEqual([['error.session_replaced', who]]);
      expect(manager.account).toBeNull();
      // Nothing goes out with the token of the other one, and his cookie is left alone.
      await expect(manager.withAccessToken(call)).rejects.toMatchObject({ code: 'unauthorized' });
      expect(call).not.toHaveBeenCalled();
      expect(api.logout).not.toHaveBeenCalled();
    }
  });

  it('G1: the renewal after the turn brings the same account as a player', async () => {
    const { api, manager, onExpired } = setup();
    await manager.startGuest({ classId: 'class.warden' });
    const turned = { ...ACCOUNT, id: GUEST.id };
    api.refresh.mockResolvedValueOnce({ ...session('player'), account: turned });
    await expect(manager.refresh()).resolves.toBe(true);
    expect(manager.account).toEqual(turned);
    expect(onExpired).not.toHaveBeenCalled();
  });

  it('discards a refresh that resolves after logout', async () => {
    const { api, manager } = setup();
    await manager.login(CREDENTIALS);
    let resolve: (value: SessionResponse) => void = () => {};
    api.refresh.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const refreshing = manager.refresh();
    await manager.logout();
    resolve(session('late'));
    await expect(refreshing).resolves.toBe(false);
    expect(manager.accessToken).toBeNull();
  });
});
