/**
 * M4.16 (ADR 0056, docs/milestones/M4.16.md §A): settings that follow the player. The HTTP route
 * (`http/account-settings-routes.ts`) checks the request, this repository decides which change wins.
 *
 * FINAL CONTRACT (designer): the interface and its rules.
 */
import type { SettingsChange, SettingsSectionName } from '@ronnage/protocol';

/** One stored section. */
export interface AccountSettingRecord {
  /** `SettingsSectionName`; a name of a newer server is handed out like any other. */
  readonly section: string;
  /** Null = a section of the account. */
  readonly characterId: string | null;
  readonly format: number;
  readonly data: Record<string, unknown>;
  readonly changedAt: Date;
}

/** One change with its time already turned into server time. */
export interface AccountSettingInput {
  readonly section: SettingsSectionName;
  readonly characterId: string | null;
  readonly format: number;
  readonly data: Record<string, unknown>;
  readonly changedAt: Date;
}

export interface AccountSettingsRepository {
  /** Everything of the account and its LIVING characters, by section, then character id. */
  list(accountId: string): Promise<AccountSettingRecord[]>;
  /**
   * One transaction, serialised per account (`SELECT … FOR UPDATE` of the account row, the lock of
   * `CharacterRepository.create` and `softDelete`). For each input `winnerOf(stored, input)` is stored.
   * Returns what is stored now for each input, in its order; an input for a character that is not a
   * living one of this account is skipped (not an error: it may have been deleted meanwhile).
   */
  save(accountId: string, inputs: readonly AccountSettingInput[]): Promise<AccountSettingRecord[]>;
}

/** `Date.now()` of the server minus the age the device reported. */
export function changedAtOf(change: Pick<SettingsChange, 'ageMs'>, nowMs: number): Date {
  return new Date(nowMs - change.ageMs);
}
