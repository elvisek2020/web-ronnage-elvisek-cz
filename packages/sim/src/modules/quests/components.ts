import type { QuestProgress } from '@ronnage/shared';
import { defineComponent } from '../../core';

/**
 * M6.1: the quests of a player character, on every player while the content has quests. Never
 * mutated: every change adds a new object. Written by `quests` only; others use the queries.
 */
export interface QuestLog {
  /** Running quests and contracts in the order of acceptance. */
  readonly active: ReadonlyMap<string, QuestProgress>;
  /** Finished one-time quests in the order of completion. */
  readonly done: ReadonlySet<string>;
  /** Finished contracts → their latest period; "done today" = the period is the current day. */
  readonly doneToday: ReadonlyMap<string, string>;
  /** Running and finished contracts accepted on the current day. */
  readonly acceptedToday: number;
  /** Completions (`questKeyOf`) whose XP this entity got; keeps `quests.xp_granted` to once each. */
  readonly paid: ReadonlySet<string>;
  /**
   * True until the first complete `quests.restore` and from `quests.resync` to the next one: every
   * command answers `unavailable` and nothing counts, so no write can go out from an unread log.
   */
  readonly unknown: boolean;
}
export const QuestLog = defineComponent<QuestLog>('quests.log');

/** M6.1: a running channel at one point of a quest object. */
export interface QuestUse {
  objectId: string;
  /** Index of the point. */
  point: number;
  startedMs: number;
  endsMs: number;
}
export const QuestUse = defineComponent<QuestUse>('quests.use');

/** M6.1: a hand-in on its way to the DB; at most one per character. */
export interface PendingTurnIn {
  questId: string;
  choice: string | null;
  /** Until here it waits for another inventory change (`rules.turn_in_wait_s`), then `busy`. */
  deadlineMs: number;
  /** Set once the mutation is requested; from then on only its outcome counts. */
  mutationId: number | null;
  /** The one retry after a `conflict` is used up. */
  retried: boolean;
  /** After a `conflict`: true until `inventory.reloaded` brought the fresh view. */
  awaitsReload?: boolean;
}
export const PendingTurnIn = defineComponent<PendingTurnIn>('quests.pending_turn_in');
