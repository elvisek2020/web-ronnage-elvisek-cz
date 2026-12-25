/**
 * M4.16 (ADR 0056, docs/milestones/M4.16.md §9): keeps the settings of the signed-in player the same in
 * every browser. It hears about writes of the game's stores (`synced-storage.ts`), remembers what the
 * account does not know yet, and talks to `/api/settings` one request at a time. Nothing here ever stops
 * the game: without a connection the copy in this browser is what counts.
 *
 * What was written before a section was first compared with the account has no time („from before“). Two
 * things follow: a new device takes over what the account has, and the notes a world writes by itself
 * before the answer came (a fresh guide, pinned quests) never replace those of the account. A known
 * device keeps the same promise with `SectionMeta.base`: what a world wrote before this visit's answer
 * loses against a change somebody made elsewhere meanwhile.
 *
 * Tabs share the copy of the browser. Tabs of one player follow each other (`storage` events). When
 * another player signs in in another tab, the copy is his: this page keeps its settings for itself
 * (`SyncedStorage.isolate`), leaves its changes parked under its own account and sends nothing until its
 * player comes back to the lobby or signs in again.
 */
import type { AccountSettingsSection, StoredSettingsSection } from '@ronnage/protocol';
import { ACCOUNT_SETTINGS_LIMITS } from '@ronnage/protocol';
import { isApiError } from '../api';
import {
  SECTION_FORMATS,
  SYNC_STORAGE_KEY,
  type AccountSettings,
  type AccountSettingsApi,
  type SectionKey,
  type SyncMeta,
  type SyncState,
  type SyncedSectionName,
} from './contracts';
import { CHAT_SETTINGS_STORAGE_KEY } from '../chat/chat-settings';
import { SETTINGS_STORAGE_KEY } from '../settings/settings-schema';
import {
  ACCOUNT_RECORDS,
  ACCOUNT_SECTIONS,
  CHARACTER_SECTIONS,
  LATE_SECTIONS,
  accountSectionIn,
  changedSections,
  defaultData,
  fitsLimit,
  forgetCharacter,
  parseSectionKey,
  sectionCodec,
  sectionKey,
  type SectionData,
  type SectionStores,
} from './sections';
import {
  ageOf,
  isUpToDate,
  parseMeta,
  pruneParked,
  resolveSection,
  type RemoteSection,
} from './sync-model';
import type { SyncedStorage } from './synced-storage';

/** A change waits this long for the next one (ms), so a slider that is dragged sends where it stopped. */
const SEND_AFTER_MS = 2_000;
/** Changes that keep coming go out after this long at the latest: far below the limit of the server. */
const SEND_LATEST_MS = 10_000;
/** Walking uncovers the map all the time. */
const SEND_FOG_AFTER_MS = 30_000;
const RETRY_MS = [5_000, 15_000, 60_000, 300_000] as const;
/** Most requests in a row; what is left waits for the timer. */
const MAX_REQUESTS = 40;
/** Room for the names around the data of a request. */
const BODY_SPARE_BYTES = 2 * 1024;

export interface AccountSettingsOptions extends Omit<SectionStores, 'storage'> {
  synced: SyncedStorage;
  api: AccountSettingsApi;
  /** `window`: tells when the connection is back and what other tabs stored. */
  events?: Pick<EventTarget, 'addEventListener'>;
  /** Wall clock (tests: a device with a wrong one). */
  now?: () => number;
}

type SaveItem = Parameters<AccountSettingsApi['save']>[1][number] & {
  key: SectionKey;
  section: SyncedSectionName;
  changedAt: number | null;
};

const bytesOf = (data: SectionData): number =>
  new TextEncoder().encode(JSON.stringify(data)).length;

/** The request itself is wrong: sending the same again would not help. */
const isRefused = (error: unknown): boolean =>
  isApiError(error) && (error.status === 400 || error.status === 413);

export function createAccountSettings(options: AccountSettingsOptions): AccountSettings {
  const { api, synced } = options;
  const { storage } = synced;
  const now = options.now ?? Date.now;
  const stores: SectionStores = { ...options, storage };

  let signed: { accountId: string; characters: ReadonlySet<string> } | null = null;
  /** The account's sections were read since it signed in. */
  let loaded = false;
  let loading: Promise<void> | null = null;
  /** A world is built from the records of the browser: they stay as they are until the lobby. */
  let inWorld = false;
  /** Parts of characters compared with the account since this visit of the lobby or sign-in. */
  const compared = new Set<SectionKey>();
  /** The copy in the browser belongs to another player: this page is on its own. */
  let alone = false;
  /** Our own writes are no changes of the player. */
  let applying = false;
  /** Counts the changes of a section, so an answer knows whether it speaks about the newest one. */
  const revisions = new Map<SectionKey, number>();
  /** Revision the server refused or did not take whole: the section waits for another change. */
  const refused = new Map<SectionKey, number>();
  /** `since`: the first of the changes it waits with; the next change moves such a timer. */
  let timer: { handle: ReturnType<typeof setTimeout>; atMs: number; since?: number } | null = null;
  let failures = 0;
  let state: SyncState = 'off';
  const listeners = new Set<(state: SyncState) => void>();

  // --- small parts ----------------------------------------------------------------------------------

  function setState(next: SyncState): void {
    if (next === state) return;
    state = next;
    for (const listener of [...listeners]) listener(state);
  }

  const readMeta = (): SyncMeta => parseMeta(storage.getItem(SYNC_STORAGE_KEY));
  const writeMeta = (meta: SyncMeta): void =>
    storage.setItem(SYNC_STORAGE_KEY, JSON.stringify(meta));

  const readData = (key: SectionKey): SectionData | null =>
    sectionCodec(stores, key)?.read() ?? null;
  function writeData(key: SectionKey, data: SectionData): void {
    applying = true;
    try {
      // The stores write what differs from what they know, so they have to know the stored record.
      stores.settings.reread();
      stores.chat.reread();
      sectionCodec(stores, key)?.write(data);
    } finally {
      applying = false;
    }
  }

  function clearTimer(): void {
    if (timer) clearTimeout(timer.handle);
    timer = null;
  }

  function schedule(inMs: number, since?: number): void {
    const atMs = performance.now() + inMs;
    const moves = since !== undefined && timer?.since !== undefined;
    if (timer && !moves && timer.atMs <= atMs) return;
    clearTimer();
    const handle = setTimeout(() => {
      timer = null;
      void sync();
    }, inMs);
    timer = { handle, atMs, ...(since === undefined ? {} : { since }) };
  }

  /** After the last of the changes that follow each other closely. */
  function scheduleChange(): void {
    const nowMs = performance.now();
    const since = timer?.since ?? nowMs;
    schedule(Math.max(0, Math.min(SEND_AFTER_MS, since + SEND_LATEST_MS - nowMs)), since);
  }

  // --- other tabs -----------------------------------------------------------------------------------

  /** Notices that another player took over the copy of the browser. True = this page is on its own. */
  function checkOwner(): boolean {
    if (alone || !signed) return alone;
    const { owner } = readMeta();
    if (owner === null || owner === signed.accountId) return false; // null: the browser was cleaned up
    alone = true;
    synced.isolate({
      [SETTINGS_STORAGE_KEY]: JSON.stringify(stores.settings.get()),
      [CHAT_SETTINGS_STORAGE_KEY]: JSON.stringify(stores.chat.get()),
    });
    clearTimer();
    setState('off');
    return true;
  }
  function backToShared(): void {
    alone = false;
    synced.isolate(null);
    stores.settings.reread();
    stores.chat.reread();
  }

  synced.onAccess((key) => {
    if (ACCOUNT_RECORDS.includes(key)) checkOwner();
  });
  options.events?.addEventListener('storage', (event) => {
    const { key } = event as StorageEvent;
    if (key === null || key === SYNC_STORAGE_KEY) checkOwner();
    if (key === null || key === SETTINGS_STORAGE_KEY) stores.settings.reread();
    if (key === null || key === CHAT_SETTINGS_STORAGE_KEY) stores.chat.reread();
  });

  // --- changes of the player ------------------------------------------------------------------------

  synced.listen((key, before, after) => {
    if (applying || key === SYNC_STORAGE_KEY) return;
    const changed = changedSections(key, before, after);
    if (changed.length === 0) return;
    const meta = readMeta();
    if (meta.owner === null) return;
    if (checkOwner()) {
      const own = signed && meta.parked[signed.accountId];
      for (const name of changed) {
        revisions.set(name, (revisions.get(name) ?? 0) + 1);
        const known = own?.sections[name];
        if (!isAccountKey(name)) noteCharacterChange(meta, name);
        else if (own && known) {
          const data = accountSectionIn(name, after);
          own.sections[name] = { ...known, changedAt: now(), dirty: true, data };
        }
      }
      writeMeta(meta);
      return;
    }
    // Signed out, and somebody changes something: maybe the next one to sign in is another player.
    if (!signed && !meta.parked[meta.owner] && changed.some((name) => isAccountKey(name))) {
      park(meta);
    }
    let waits = false;
    for (const name of changed) {
      revisions.set(name, (revisions.get(name) ?? 0) + 1);
      const known = meta.sections[name];
      if (!known) continue;
      if (!isAccountKey(name)) waits = noteCharacterChange(meta, name) || waits;
      else {
        meta.sections[name] = { ...known, changedAt: now(), dirty: true };
        waits ||= !known.frozen;
      }
    }
    writeMeta(meta);
    if (!signed || !waits || failures > 0) return;
    setState('saving');
    if (changed.every((name) => name.startsWith('fog:'))) schedule(SEND_FOG_AFTER_MS);
    else scheduleChange();
  });

  /** A fog is only ever put together, so it does not have to be compared first. */
  const isCompared = (key: SectionKey): boolean => compared.has(key) || key.startsWith('fog:');

  /** True = it may go out. */
  function noteCharacterChange(meta: SyncMeta, name: SectionKey): boolean {
    const known = meta.sections[name];
    if (!known) return false;
    const next = { ...known, changedAt: now(), dirty: true };
    if (known.base === undefined && !isCompared(name)) next.base = known.changedAt;
    meta.sections[name] = next;
    return !next.frozen && next.base === undefined;
  }

  // --- whose copy it is -----------------------------------------------------------------------------

  const isAccountKey = (key: SectionKey): key is AccountSettingsSection =>
    (ACCOUNT_SECTIONS as readonly string[]).includes(key);

  /** Remembers the account sections of the owner as they are now. */
  function park(meta: SyncMeta): void {
    if (meta.owner === null) return;
    const sections: SyncMeta['parked'][string]['sections'] = {};
    for (const key of ACCOUNT_SECTIONS) {
      // Never compared and from the time it belonged to the device: he finds it again as it is.
      const late = LATE_SECTIONS.has(key) ? { changedAt: null, dirty: false } : undefined;
      const known = meta.sections[key] ?? late;
      const data = readData(key);
      if (known && data) sections[key] = { ...known, data };
    }
    meta.parked = pruneParked({ ...meta.parked, [meta.owner]: { at: now(), sections } });
  }

  function changeOwner(accountId: string): void {
    const meta = readMeta();
    const before = meta.owner;
    if (before !== accountId) {
      if (before !== null && !meta.parked[before]) park(meta);
      const own = meta.parked[accountId]?.sections ?? {};
      meta.owner = accountId;
      const records = new Map<SectionKey, SectionData>();
      for (const key of ACCOUNT_SECTIONS) {
        const parked = own[key];
        const nobodys = LATE_SECTIONS.has(key) && !meta.sections[key];
        delete meta.sections[key];
        if (parked) {
          const { data, ...rest } = parked;
          meta.sections[key] = rest;
          // Parked by an older client: a field it did not know is not the one of the player before.
          records.set(key, { ...defaultData(key), ...data });
        } else if (before !== null && !nobodys) records.set(key, defaultData(key));
      }
      // The new owner first: a tab of the one before must not follow the records that come now.
      writeMeta(meta);
      for (const [key, data] of records) writeData(key, data);
    }
    delete meta.parked[accountId];
    writeMeta(meta);
  }

  // --- answers --------------------------------------------------------------------------------------

  function resolve(
    key: SectionKey,
    section: SyncedSectionName,
    remote: RemoteSection | undefined,
    meta: SyncMeta,
  ): void {
    const local = { meta: meta.sections[key], data: readData(key) };
    const next = resolveSection(section, SECTION_FORMATS[section], local, remote, now());
    meta.sections[key] = next.meta;
    if (next.write) writeData(key, next.write);
  }

  const remoteKey = ({ section, characterId }: StoredSettingsSection): SectionKey =>
    characterId === undefined ? section : `${section}:${characterId}`;

  function takeAll(answer: readonly StoredSettingsSection[]): void {
    if (!signed || checkOwner()) return;
    const remote = new Map(answer.map((entry) => [remoteKey(entry), entry]));
    const meta = readMeta();
    for (const section of ACCOUNT_SECTIONS) resolve(section, section, remote.get(section), meta);
    for (const characterId of signed.characters) {
      for (const section of CHARACTER_SECTIONS) {
        const key = sectionKey(section, characterId);
        const known = meta.sections[key];
        if (!inWorld) resolve(key, section, remote.get(key), meta);
        else if (known && isUpToDate(known, remote.get(key), now())) {
          // Nobody changed it elsewhere: what the world writes is an ordinary change.
          const { base: _base, ...rest } = known;
          meta.sections[key] = rest;
        } else continue;
        compared.add(key);
      }
    }
    writeMeta(meta);
  }

  // --- requests -------------------------------------------------------------------------------------

  /** One request at a time: an answer then never speaks about the time before a change it confirmed. */
  let queue: Promise<void> | null = null;
  function run(task: () => Promise<void>): Promise<void> {
    const mine: Promise<void> = (queue ? queue.then(task) : task()).finally(() => {
      if (queue === mine) queue = null;
    });
    queue = mine;
    return mine;
  }

  function failed(): void {
    if (!signed || checkOwner()) return;
    setState('offline');
    schedule(RETRY_MS[Math.min(failures, RETRY_MS.length - 1)] ?? 0);
    failures += 1;
  }

  /** Changes that wait and may go out, newest data; a section over its limit stays here. */
  function waiting(): SaveItem[] {
    if (!signed || checkOwner()) return [];
    const meta = readMeta();
    const items: SaveItem[] = [];
    for (const [key, known] of Object.entries(meta.sections)) {
      const parsed = parseSectionKey(key);
      if (!parsed || !known.dirty || known.frozen || known.base !== undefined) continue;
      const { section, characterId } = parsed;
      if (characterId !== undefined) {
        if (!signed.characters.has(characterId) || !isCompared(key)) continue;
      }
      if (refused.has(key) && refused.get(key) === (revisions.get(key) ?? 0)) continue;
      const data = readData(key) ?? {};
      if (!fitsLimit(section, bytesOf(data))) continue;
      const format = SECTION_FORMATS[section];
      const { changedAt } = known;
      const ageMs = ageOf(changedAt, now());
      const whose = characterId ? { characterId } : {};
      items.push({ key, changedAt, section, ...whose, format, ageMs, data });
    }
    return items;
  }

  /** The first items that fit into one request. */
  function batchOf(items: readonly SaveItem[], single: boolean): SaveItem[] {
    const batch: SaveItem[] = [];
    let room = ACCOUNT_SETTINGS_LIMITS.bodyLimitBytes - BODY_SPARE_BYTES;
    for (const item of items.slice(0, single ? 1 : ACCOUNT_SETTINGS_LIMITS.maxSections)) {
      room -= bytesOf(item.data);
      if (room < 0 && batch.length > 0) break;
      batch.push(item);
    }
    return batch;
  }

  function confirm(
    batch: readonly SaveItem[],
    sent: Map<SectionKey, number>,
    answer: StoredSettingsSection[],
  ) {
    const remote = new Map(answer.map((entry) => [remoteKey(entry), entry]));
    const meta = readMeta();
    for (const { key, section, changedAt } of batch) {
      const known = meta.sections[key];
      // Changed again meanwhile, here or in another tab of this player.
      if (!known || (revisions.get(key) ?? 0) !== sent.get(key)) continue;
      if (known.changedAt !== changedAt) continue;
      const stored = remote.get(key);
      if (stored) {
        meta.sections[key] = { ...known, dirty: false };
        resolve(key, section, stored, meta);
        // The server kept less than was sent (a fog whose union is over the limit): the same again would
        // end the same way, so the section waits for the next change here.
        if (meta.sections[key].dirty) refused.set(key, sent.get(key) ?? 0);
      } else delete meta.sections[key]; // the character is gone
    }
    writeMeta(meta);
  }

  async function sendAll(): Promise<void> {
    let single = false;
    // Once per section: what changes under a request (a slider in the hand) waits for the timer again.
    const stored = new Set<SectionKey>();
    for (let requests = 0; requests < MAX_REQUESTS; requests++) {
      const items = waiting().filter(({ key }) => !stored.has(key));
      const batch = batchOf(items, single);
      const accountId = signed?.accountId;
      if (batch.length === 0 || accountId === undefined) break;
      const sent = new Map(batch.map(({ key }) => [key, revisions.get(key) ?? 0]));
      let answer: StoredSettingsSection[];
      try {
        const changes = batch.map(({ key: _key, changedAt: _at, ...item }) => item);
        answer = await api.save(accountId, changes);
      } catch (error) {
        if (!isRefused(error)) throw error;
        // One of them is wrong: find it, the others must not wait for it.
        if (batch.length === 1) for (const [key, revision] of sent) refused.set(key, revision);
        single = true;
        continue;
      }
      for (const { key } of batch) stored.add(key);
      // Also after signing out: it is stored, so it does not have to go out again.
      if (readMeta().owner !== accountId) return;
      confirm(batch, sent, answer);
      if (!signed) return;
    }
  }

  async function load(): Promise<void> {
    const accountId = signed?.accountId;
    if (accountId === undefined) return;
    const answer = await api.load(accountId);
    if (signed?.accountId !== accountId) return;
    takeAll(answer);
    loaded = true;
  }

  /** Reads the account when that is still to be done, then sends what waits. */
  function sync(reload = false): Promise<void> {
    clearTimer();
    return run(async () => {
      if (!signed || checkOwner()) return;
      try {
        if (reload || !loaded) {
          await load();
          failures = 0;
        }
        if (!signed || alone) return;
        if (waiting().length > 0) {
          setState(failures > 0 ? 'offline' : 'saving');
          void sendLater();
        } else setState('synced');
      } catch {
        failed();
      }
    });
  }

  /** Sending does not hold back who waits for the account's sections. */
  function sendLater(): Promise<void> {
    return run(async () => {
      if (!signed) return;
      try {
        await sendAll();
        failures = 0;
        if (!signed || alone || timer !== null) return;
        if (waiting().length > 0) scheduleChange();
        else setState('synced');
      } catch {
        failed();
      }
    });
  }

  options.events?.addEventListener('online', () => {
    if (signed && !alone && failures > 0) void sync();
  });

  return {
    storage,
    signedIn(accountId, characterIds) {
      const same = signed?.accountId === accountId && !checkOwner();
      const known = same ? (signed?.characters ?? new Set<string>()) : new Set<string>();
      const characters = characterIds === null ? known : new Set(characterIds);
      if (!same) {
        signed = null; // nobody, while the copy of the browser changes hands
        loaded = false;
        failures = 0;
        loading = null;
        refused.clear();
        compared.clear();
        backToShared();
        changeOwner(accountId);
      }
      signed = { accountId, characters };
      if (characterIds !== null) {
        inWorld = false;
        for (const id of known) {
          if (characters.has(id)) continue;
          forgetDeleted(id);
        }
      }
      // An answer on its way holds the characters too; a new question only for what may have changed.
      if (loading) return loading;
      if (same && loaded && characterIds === null) return Promise.resolve();
      loaded = false;
      compared.clear();
      const mine = sync(true).finally(() => {
        if (loading === mine) loading = null;
      });
      loading = mine;
      return mine;
    },
    signedOut() {
      signed = null;
      compared.clear();
      if (alone) backToShared();
      loaded = false;
      loading = null;
      failures = 0;
      clearTimer();
      setState('off');
    },
    async settled(maxMs) {
      if (loading) {
        let limit: ReturnType<typeof setTimeout> | undefined;
        const patience = new Promise<void>((done) => {
          limit = setTimeout(done, maxMs);
        });
        await Promise.race([loading, patience]);
        clearTimeout(limit);
      }
      inWorld = true;
    },
    flush() {
      if (!signed || waiting().length === 0) return;
      clearTimer();
      void sendLater();
    },
    get state() {
      return state;
    },
    onState(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  function forgetDeleted(characterId: string): void {
    applying = true;
    try {
      forgetCharacter(storage, characterId);
    } finally {
      applying = false;
    }
    const meta = readMeta();
    // Also what older clients kept (`pins`).
    for (const key of Object.keys(meta.sections))
      if (key.endsWith(`:${characterId}`)) delete meta.sections[key];
    writeMeta(meta);
  }
}
