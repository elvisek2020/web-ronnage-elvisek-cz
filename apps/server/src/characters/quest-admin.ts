/** M6.1 (docs/milestones/M6.1.md §7.5): what the operator CLI `quests` reads and changes in the DB. */
import type { AuditEntryInput } from '../moderation/types';
import type { ActiveQuestRow, UnpaidQuestRow } from './quests';

/** A character's `updated_at` and `last_seen_at` (the last leave), as the operator CLI reads them. */
export interface CharacterSaveTimes {
  readonly savedAt: Date;
  readonly lastSeenAt: Date | null;
}

export interface QuestLogReport extends CharacterSaveTimes {
  /** By `accepted_at`, then id. */
  readonly active: ReadonlyArray<ActiveQuestRow & { readonly acceptedAt: Date }>;
  /** Quests and contracts by `completed_at`, then id. */
  readonly done: ReadonlyArray<
    UnpaidQuestRow & { readonly xpApplied: boolean; readonly completedAt: Date }
  >;
}

export type AbandonResult = 'ok' | 'online' | 'not_active' | 'not_found';

/** Operator CLI `quests` (Drizzle only). There is no way to open a finished quest again. */
export interface QuestAdminRepository {
  /** Everything stored for a character; null when it does not exist. */
  show(characterId: string): Promise<QuestLogReport | null>;
  /**
   * One transaction under the lock of the `character` row: refused while `isOnline` says so, else
   * deletes the running row; appends the audit row either way (`result` = the returned value).
   */
  abandon(
    characterId: string,
    questId: string,
    options: {
      readonly audit: Omit<AuditEntryInput, 'targetAccountId' | 'result' | 'applied'>;
      readonly isOnline: (times: CharacterSaveTimes) => boolean;
    },
    now: Date,
  ): Promise<AbandonResult>;
}
