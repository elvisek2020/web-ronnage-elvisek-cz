/**
 * M6.1 (ADR 0051, docs/milestones/M6.1.md §6): types of the `quests` module. FINAL CONTRACT (designer,
 * step 0): commands, payloads, reasons, components and events are frozen; the bodies are W1's.
 */

export const QUESTS_MODULE_ID = 'quests';

/** Player intents have `actor` = the player's entity; the trusted room commands have actor null. */
export const QUESTS_COMMANDS = {
  /** `quest_accept {npcId, questId}`. */
  accept: 'quests.accept',
  /** `quest_turn_in {npcId, questId, choice?}`; ok = the hand-in runs (`PendingTurnIn`). */
  turnIn: 'quests.turn_in',
  /** `quest_abandon {questId}`. */
  abandon: 'quests.abandon',
  /** `quest_use {objectId}`: starts the channel at the nearest unused point in reach. */
  use: 'quests.use',
  /** Trusted: replaces the log of an entity with the stored one and pays `unpaid`. */
  restore: 'quests.restore',
  /** Trusted: the contract day of the zone changed (also the first one after the start). */
  dayChanged: 'quests.day_changed',
  /** Trusted: ends a channel with `cancelled` (takeover, linger, maintenance). No-op without one. */
  cancelUse: 'quests.cancel_use',
} as const;

/** Systems and their place in the tick (M6.1.md §6; W1 registers them). */
export const QUESTS_SYSTEMS = {
  /** `update` 20.5: after `inventory.resume_deferred` 19 and `loot.approach` 20, before
   * `loot.auto_pickup` 21, so drops on the ground can never keep the inventory busy. */
  process: { id: 'quests.process', phase: 'update', order: 20.5 },
  /** `update` 51: right after `travel.channel` 50. */
  use: { id: 'quests.use', phase: 'update', order: 51 },
  /** `post_update` 21: right after `discovery.scan` 20. */
  scan: { id: 'quests.scan', phase: 'post_update', order: 21 },
} as const;

export interface QuestAcceptPayload {
  npcId: string;
  questId: string;
}
export interface QuestTurnInPayload {
  npcId: string;
  questId: string;
  /** Item id of the picked piece; only needed when two or more fit the class. */
  choice?: string;
}
export interface QuestAbandonPayload {
  questId: string;
}
export interface QuestUsePayload {
  objectId: string;
  /** HN: a rope: the number of this intent. */
  seq?: number;
}
export interface QuestDayChangedPayload {
  /** `YYYY-MM-DD` in the time zone of `rules.daily`. */
  day: string;
}
export interface QuestCancelUsePayload {
  entity: number;
}

/** A running quest as the room stores and restores it. */
export interface QuestRow {
  questId: string;
  /** Contracts: day of acceptance; quests: ''. */
  period: string;
  stage: number;
  counts: Record<string, number>;
  points: Record<string, number[]>;
  /** M4.18: `QuestProgress.hunt`, absent = none. */
  hunt?: Record<string, number>;
}
/** A finished quest whose XP is not in the character's level yet. */
export interface QuestUnpaidRow {
  questId: string;
  period: string;
  xp: number;
  sp: number;
}

/**
 * Payload of `quests.restore`. It REPLACES the log: ids unknown to the content are dropped, stages and
 * counts are clamped. A running hand-in (`PendingTurnIn`) and `QuestLog.paid` survive.
 *
 * `unpaid`: the room leaves out what it knows to be inside the entity's level (inherited marks of
 * `RecentLeave`, M6.1.md §7.3); the module itself skips every key in `QuestLog.paid`, because the
 * commit of a hand-in may still be queued in front of a restore that read its row.
 */
export interface QuestRestorePayload {
  entity: number;
  /** In the order of acceptance. */
  active: QuestRow[];
  /** Finished one-time quests in the order of completion. */
  done: string[];
  /** Finished contracts of the last days (the latest period per id counts). */
  doneToday: { questId: string; period: string }[];
  unpaid: QuestUnpaidRow[];
  /** The stored log could not be read (yet): the log stays closed, the lists are ignored. */
  unknown?: true;
}

/**
 * `CommandResult.reason` codes, also of `quests.turn_in_failed`. The names equal protocol
 * `QUEST_REJECT_REASONS` (compile-time guard in the room adapter); `forbidden` (a trusted command with an
 * actor) never reaches a client. Check order per command: M6.1.md §6.
 */
export const QUESTS_ERRORS = {
  /** No actor, no living-world player character, malformed payload. */
  invalid: 'invalid',
  /** The log is not loaded; a contract before the first `quests.day_changed`; no quest content. */
  unavailable: 'unavailable',
  unknown_quest: 'unknown_quest',
  dead: 'dead',
  no_session: 'no_session',
  wrong_npc: 'wrong_npc',
  already_active: 'already_active',
  already_done: 'already_done',
  level_too_low: 'level_too_low',
  level_too_high: 'level_too_high',
  wrong_class: 'wrong_class',
  requires: 'requires',
  not_today: 'not_today',
  daily_limit: 'daily_limit',
  log_full: 'log_full',
  not_active: 'not_active',
  not_ready: 'not_ready',
  choice_required: 'choice_required',
  choice_invalid: 'choice_invalid',
  missing_items: 'missing_items',
  bag_full: 'bag_full',
  busy: 'busy',
  failed: 'failed',
  sitting: 'sitting',
  in_combat: 'in_combat',
  not_needed: 'not_needed',
  too_far: 'too_far',
  /** HN: a rope of the own fight (`RopeAnswer` of `encounters`). */
  slipped: 'slipped',
  still_down: 'still_down',
} as const;
export type QuestsError = (typeof QUESTS_ERRORS)[keyof typeof QUESTS_ERRORS];

/** Reasons `quests.turn_in_failed` can carry (a hand-in that was accepted before). */
export type QuestTurnInFailure = Extract<
  QuestsError,
  'dead' | 'not_ready' | 'missing_items' | 'bag_full' | 'busy' | 'failed'
>;

/** Why the channel of an object ended (= protocol `QUEST_USE_END_REASONS`). */
export const SIM_QUEST_USE_END_REASONS = [
  'done',
  'moved',
  'action',
  'attacked',
  'died',
  'sat',
  'cancelled',
] as const;
export type SimQuestUseEndReason = (typeof SIM_QUEST_USE_END_REASONS)[number];

/** Channel of an object relative to now (query `questUseStateOf`). */
export interface QuestUseState {
  objectId: string | null;
  castMs: number;
  remainingMs: number;
}

/** Key of one completion: `<quest id>|<period>` (`QuestLog.paid`, the XP marks of the room). */
export const questKeyOf = (questId: string, period: string): string => `${questId}|${period}`;
