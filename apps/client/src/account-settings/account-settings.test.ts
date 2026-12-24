import type { StoredSettingsSection } from '@ronnage/protocol';
import { mergeFogData } from '@ronnage/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import { createChatSettingsStore } from '../chat/chat-settings';
import { trackingKey } from '../quests/quest-tracking';
import { DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY } from '../settings/settings-schema';
import { createSettingsStore } from '../settings/settings-store';
import { createFog, encodeFog, revealAround, type FogGrid } from '../ui/nav/fog';
import { fogStorageKey } from '../ui/nav/nav-storage';
import { withAutoLoot, withInvert, withUiScale, withVolume } from '../ui/settings/settings-model';
import { tutorialStorageKey } from '../ui/tutorial/tutorial-storage';
import { createAccountSettings } from './account-settings';
import { SYNC_STORAGE_KEY, type AccountSettings, type AccountSettingsApi } from './contracts';
import { createSyncedStorage } from './synced-storage';

const ANNA = '00000000-0000-4000-8000-00000000000a';
const BOB = '00000000-0000-4000-8000-00000000000b';
const HERO = '11111111-1111-4111-8111-111111111111';
const ZONE = 'zone.greenhollow';
const DAY = 24 * 3600 * 1000;
/** A record of the tracked quests. */
const tracks = (...tracked: string[]) =>
  JSON.stringify({ v: 1, tracked, folded: false, picked: null });

type Item = Parameters<AccountSettingsApi['save']>[1][number];
interface Row {
  format: number;
  at: number;
  data: Record<string, unknown>;
}

/** The rules of `account-settings/rules.ts` on the server. */
class FakeServer {
  readonly accounts = new Map<string, Map<string, Row>>();
  readonly deleted = new Set<string>();
  saves: Item[][] = [];
  online = true;
  stallMs = 0;
  refuse: string | null = null;
  /** The fog it holds instead of the union (over the limit). */
  keepsFog: Record<string, unknown> | null = null;

  rows(account: string): Map<string, Row> {
    const rows = this.accounts.get(account) ?? new Map<string, Row>();
    this.accounts.set(account, rows);
    return rows;
  }

  private view(key: string, row: Row): StoredSettingsSection {
    const [section = '', characterId] = key.split(':');
    return {
      section,
      ...(characterId ? { characterId } : {}),
      format: row.format,
      ageMs: Date.now() - row.at,
      data: structuredClone(row.data),
    };
  }

  api(account: () => string | null, cut: () => boolean): AccountSettingsApi {
    const check = async (expected: string) => {
      if (this.stallMs > 0) await new Promise((done) => setTimeout(done, this.stallMs));
      else await Promise.resolve();
      if (!this.online || cut()) throw new ApiError(0, 'network_error', 'x');
      const id = account();
      if (id === null) throw new ApiError(401, 'unauthorized', 'x');
      if (id !== expected) throw new ApiError(403, 'forbidden', 'x'); // `App.requireAccount`
      return id;
    };
    return {
      load: async (expected) => {
        const id = await check(expected);
        return [...this.rows(id)].map(([key, row]) => this.view(key, row));
      },
      save: async (expected, items) => {
        const id = await check(expected);
        if (items.some(({ section }) => section === this.refuse)) {
          throw new ApiError(400, 'invalid_request', 'x');
        }
        this.saves.push(structuredClone([...items]));
        return items.flatMap((item) => {
          if (item.characterId && this.deleted.has(item.characterId)) return [];
          const key = item.characterId ? `${item.section}:${item.characterId}` : item.section;
          const rows = this.rows(id);
          const old = rows.get(key);
          const input = { format: item.format, at: Date.now() - item.ageMs, data: item.data };
          let winner: Row = input;
          if (old && old.format !== input.format) winner = old.format > input.format ? old : input;
          else if (item.section === 'fog' && this.keepsFog) {
            winner = { format: 1, at: input.at, data: this.keepsFog };
          } else if (old && item.section === 'fog') {
            const data = { ...mergeFogData(old.data, input.data) };
            winner = { ...old, data, at: Math.max(old.at, input.at) };
          } else if (old && old.at >= input.at) winner = old;
          rows.set(key, structuredClone(winner));
          return [this.view(key, winner)];
        });
      },
    };
  }
}

class FakeStorage {
  readonly map = new Map<string, string>();
  full = false;
  get length() {
    return this.map.size;
  }
  key = (index: number) => [...this.map.keys()][index] ?? null;
  getItem = (key: string) => this.map.get(key) ?? null;
  setItem = (key: string, value: string) => {
    if (this.full) throw new Error('quota');
    this.map.set(key, value);
  };
  removeItem = (key: string) => void this.map.delete(key);
  clear = () => this.map.clear();
}

/** One browser; `open()` = a fresh page over the same storage, told about the writes of the others. */
function browser(server: FakeServer, raw: FakeStorage | null = new FakeStorage(), skewMs = 0) {
  const pages: EventTarget[] = [];
  /** False = the event of a write is still on its way. */
  const tabs = { told: true };
  const tell = (from: EventTarget, key: string) => {
    if (!tabs.told) return;
    for (const page of pages) {
      if (page !== from) page.dispatchEvent(Object.assign(new Event('storage'), { key }));
    }
  };
  /** What a page sees of the storage of the browser. */
  const shared = (from: EventTarget): Storage | null =>
    raw && {
      get length() {
        return raw.length;
      },
      key: raw.key,
      getItem: raw.getItem,
      setItem(key: string, value: string) {
        const before = raw.getItem(key);
        raw.setItem(key, value);
        if (before !== value) tell(from, key);
      },
      removeItem(key: string) {
        const before = raw.getItem(key);
        raw.removeItem(key);
        if (before !== null) tell(from, key);
      },
      clear: raw.clear,
    };
  const open = () => {
    let account: string | null = null;
    let cut = false;
    const events = new EventTarget();
    pages.push(events);
    const synced = createSyncedStorage(shared(events));
    const settings = createSettingsStore({ storage: synced.storage });
    const chat = createChatSettingsStore({ storage: synced.storage });
    const sync: AccountSettings = createAccountSettings({
      synced,
      settings,
      chat,
      tutorialVersion: 1,
      api: server.api(
        () => account,
        () => cut,
      ),
      events,
      now: () => Date.now() + skewMs,
    });
    return {
      storage: synced.storage,
      settings,
      chat,
      sync,
      async signIn(id: string, characters: string[] | null = [HERO]) {
        account = id;
        await sync.signedIn(id, characters);
        await vi.advanceTimersByTimeAsync(0);
      },
      /** The shared cookie renewed the token of this page for another account. */
      renewedAs(id: string) {
        account = id;
      },
      /** This device loses its connection, or has it again. */
      connected(on: boolean) {
        cut = !on;
        if (on) events.dispatchEvent(new Event('online'));
      },
      signOut() {
        sync.flush();
        sync.signedOut();
      },
      invert: (on: boolean) => settings.set(withInvert(settings.get(), on)),
      autoLoot: (on: boolean) => settings.set(withAutoLoot(settings.get(), on)),
    };
  };
  return { raw, tabs, open };
}

const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);

function walked(x: number, z: number, size = 1024): string {
  const fog: FogGrid = createFog(size, size);
  revealAround(fog, x, z, 40);
  return encodeFog(fog);
}

describe('settings that follow the player', () => {
  let server: FakeServer;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T12:00:00Z'));
    server = new FakeServer();
  });
  afterEach(() => vi.useRealTimers());

  it('a change on one device is there on the other, the device ones stay', async () => {
    const [mac, shell] = [browser(server).open(), browser(server).open()];
    await mac.signIn(ANNA);
    expect(server.saves).toEqual([]); // untouched defaults are nothing to store
    mac.invert(true);
    mac.chat.update({ fontSize: 'large' });
    mac.settings.set(withVolume(withUiScale(mac.settings.get(), 1.2), 'music', 5));
    expect(mac.sync.state).toBe('saving');
    await later(2000);
    expect(mac.sync.state).toBe('synced');
    expect(
      server.saves
        .flat()
        .map(({ section }) => section)
        .sort(),
    ).toEqual(['camera', 'chat']);

    await shell.signIn(ANNA);
    expect(shell.settings.get().camera.invert).toBe(true);
    expect(shell.chat.get().fontSize).toBe('large');
    expect(shell.settings.get().interface.uiScale).toBe(1);
    expect(shell.settings.get().audio).toEqual(DEFAULT_SETTINGS.audio);
    expect(server.saves).toHaveLength(1); // taking over sends nothing back
  });

  it('volume, quality and interface size send nothing', async () => {
    const mac = browser(server).open();
    await mac.signIn(ANNA);
    mac.settings.set(withVolume(mac.settings.get(), 'music', 5));
    mac.settings.set(withUiScale(mac.settings.get(), 1.2));
    await later(60_000);
    expect(server.saves).toEqual([]);
  });

  it('the newest change wins, whichever device comes first', async () => {
    const [a, b] = [browser(server), browser(server)];
    const [first, second] = [a.open(), b.open()];
    await first.signIn(ANNA);
    await second.signIn(ANNA);
    first.connected(false);
    first.invert(true); // older, still waiting
    await later(60_000);
    second.settings.set({
      ...second.settings.get(),
      camera: { ...DEFAULT_SETTINGS.camera, sensitivity: 2 },
    });
    await later(2000);
    expect(server.saves).toHaveLength(1);
    first.connected(true);
    await later(10);
    expect(server.saves).toHaveLength(2);
    // The older one learnt about the newer one from the answer to its own change.
    expect(first.settings.get().camera).toMatchObject({ sensitivity: 2, invert: false });
    expect(first.sync.state).toBe('synced');
  });

  it('a clock wrong by a day changes nothing about who was later', async () => {
    const [ahead, right] = [browser(server, new FakeStorage(), DAY).open(), browser(server).open()];
    await ahead.signIn(ANNA);
    await right.signIn(ANNA);
    ahead.invert(true);
    await later(5000);
    right.settings.set({
      ...right.settings.get(),
      camera: { ...DEFAULT_SETTINGS.camera, sensitivity: 2 },
    });
    await later(5000);
    await ahead.signIn(ANNA); // back in the lobby
    expect(ahead.settings.get().camera).toMatchObject({ sensitivity: 2, invert: false });
  });

  it('first device with history, then a fresh one; and the other way round', async () => {
    const old = browser(server);
    const before = old.open(); // played before there were settings in the account
    before.invert(true);
    before.storage.setItem(fogStorageKey(HERO, ZONE), walked(100, 100));
    before.storage.setItem(trackingKey(HERO), tracks('quest.a'));
    const history = old.open();
    await history.signIn(ANNA);
    await later(1000);
    const fresh = browser(server).open();
    await fresh.signIn(ANNA);
    expect(fresh.settings.get().camera.invert).toBe(true);
    expect(fresh.storage.getItem(trackingKey(HERO))).toBe(tracks('quest.a'));
    expect(fresh.storage.getItem(fogStorageKey(HERO, ZONE))).toBe(walked(100, 100));

    // Another browser with an older history of its own: the account wins, the fog is put together.
    const third = browser(server);
    const past = third.open();
    past.autoLoot(false);
    past.settings.set({ ...past.settings.get(), camera: { ...DEFAULT_SETTINGS.camera } });
    past.storage.setItem(fogStorageKey(HERO, ZONE), walked(800, 800));
    const now = third.open();
    await now.signIn(ANNA);
    await later(1000);
    expect(now.settings.get().camera.invert).toBe(true);
    const zones = { [ZONE]: JSON.parse(walked(100, 100)) as object };
    const both = mergeFogData(
      { zones },
      { zones: { [ZONE]: JSON.parse(walked(800, 800)) as object } },
    );
    expect(JSON.parse(now.storage.getItem(fogStorageKey(HERO, ZONE)) ?? '')).toEqual(
      both.zones[ZONE],
    );
    expect(server.rows(ANNA).get(`fog:${HERO}`)?.data).toEqual(both);
  });

  it('a fresh device that is slow to load never replaces the guide of the account', async () => {
    server.rows(ANNA).set(`tutorial:${HERO}`, {
      format: 1,
      at: Date.now() - DAY,
      data: { version: 1, done: ['move', 'run'], dismissed: true },
    });
    server.online = false;
    const fresh = browser(server).open();
    await fresh.signIn(ANNA);
    await fresh.sync.settled(1500);
    // The world starts the guide from the beginning and stores that.
    const key = tutorialStorageKey(HERO);
    fresh.storage.setItem(key, '{"version":1,"done":[],"dismissed":false}');
    server.online = true;
    await later(30_000);
    expect(server.saves).toEqual([]);
    await fresh.signIn(ANNA); // back in the lobby
    expect(JSON.parse(fresh.storage.getItem(key) ?? '')).toMatchObject({ dismissed: true });
  });

  it('entering waits for the account, but not for ever', async () => {
    server.rows(ANNA).set(`tracking:${HERO}`, {
      format: 1,
      at: Date.now(),
      data: { v: 1, tracked: ['quest.a'] },
    });
    server.stallMs = 800;
    const mac = browser(server).open();
    void mac.signIn(ANNA);
    let entered = false;
    void mac.sync.settled(1500).then(() => (entered = true));
    await later(799);
    expect(entered).toBe(false);
    await later(1);
    expect(entered).toBe(true);
    expect(mac.storage.getItem(trackingKey(HERO))).not.toBeNull();

    server.stallMs = 5000;
    const slow = browser(server).open();
    void slow.signIn(ANNA);
    entered = false;
    void slow.sync.settled(1500).then(() => (entered = true));
    await later(1500);
    expect(entered).toBe(true);
    // The world is built already: its records stay as they are until the lobby.
    await later(10_000);
    expect(slow.storage.getItem(trackingKey(HERO))).toBeNull();
  });

  it('works offline and catches up, also after the page was closed', async () => {
    const mac = browser(server);
    const page = mac.open();
    await page.signIn(ANNA);
    server.online = false;
    page.invert(true);
    await later(2000);
    expect(page.sync.state).toBe('offline');
    expect(page.settings.get().camera.invert).toBe(true);
    await later(DAY);
    server.online = true;
    const next = mac.open();
    await next.signIn(ANNA);
    await later(10);
    expect(server.rows(ANNA).get('camera')?.data).toMatchObject({ invert: true });
    expect(next.sync.state).toBe('synced');
  });

  it('a change made while signed out counts when the same player signs in', async () => {
    const mac = browser(server).open();
    await mac.signIn(ANNA);
    mac.signOut();
    expect(mac.sync.state).toBe('off');
    mac.invert(true);
    await later(60_000);
    expect(server.saves).toEqual([]);
    await mac.signIn(ANNA);
    await later(10);
    expect(server.rows(ANNA).get('camera')?.data).toMatchObject({ invert: true });
  });

  it('two accounts in one browser never mix, and each finds its own again', async () => {
    const page = browser(server).open();
    await page.signIn(ANNA);
    page.invert(true);
    page.chat.update({ fontSize: 'large' });
    page.signOut(); // sends what waits
    await later(10);
    expect(server.rows(ANNA).get('camera')?.data).toMatchObject({ invert: true });

    // Bob changes something before he signs in: not a change of Anna.
    page.autoLoot(false);
    await page.signIn(BOB, []);
    expect(page.settings.get().camera.invert).toBe(false);
    expect(page.chat.get().fontSize).toBe('medium');
    expect(page.settings.get().controls.autoLoot).toBe(true);
    page.settings.set({
      ...page.settings.get(),
      camera: { ...DEFAULT_SETTINGS.camera, sensitivity: 0.5 },
    });
    page.signOut();
    await later(10);

    server.online = false; // Anna gets her own back also without a connection
    await page.signIn(ANNA);
    expect(page.settings.get().camera).toMatchObject({ invert: true, sensitivity: 1 });
    expect(page.settings.get().controls.autoLoot).toBe(true);
    expect(page.chat.get().fontSize).toBe('large');
    server.online = true;
    await later(60_000);
    expect(server.rows(ANNA).has('controls')).toBe(false);
    expect(server.rows(BOB).get('camera')?.data).toMatchObject({ sensitivity: 0.5 });
    expect(server.rows(BOB).has('chat')).toBe(false);
  });

  it('leaves a section of a newer version alone', async () => {
    const newer = { format: 9, at: Date.now(), data: { bindings: 'of the future' } };
    server.rows(ANNA).set('controls', structuredClone(newer));
    const mac = browser(server).open();
    await mac.signIn(ANNA);
    mac.autoLoot(false);
    await later(60_000);
    expect(server.saves).toEqual([]);
    expect(server.rows(ANNA).get('controls')).toEqual(newer);
    expect(mac.settings.get().controls.autoLoot).toBe(false); // the local copy works on
  });

  it('broken data of the account changes nothing here', async () => {
    const at = Date.now();
    server.rows(ANNA).set('controls', { format: 1, at, data: { bindings: 7, alwaysRun: 'yes' } });
    server.rows(ANNA).set('camera', { format: 1, at, data: { invert: true, sensitivity: 'x' } });
    server.rows(ANNA).set(`tracking:${HERO}`, { format: 1, at, data: { v: 1, tracked: 'n' } });
    server.rows(ANNA).set(`tutorial:${HERO}`, { format: 1, at, data: { version: 'x' } });
    server.rows(ANNA).set('nonsense', { format: 1, at, data: {} });
    const mac = browser(server).open();
    await mac.signIn(ANNA);
    expect(mac.settings.get().controls).toEqual(DEFAULT_SETTINGS.controls);
    expect(mac.settings.get().camera).toEqual({ ...DEFAULT_SETTINGS.camera, invert: true });
    expect(mac.storage.getItem(trackingKey(HERO))).toBeNull();
    expect(mac.storage.getItem(tutorialStorageKey(HERO))).toBeNull();
  });

  it('forgets the records of a deleted character and never sends them again', async () => {
    const mac = browser(server).open();
    await mac.signIn(ANNA);
    mac.storage.setItem(trackingKey(HERO), tracks('quest.a'));
    server.deleted.add(HERO);
    await later(2000); // deleted by another device meanwhile: the answer leaves it out
    mac.storage.setItem(trackingKey(HERO), tracks('quest.b'));
    await later(5000);
    expect(server.saves).toHaveLength(1);
    await mac.signIn(ANNA, []);
    expect(mac.storage.getItem(trackingKey(HERO))).toBeNull();
    expect(mac.storage.getItem(SYNC_STORAGE_KEY)).not.toContain(HERO);
  });

  it('a removed record is removed on the other device', async () => {
    const [a, b] = [browser(server).open(), browser(server).open()];
    await a.signIn(ANNA);
    a.storage.setItem(trackingKey(HERO), tracks('quest.a'));
    await later(2000);
    await b.signIn(ANNA);
    expect(b.storage.getItem(trackingKey(HERO))).toBe(tracks('quest.a'));
    b.storage.removeItem(trackingKey(HERO));
    await later(2000);
    await a.signIn(ANNA);
    expect(a.storage.getItem(trackingKey(HERO))).toBeNull();
  });

  it('leaves the map pins of older clients alone (M4.18)', async () => {
    const mac = browser(server).open();
    const row = { format: 1, at: Date.now(), data: { zones: { [ZONE]: { x: 5, z: 6 } } } };
    server.rows(ANNA).set(`pins:${HERO}`, row);
    await mac.signIn(ANNA);
    mac.storage.setItem(trackingKey(HERO), tracks('quest.a'));
    await later(5000);
    expect(server.saves.flat().map(({ section }) => section)).toEqual(['tracking']);
    expect(server.rows(ANNA).get(`pins:${HERO}`)).toEqual(row);
    expect(mac.storage.getItem(SYNC_STORAGE_KEY)).not.toContain('pins');
  });

  it('puts the fog of a zone that has grown together', async () => {
    server.rows(ANNA).set(`fog:${HERO}`, {
      format: 1,
      at: Date.now(),
      data: { zones: { [ZONE]: JSON.parse(walked(100, 100, 256)) as object } },
    });
    const mac = browser(server);
    mac.raw?.setItem(fogStorageKey(HERO, ZONE), walked(800, 800));
    const page = mac.open();
    await page.signIn(ANNA);
    await later(10);
    const stored = JSON.parse(page.storage.getItem(fogStorageKey(HERO, ZONE)) ?? '') as object;
    expect(stored).toMatchObject({ c: 128, r: 128 });
    expect(server.rows(ANNA).get(`fog:${HERO}`)?.data).toEqual({ zones: { [ZONE]: stored } });
  });

  it('does not send a fog again that the server does not merge (union over the limit)', async () => {
    const mac = browser(server).open();
    await mac.signIn(ANNA);
    server.keepsFog = { zones: { [ZONE]: JSON.parse(walked(100, 100)) as object } };
    mac.storage.setItem(fogStorageKey(HERO, ZONE), walked(800, 800));
    await later(120_000);
    expect(server.saves).toHaveLength(1);
    expect(mac.sync.state).toBe('synced');
    // The next change here is worth another try.
    server.keepsFog = null;
    mac.storage.setItem(fogStorageKey(HERO, ZONE), walked(900, 900));
    await later(120_000);
    expect(server.saves).toHaveLength(2);
  });

  it('works for the page when the browser stores nothing (blocked or full)', async () => {
    server.rows(ANNA).set('camera', {
      format: 1,
      at: Date.now(),
      data: { ...DEFAULT_SETTINGS.camera, invert: true },
    });
    const full = new FakeStorage();
    full.full = true;
    for (const raw of [null, full]) {
      const page = browser(server, raw).open();
      await page.signIn(ANNA);
      expect(page.settings.get().camera.invert).toBe(true);
      page.chat.update({ bubbles: false });
      await later(2000);
      expect(server.rows(ANNA).get('chat')?.data).toMatchObject({ bubbles: false });
      server.rows(ANNA).delete('chat');
    }
  });

  it('one refused section does not hold back the others', async () => {
    const mac = browser(server).open();
    await mac.signIn(ANNA);
    server.refuse = 'chat';
    mac.chat.update({ bubbles: false });
    mac.invert(true);
    await later(120_000);
    expect(server.saves.flat().map(({ section }) => section)).toEqual(['camera']);
    expect(mac.sync.state).toBe('synced');
  });

  it('the migration of the keys is no change of the player; the notice stays on its device', async () => {
    const raw = new FakeStorage();
    raw.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ version: 6, controls: { alwaysRun: false, bindings: {} } }),
    );
    server.rows(ANNA).set('controls', {
      format: 1,
      at: Date.now() - DAY,
      data: { ...DEFAULT_SETTINGS.controls, autoLoot: false },
    });
    const mac = browser(server, raw).open();
    expect(mac.settings.get().controls.keysNotice).not.toEqual([]);
    await mac.signIn(ANNA);
    expect(mac.settings.get().controls).toMatchObject({ autoLoot: false, keysNotice: [] });
    expect(server.saves).toEqual([]);
  });

  describe('two tabs of one browser', () => {
    for (const told of [true, false]) {
      const how = told ? '' : ' (before the event of the other tab comes)';

      it(`a tab with older settings sends only what the player changed there${how}`, async () => {
        const mac = browser(server);
        const [first, second] = [mac.open(), mac.open()];
        await first.signIn(ANNA);
        await second.signIn(ANNA);
        mac.tabs.told = told;
        first.autoLoot(false);
        first.chat.update({ fontSize: 'large' });
        await later(600_000);
        second.settings.set(withVolume(second.settings.get(), 'music', 5));
        second.invert(true);
        second.chat.update({ bubbles: false });
        await later(5000);
        expect(server.rows(ANNA).get('controls')?.data).toMatchObject({ autoLoot: false });
        expect(server.rows(ANNA).get('camera')?.data).toMatchObject({ invert: true });
        expect(server.rows(ANNA).get('chat')?.data).toMatchObject({
          bubbles: false,
          fontSize: 'large',
        });
        expect(second.settings.get().controls.autoLoot).toBe(false);
        const { volume } = first.settings.get().audio.music;
        expect(volume).toBe(told ? 5 : DEFAULT_SETTINGS.audio.music.volume);
      });

      it(`with two players: nothing of one gets to the other${how}`, async () => {
        const mac = browser(server);
        const [anna, bob] = [mac.open(), mac.open()];
        await anna.signIn(ANNA);
        anna.invert(true);
        await later(5000);
        mac.tabs.told = told;
        await bob.signIn(BOB, []);
        expect(bob.settings.get().camera.invert).toBe(false);
        bob.autoLoot(false); // still waiting when the tab of Anna is hidden
        anna.sync.flush();
        await later(0);
        expect(server.rows(ANNA).has('controls')).toBe(false);

        // Anna goes on in her tab: it is her change, and only hers.
        anna.settings.set({
          ...anna.settings.get(),
          camera: { ...anna.settings.get().camera, sensitivity: 2 },
        });
        expect(anna.settings.get().controls.autoLoot).toBe(true);
        expect(anna.sync.state).toBe('off');
        await later(60_000);
        expect(bob.settings.get().camera).toEqual(DEFAULT_SETTINGS.camera);
        expect(server.rows(BOB).get('controls')?.data).toMatchObject({ autoLoot: false });
        expect(server.rows(BOB).has('camera')).toBe(false);
        expect(server.rows(ANNA).get('camera')?.data).toMatchObject({ sensitivity: 1 });

        // Back in the lobby the browser is hers again, and the tab of Bob is on its own.
        await anna.signIn(ANNA);
        await later(5000);
        expect(server.rows(ANNA).get('camera')?.data).toMatchObject({
          invert: true,
          sensitivity: 2,
        });
        expect(server.rows(ANNA).has('controls')).toBe(false);
        expect(anna.settings.get().controls.autoLoot).toBe(true);
        bob.invert(true);
        await later(5000);
        expect(anna.settings.get().camera.sensitivity).toBe(2);
        expect(server.rows(BOB).has('camera')).toBe(false);
        await bob.signIn(BOB, []);
        await later(5000);
        expect(bob.settings.get()).toMatchObject({
          camera: { invert: true, sensitivity: 1 },
          controls: { autoLoot: false },
        });
        expect(server.rows(BOB).get('camera')?.data).toMatchObject({
          invert: true,
          sensitivity: 1,
        });
      });
    }

    it('the renewed session of a page belongs to somebody else: nothing is sent', async () => {
      const page = browser(server).open();
      await page.signIn(ANNA);
      page.renewedAs(BOB);
      page.invert(true);
      await later(60_000);
      expect(server.saves).toEqual([]);
    });
  });

  describe('a world entered before the account answered, on a device that knows the character', () => {
    const guide = (done: string[], dismissed: boolean, more = {}) =>
      JSON.stringify({ version: 1, done, dismissed, ...more });
    const key = tutorialStorageKey(HERO);
    const stored = () => server.rows(ANNA).get(`tutorial:${HERO}`)?.data;

    /** Both devices know step 2; then `there` goes on on the other one and `here` cannot load. */
    async function apart(there: string | null, slow: 'stalled' | 'offline') {
      const [here, other] = [browser(server).open(), browser(server).open()];
      await here.signIn(ANNA);
      here.storage.setItem(key, guide(['move', 'run'], false));
      here.storage.setItem(trackingKey(HERO), tracks('quest.a'));
      await later(5000);
      await other.signIn(ANNA);
      await later(DAY);
      if (there !== null) {
        other.storage.setItem(key, there);
        other.storage.setItem(trackingKey(HERO), tracks('quest.b'));
      }
      await later(DAY);
      if (slow === 'stalled') server.stallMs = 4000;
      else server.online = false;
      void here.signIn(ANNA);
      const entered = here.sync.settled(1500);
      await later(1500);
      await entered;
      return here;
    }

    for (const slow of ['stalled', 'offline'] as const) {
      it(`never replaces what another device did meanwhile (${slow})`, async () => {
        const here = await apart(guide(['move', 'run', 'target', 'attack'], true), slow);
        here.storage.setItem(key, guide(['move', 'run', 'character'], false));
        here.storage.setItem(trackingKey(HERO), tracks('quest.c'));
        server.online = true;
        await later(30_000);
        expect(stored()).toMatchObject({ dismissed: true });
        expect(server.saves.flat().filter(({ section }) => section === 'tracking')).toHaveLength(2);
        server.stallMs = 0;
        await here.signIn(ANNA); // the lobby
        await later(5000);
        const all = { done: ['move', 'run', 'target', 'attack', 'character'], dismissed: true };
        expect(stored()).toMatchObject(all);
        expect(JSON.parse(here.storage.getItem(key) ?? '')).toMatchObject(all);
        expect(here.storage.getItem(trackingKey(HERO))).toBe(tracks('quest.b'));
      });

      it(`goes out as soon as it is clear that nobody did (${slow})`, async () => {
        const here = await apart(null, slow);
        here.storage.setItem(key, guide(['move', 'run', 'target'], false));
        await later(500);
        expect(stored()).toMatchObject({ done: ['move', 'run'] });
        server.online = true;
        await later(30_000);
        expect(stored()).toMatchObject({ done: ['move', 'run', 'target'] });
      });
    }

    it('a guide started again here is not finished by the account', async () => {
      const here = await apart(guide(['move', 'run', 'target'], true), 'offline');
      here.storage.setItem(key, guide([], false, { restarted: true }));
      server.online = true;
      await here.signIn(ANNA);
      await later(5000);
      expect(stored()).toMatchObject({ done: [], dismissed: false, restarted: true });
    });
  });
});
