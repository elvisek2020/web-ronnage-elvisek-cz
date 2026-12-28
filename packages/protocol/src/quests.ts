/**
 * M6.1 (ADR 0051, docs/milestones/M6.1.md §8): quests and daily contracts. Own file like npc.ts;
 * client-messages.ts and server-messages.ts only take one spread each at the END of their lists.
 * Additive in protocol v11 (no bump): `contentHash` turns away every tab built before the quests.
 *
 * FINAL CONTRACT (designer, M6.1 step 0). Marks, availability and texts are computed by the client
 * from its quest catalog with the shared functions of `@ronnage/shared` `quests.ts`; the server sends
 * only the character's log. The reward itself is the ordinary `inventory_delta` with the reason
 * `quest_reward` plus `xp_gain`.
 */
import { z } from 'zod';

/** Wire limits (= content-schema `QUEST_CONTENT_LIMITS`, kept in step by a content-build test). */
export const QUEST_LIMITS = {
  /** Longest NPC, quest, contract or item id. */
  maxIdLength: 64,
  maxObjectIdLength: 32,
  /** Most entries of `quest_log.active`. */
  maxActive: 32,
  /** Most ids of `quest_log.done` (content has at most 200 quests; ids of removed ones may remain). */
  maxDone: 512,
  /** Most ids of `quest_log.doneToday`. */
  maxDoneToday: 32,
} as const;

const SNAKE = '[a-z0-9]+(?:_[a-z0-9]+)*';
const ref = (prefix: string) =>
  z
    .string()
    .max(QUEST_LIMITS.maxIdLength)
    .regex(new RegExp(`^${prefix}\\.${SNAKE}$`), `must be a content id like "${prefix}.some_name"`);
const NpcRef = ref('npc');
const ItemRef = ref('item');
/** `quest.*` or `contract.*`. */
const QuestRef = ref('(?:quest|contract)');

/**
 * C->S `quest_accept`: take the quest from its giver. Needs an open conversation with `npcId`.
 * Answered by `quest_update {change: 'accepted'}` or `quest_rejected`.
 */
export const QuestAcceptSchema = z.strictObject({ npcId: NpcRef, questId: QuestRef });
/**
 * C->S `quest_turn_in`: hand in a finished quest at its `turn_in` person. `choice` = the picked reward
 * when two or more pieces fit the class. Answered by `quest_completed` after the DB commit, or by
 * `quest_rejected` (also seconds later: `bag_full`, `busy`, `failed`).
 */
export const QuestTurnInSchema = z.strictObject({
  npcId: NpcRef,
  questId: QuestRef,
  choice: ItemRef.optional(),
});
/** C->S `quest_abandon`: anywhere and any time; the progress is lost. */
export const QuestAbandonSchema = z.strictObject({ questId: QuestRef });
/**
 * C->S `quest_use`: channel at the nearest unused point of the object within `rules.use_radius_m` (the
 * client walks there first). Stops the walk, steering and auto-attack; during a cast, a waystone
 * journey or another channel it is refused (`busy`). HN: also a rope of the own private fight (`EncounterGuide.drops`), in the middle of it; then `seq` is
 * the number of this intent like in `attack`, and the attack that goes on afterwards walks under it. Answered by `quest_use_state` or `quest_rejected`.
 */
export const QuestUseSchema = z.strictObject({
  objectId: z
    .string()
    .max(QUEST_LIMITS.maxObjectIdLength)
    .regex(new RegExp(`^${SNAKE}$`)),
  seq: z.number().int().nonnegative().max(0xffff_ffff).optional(),
});

export type QuestAcceptMessage = z.output<typeof QuestAcceptSchema>;
export type QuestTurnInMessage = z.output<typeof QuestTurnInSchema>;
export type QuestAbandonMessage = z.output<typeof QuestAbandonSchema>;
export type QuestUseMessage = z.output<typeof QuestUseSchema>;

/** One-spread maps for client-messages.ts (keep at the END of both lists). */
export const QUEST_CLIENT_MESSAGE_SCHEMAS = {
  quest_accept: QuestAcceptSchema,
  quest_turn_in: QuestTurnInSchema,
  quest_abandon: QuestAbandonSchema,
  quest_use: QuestUseSchema,
} as const;
/** `quest_turn_in` also draws from `INVENTORY_MUTATION_RATE_LIMIT` (inventory.ts). */
export const QUEST_CLIENT_MESSAGE_RATE_LIMITS = {
  quest_accept: 3,
  quest_turn_in: 2,
  quest_abandon: 2,
  quest_use: 2,
} as const satisfies Record<keyof typeof QUEST_CLIENT_MESSAGE_SCHEMAS, number>;

/** One running quest or contract (= `QuestProgress` of @ronnage/shared plus its id). */
export interface QuestEntry {
  questId: string;
  /** Contracts: day of acceptance `YYYY-MM-DD`; quests: ''. */
  period: string;
  /** Index of the current stage. */
  stage: number;
  /** Objective id → pieces done; `deliver` is never listed (the client counts its bag). */
  counts: Record<string, number>;
  /** `use` objectives: indices of the used points; absent when none. */
  points?: Record<string, number[]>;
  /**
   * M4.18 (docs/milestones/M4.18.md §4): `kill` objectives of a rare mob: ordinary mobs of its ground killed since the
   * last time this hunter had it, 0..`after` of the spawn (full until the mob it called is dead); absent when none.
   */
  hunt?: Record<string, number>;
  /** M4.18: that rare mob was called and appears within `balance.spawn.rare_arrival_s`; absent otherwise. */
  coming?: true;
}

/**
 * S->C `quest_log` (owner only): everything. After every `self`, when the stored log arrived
 * (`available` false → true) and when the contract day changed.
 */
export interface QuestLogMessage {
  /**
   * False while the stored log is not loaded: the lists are empty and mean nothing, every quest
   * message is refused with `unavailable`.
   */
  available: boolean;
  /** Current contract day `YYYY-MM-DD` ('' = not known: no contracts). */
  day: string;
  /** Seconds until the next day. */
  resetInS: number;
  /** Contracts accepted today (abandoned ones do not count). */
  acceptedToday: number;
  /** In the order of acceptance. */
  active: QuestEntry[];
  /** Finished one-time quests in the order of completion (newest last). */
  done: string[];
  /** Contracts finished that were accepted on `day`. */
  doneToday: string[];
}

export const QUEST_CHANGES = ['accepted', 'progress', 'stage', 'abandoned'] as const;
export type QuestChange = (typeof QUEST_CHANGES)[number];

/**
 * S->C `quest_update` (owner only): the whole new entry, null for `abandoned`. At most one per quest
 * and tick; the strongest change wins (`abandoned` > `accepted` > `stage` > `progress`). An accepted or
 * abandoned contract of the current day changes `acceptedToday` by one.
 */
export interface QuestUpdateMessage {
  change: QuestChange;
  questId: string;
  entry: QuestEntry | null;
}

/**
 * S->C `quest_completed` (owner only): once per hand-in, after its `inventory_delta`; the client
 * removes the entry and adds the id to `done` / `doneToday`. Also sent for XP that is paid after a
 * return (`currency` 0, no `items`: they came with the transaction).
 */
export interface QuestCompletedMessage {
  questId: string;
  period: string;
  xp: number;
  sp: number;
  currency: number;
  items: { itemId: string; qty: number }[];
  /** The quest it opened for this character (`followUpOf` of @ronnage/shared), else null. */
  next: string | null;
}

export type QuestAction = 'accept' | 'turn_in' | 'abandon' | 'use';

/** Why a quest message was refused or a hand-in failed (nothing changed; order: M6.1.md §6). */
export const QUEST_REJECT_REASONS = {
  invalid: { i18nKey: 'error.invalid_message' },
  /** The log is not loaded, or no contract day is known yet. */
  unavailable: { i18nKey: 'error.quest_unavailable' },
  unknown_quest: { i18nKey: 'error.quest_unknown_quest' },
  dead: { i18nKey: 'error.you_are_dead' },
  /** No open conversation with this person. */
  no_session: { i18nKey: 'error.quest_no_session' },
  wrong_npc: { i18nKey: 'error.quest_wrong_npc' },
  already_active: { i18nKey: 'error.quest_already_active' },
  already_done: { i18nKey: 'error.quest_already_done' },
  /** `params.level` = the level needed. */
  level_too_low: { i18nKey: 'error.quest_level_too_low' },
  /** Contract board: above `max_level`. */
  level_too_high: { i18nKey: 'error.quest_level_too_high' },
  wrong_class: { i18nKey: 'error.quest_wrong_class' },
  requires: { i18nKey: 'error.quest_requires' },
  not_today: { i18nKey: 'error.quest_not_today' },
  daily_limit: { i18nKey: 'error.quest_daily_limit' },
  log_full: { i18nKey: 'error.quest_log_full' },
  not_active: { i18nKey: 'error.quest_not_active' },
  not_ready: { i18nKey: 'error.quest_not_ready' },
  choice_required: { i18nKey: 'error.quest_choice_required' },
  choice_invalid: { i18nKey: 'error.quest_choice_invalid' },
  /** The goods left the bag between the request and the hand-in. */
  missing_items: { i18nKey: 'error.quest_missing_items' },
  /** `params.slots` = bag places missing. */
  bag_full: { i18nKey: 'error.quest_bag_full' },
  busy: { i18nKey: 'error.quest_busy' },
  /** The database refused or failed. */
  failed: { i18nKey: 'error.quest_failed' },
  sitting: { i18nKey: 'error.quest_sitting' },
  in_combat: { i18nKey: 'error.quest_in_combat' },
  /** No running stage needs the object, or every near point is used. */
  not_needed: { i18nKey: 'error.quest_not_needed' },
  too_far: { i18nKey: 'error.quest_too_far' },
  /** HN: a rope of the own fight: a mark has just hit the character, or what hangs on it is not up again. */
  slipped: { i18nKey: 'error.quest_slipped' },
  still_down: { i18nKey: 'error.quest_still_down' },
} as const satisfies Record<string, { i18nKey: string }>;
export type QuestRejectReason = keyof typeof QUEST_REJECT_REASONS;

/** S->C `quest_rejected` (owner only). */
export interface QuestRejectedMessage {
  action: QuestAction;
  /** Absent for `use`. */
  questId?: string;
  reason: QuestRejectReason;
  i18nKey: string;
  params?: { level?: number; slots?: number };
}

/** Why the channel of an object ended. `done` = the point counts (its `quest_update` follows). */
export const QUEST_USE_END_REASONS = [
  'done',
  'moved',
  'action',
  'attacked',
  'died',
  'sat',
  'cancelled',
] as const;
export type QuestUseEndReason = (typeof QUEST_USE_END_REASONS)[number];

/** S->C `quest_use_state` (owner only): the channel started, or ended (`objectId` null + `reason`). */
export interface QuestUseStateMessage {
  objectId: string | null;
  castMs: number;
  remainingMs: number;
  reason?: QuestUseEndReason;
}

/**
 * M4.18 S->C `rare_sighting` (owner only): the rare mob of a running hunt appeared in the zone, moved on (every 5 s while
 * it lives, only when it moved 8 m) or is gone (`at` null). Goes to every hunter of it in the zone, however far, and
 * after `quest_log`. The first message with a new `entity` is the announcement.
 */
export interface RareSightingMessage {
  /** Mob template id, `mob.*`; its name is the content `name_key`. */
  mobId: string;
  entity: number;
  at: { x: number; z: number } | null;
}

/** S->C messages of this file; `ServerMessages` extends it at the END of server-messages.ts. */
export interface QuestServerMessages {
  rare_sighting: RareSightingMessage;
  quest_log: QuestLogMessage;
  quest_update: QuestUpdateMessage;
  quest_completed: QuestCompletedMessage;
  quest_rejected: QuestRejectedMessage;
  quest_use_state: QuestUseStateMessage;
}
