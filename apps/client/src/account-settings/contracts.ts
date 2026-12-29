/**
 * M4.16 (ADR 0056, docs/milestones/M4.16.md §A): settings that follow the player. The stores of the game
 * (settings, chat, guide, tracked quests, map) keep writing their own localStorage records exactly as
 * before; this feature stands beside them:
 *
 * - `sections.ts` (pure): takes a section out of those records and puts one back (`SectionCodec`);
 * - `sync-model.ts` (pure): what to send and what to take after an answer (`SyncMeta`);
 * - `synced-storage.ts`: the `Storage` the stores get, it notices their writes;
 * - `account-settings.ts`: the one that talks to the server (`AccountSettings`).
 *
 * FINAL CONTRACT (designer).
 */
import type { SettingsSectionName, StoredSettingsSection } from '@ronnage/protocol';

/** Key of the record `SyncMeta` in the browser. */
export const SYNC_STORAGE_KEY = 'ronnage.sync.v1';

/** M4.18: the map pin is gone. The server still takes `pins` of older clients, nobody here reads or sends them. */
export type SyncedSectionName = Exclude<SettingsSectionName, 'pins'>;

/** Versions of `data` this client writes and understands. */
export const SECTION_FORMATS: Readonly<Record<SyncedSectionName, number>> = {
  // 2: `nextAttacker`, 3 (R2.1): the key action `hotbar_page`, 4 (D1): `party`.
  controls: 4,
  camera: 1,
  // 2 (M6.5): `hideHead`, 3: `passingWords`, 4 (D2): `companionWords`.
  view: 4,
  chat: 1,
  // 2 (M6.5): the channel `voice`.
  audio: 2,
  display: 1,
  tutorial: 1,
  tracking: 1,
  thumb: 1,
  fog: 1,
};

/** One section of one owner: `controls`, or `fog:<character id>`. */
export type SectionKey = string;

/** What this browser knows about a section. */
export interface SectionMeta {
  /** `Date.now()` of the last change the player made here; null = never (defaults, or from before M4.16). */
  changedAt: number | null;
  /** A change not confirmed by the server yet. */
  dirty: boolean;
  /**
   * Set when a part of a character changed before it was compared with the account in this visit (a slow
   * or failed load): `changedAt` as it was before that. When somebody else changed the section after
   * this time, the account counts as newer whatever this browser wrote meanwhile. Not sent until the
   * section is compared.
   */
  base?: number | null;
  /**
   * The account holds a newer `format` than this client understands: the section stays local here and is
   * never sent, so the newer record cannot be damaged.
   */
  frozen?: true;
}

/** The record under `SYNC_STORAGE_KEY`. */
export interface SyncMeta {
  v: 1;
  /** Account the current copy in the browser belongs to; null = nobody yet (before the first sign-in). */
  owner: string | null;
  sections: Record<SectionKey, SectionMeta>;
  /**
   * Account sections of the OTHER accounts that signed in here, as they were when they left: data and
   * meta by account id, so two players in one browser never see each other's keys. At most
   * `MAX_PARKED_ACCOUNTS`, the oldest goes.
   */
  parked: Record<
    string,
    { at: number; sections: Record<SectionKey, SectionMeta & { data: Record<string, unknown> }> }
  >;
}
export const MAX_PARKED_ACCOUNTS = 4;

/** Reads and writes one section in the records of the game's stores. */
export interface SectionCodec {
  /** `data` of the section as it is in the browser now, null = there is none. */
  read(): Record<string, unknown> | null;
  /** Puts `data` of the account into the browser (salvaged field by field; broken data changes nothing). */
  write(data: Record<string, unknown>): void;
}

export type SyncState = 'off' | 'synced' | 'saving' | 'offline';

/** What the app uses. */
export interface AccountSettings {
  /** `Storage` for chat, guide, tracked quests and the map (null = the browser blocks it). */
  readonly storage: Storage | null;
  /**
   * An account signed in or its session was restored: changes the owner when needed, then loads the
   * account's sections. `characterIds` = its living characters (`GET /api/characters`), null while they
   * are not known. Never rejects; without a connection the local copy stays.
   */
  signedIn(accountId: string, characterIds: readonly string[] | null): Promise<void>;
  /** Signed out: nothing is sent any more, the local copy stays as it is. */
  signedOut(): void;
  /** Resolves when the first load for this account is over, at the latest after `maxMs`. */
  settled(maxMs: number): Promise<void>;
  /** Sends what waits now (leaving the world, `pagehide`). */
  flush(): void;
  readonly state: SyncState;
  onState(listener: (state: SyncState) => void): () => void;
}

/**
 * The two calls it needs, with the access token already inside (`SessionManager.withAccessToken`). They
 * fail when the session is not of `accountId` any more (another tab signed in with another account and
 * the shared cookie renewed the token for that one).
 */
export interface AccountSettingsApi {
  load(accountId: string): Promise<StoredSettingsSection[]>;
  save(
    accountId: string,
    sections: readonly {
      section: SettingsSectionName;
      characterId?: string;
      format: number;
      ageMs: number;
      data: Record<string, unknown>;
    }[],
  ): Promise<StoredSettingsSection[]>;
}
