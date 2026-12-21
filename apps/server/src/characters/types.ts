/**
 * Character persistence contract (M1). FROZEN for the build phase: the HTTP writer implements
 * it (Drizzle + in-memory for tests), the zone room writer consumes it.
 */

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
  /**
   * M4.3: stored appearance (`slot -> option`); `{}` for characters created before M4.3. Resolve
   * with `resolveAppearance` (@ronnage/shared) before use: content may have changed since.
   */
  readonly appearance: Readonly<Record<string, string>>;
  readonly version: number;
  readonly createdAt: Date;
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
  { ok: true; character: CharacterRecord } | { ok: false; reason: 'name_taken' | 'limit_reached' };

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
  /** True when the character left the world (sets `last_seen_at`). */
  readonly leftWorld: boolean;
}

export type SaveCharacterResult =
  { ok: true; version: number } | { ok: false; reason: 'version_conflict' | 'not_found' };

export interface CharacterRepository {
  /** Oldest first. */
  listByAccount(accountId: string): Promise<CharacterRecord[]>;
  /** Null when the character does not exist or belongs to another account. */
  findOwned(accountId: string, characterId: string): Promise<CharacterRecord | null>;
  /**
   * In one transaction: lock the account row (`SELECT … FOR UPDATE`), count its characters
   * (`limit_reached` when >= maxPerAccount), insert (`name_taken` on the name_key unique index).
   */
  create(input: NewCharacterInput, maxPerAccount: number): Promise<CreateCharacterResult>;
  /** `UPDATE … SET …, version = version + 1 WHERE id = ? AND version = ?` (PRD §8). */
  saveState(update: CharacterStateUpdate): Promise<SaveCharacterResult>;
}
