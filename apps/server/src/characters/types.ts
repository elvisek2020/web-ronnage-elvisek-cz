/**
 * Character persistence contract (M1). FROZEN for the build phase: the HTTP writer implements
 * it (Drizzle + in-memory for tests), the zone room writer consumes it.
 */
import type { Answer } from '@ronnage/protocol';
import type { QuestRowKey } from './quests';

/** R3 (ADR 0093): the stored answer of a character; `null` = none yet, and then the rank is 0. */
export type CharacterAnswer = Answer;
/** An answer with its learned buttons, as the two columns hold it. */
export interface StoredAnswer {
  readonly answer: CharacterAnswer;
  /** 1 to 3. */
  readonly rank: number;
}

/** One row of the `character` table in camelCase. */
export interface CharacterRecord {
  readonly id: string;
  readonly accountId: string;
  readonly name: string;
  readonly classId: string;
  readonly level: number;
  readonly xp: number;
  readonly sp: number;
  readonly zoneId: string;
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  readonly hp: number;
  readonly mp: number;
  readonly karma: number;
  readonly pkCount: number;
  /** R3: the answer and its learned buttons (1 to 3, 0 without an answer). */
  readonly answer: CharacterAnswer | null;
  readonly answerRank: number;
  /**
   * M4.3: stored appearance (`slot -> option`); `{}` for characters created before M4.3. Resolve
   * with `resolveAppearance` (@ronnage/shared) before use: content may have changed since.
   */
  readonly appearance: Readonly<Record<string, string>>;
  readonly version: number;
  readonly createdAt: Date;
  /** Last save of the zone (autosave or leave); null = never saved by it. */
  readonly lastPlayedAt: Date | null;
}

export interface NewCharacterInput {
  readonly accountId: string;
  /** Display form from `validateCharacterName`. */
  readonly name: string;
  /** Uniqueness key from `validateCharacterName` (`characterNameKey`). */
  readonly nameKey: string;
  readonly classId: string;
  readonly zoneId: string;
  readonly x: number;
  readonly z: number;
  readonly hp: number;
  readonly mp: number;
  /** M4.3: validated, complete appearance (`validateAppearance`); absent = `{}` (class defaults). */
  readonly appearance?: Readonly<Record<string, string>>;
}

export type CreateCharacterResult =
  | {
      ok: true;
      character: CharacterRecord;
      /**
       * M4.9: the account had no character before this insert (counted under the account row
       * lock). The newcomer funnel counts `character_created` only for an account's first
       * character (docs/milestones/M4.9.md §9). M4.11: deleted characters count too (the account
       * had no character row at all, ADR 0042 §telemetry), so delete + create never counts again.
       */
      firstOfAccount: boolean;
    }
  | { ok: false; reason: 'name_taken' | 'limit_reached' };

/** What the zone room saves (on leave, autosave, shutdown). */
export interface CharacterStateUpdate {
  readonly characterId: string;
  /** The version the caller last read or wrote; the save increments it. */
  readonly expectedVersion: number;
  readonly zoneId: string;
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  readonly hp: number;
  readonly mp: number;
  /**
   * M4: level, XP inside the level and SP from the sim (`progressOf`). Optional only so that
   * callers written before M4 compile; the zone room always passes them since M4. Absent = column
   * unchanged.
   */
  readonly level?: number;
  readonly xp?: number;
  readonly sp?: number;
  /**
   * R3 (docs/milestones/R3.md §4.4): the answer and its rank that belong to the `sp` of this update: points gone and button learned are one
   * write. Absent = columns unchanged (nothing new since the last committed save). The answer itself is stored only while the row has none:
   * another one costs a candle and is written by the transaction that takes it (`InventoryRepository.apply`), so a save that is late, or that
   * was planned before the room heard of the candle, cannot bring the old one back.
   */
  readonly answered?: StoredAnswer;
  /** True when the character left the world (sets `last_seen_at`). */
  readonly leftWorld: boolean;
  /**
   * M6.1 (ADR 0051, docs/milestones/M6.1.md §7.3): completions whose XP is inside `level`, `xp` and
   * `sp` of this update for the first time. The update and `character_quest_done.xp_applied = true` of
   * these keys are ONE transaction, only when the version matched. Absent or empty = plain update.
   */
  readonly questXp?: readonly QuestRowKey[];
}

export type SaveCharacterResult =
  { ok: true; version: number } | { ok: false; reason: 'version_conflict' | 'not_found' };

/**
 * M4.11 (ADR 0042): verdict of the synchronous `decide` callback of `softDelete`, taken while the
 * account and character rows are locked.
 */
export type DeleteDecision = 'ok' | 'confirm_mismatch' | 'online';

export type SoftDeleteResult =
  | { ok: true; character: CharacterRecord }
  | { ok: false; reason: 'not_found' | 'confirm_mismatch' | 'online' };

/** G1 (ADR 0098): verdict of the synchronous `decide` callback of `chooseName`, under the same locks as `DeleteDecision`. */
export type ChooseNameDecision = 'ok' | 'already_chosen' | 'online';

export type ChooseNameResult =
  | { ok: true; character: CharacterRecord }
  | { ok: false; reason: 'not_found' | 'already_chosen' | 'online' | 'name_taken' };

export interface CharacterRepository {
  /** Live characters only (M4.11: `deleted_at IS NULL`), oldest first. */
  listByAccount(accountId: string): Promise<CharacterRecord[]>;
  /**
   * Null when the character does not exist, belongs to another account or (M4.11) is deleted, so
   * a deleted id joins as 4005.
   */
  findOwned(accountId: string, characterId: string): Promise<CharacterRecord | null>;
  /**
   * In one transaction: lock the account row (`SELECT … FOR UPDATE`), count its live characters
   * (`limit_reached` when >= maxPerAccount), insert (`name_taken` on the unique index of live
   * name keys, M4.11 `character_name_key_live_uq`).
   */
  create(input: NewCharacterInput, maxPerAccount: number): Promise<CreateCharacterResult>;
  /** `UPDATE … SET …, version = version + 1 WHERE id = ? AND version = ?` (PRD §8). */
  saveState(update: CharacterStateUpdate): Promise<SaveCharacterResult>;
  /**
   * M4.11 (telemetry, ADR 0042): id of the account's oldest character ever (`created_at`, `id`),
   * deleted ones included; null when the account never had one, or is not one of a player (G1: a guest is no newcomer yet, and when he
   * registers, his first character is the one he has).
   */
  firstCharacterIdOfAccount(accountId: string): Promise<string | null>;
  /**
   * M4.11 (ADR 0042, docs/milestones/M4.11.md §8.2): one transaction: lock the account row (the
   * same lock as `create`, so a delete and a create of one account serialise and the live count
   * stays true), lock the live character row of that account (none → `not_found`), call
   * `decide(record)` synchronously (no await between the lock and the update), and on `ok` set
   * `deleted_at = now(), updated_at = now(), version = version + 1` and delete the character's
   * `character_hotbar` rows. Nothing else is deleted (items, ledger, loot claims, audit, reports
   * and event history stay).
   */
  softDelete(
    accountId: string,
    characterId: string,
    decide: (record: CharacterRecord) => DeleteDecision,
  ): Promise<SoftDeleteResult>;
  /**
   * G1 (ADR 0098): one transaction with the locks of `softDelete`: `decide(record)` synchronously, on `ok` the new name and its key
   * (`name_taken` by the unique index of live names, nothing changed). Neither `updated_at` (when it was played last) nor `version` moves.
   */
  chooseName(
    accountId: string,
    characterId: string,
    to: { readonly name: string; readonly nameKey: string },
    decide: (record: CharacterRecord) => ChooseNameDecision,
  ): Promise<ChooseNameResult>;
}
