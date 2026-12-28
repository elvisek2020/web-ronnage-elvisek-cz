/**
 * Contract of the `inventory` module (M5, docs/milestones/M5.md §4.4, ADR 0027). FROZEN for the
 * build phase: writer W1 implements the bodies, the server adapter (W2) sends these commands and
 * listens to the events.
 */
import type { BranchAnswer, EquipSlot } from '@ronnage/content-schema';
import type { BuckleSteps, ChestSnapshot, InventoryOp, SlotKey } from '@ronnage/shared';
import type { EntityId } from '../../core';

/**
 * Command types. Player intents (`actor` = the player's entity): equip, unequip, move, destroy,
 * use. System commands (`actor` must be null): grant (GM), commit, reload (server adapter).
 */
export const INVENTORY_COMMANDS = {
  equip: 'inventory.equip',
  unequip: 'inventory.unequip',
  move: 'inventory.move',
  destroy: 'inventory.destroy',
  use: 'inventory.use',
  grant: 'inventory.grant',
  commit: 'inventory.commit',
  reload: 'inventory.reload',
} as const;

/** = protocol `item_equip`. */
export interface EquipPayload {
  instanceId: string;
}
/** = protocol `item_unequip`. */
export interface UnequipPayload {
  slot: EquipSlot;
  toSlot?: SlotKey;
}
/** = protocol `item_move` (bag places only). */
export interface MovePayload {
  from: SlotKey;
  to: SlotKey;
}
/** = protocol `item_destroy`. */
export interface DestroyPayload {
  instanceId: string;
}
/** = protocol `item_use`. */
export interface UsePayload {
  instanceId: string;
}
/**
 * System: GM `/gm give` (M5.md §6.6). `itemId` an item id or `balance.currency.id`; `qty` >= 1.
 * `sourceRef` is copied into the mutation (the server puts the audit reference there).
 */
export interface GrantPayload {
  entity: EntityId;
  itemId: string;
  qty: number;
  sourceRef?: string;
}

/** Why the server's InventoryService refused or failed a mutation (nothing was written). */
export const COMMIT_FAILURES = [
  /** `character.inventory_version` differs from `expectedRevision` (stale sim view). */
  'conflict',
  /** M6.5: `item_chest.revision` differs from the chest the move was planned on (`chest`). */
  'chest_conflict',
  /** The loot key was claimed before (another transaction picked the drop up). */
  'already_claimed',
  /** `applyInventoryOps` refused a step against the DB rows. */
  'invalid_state',
  /** The character row does not exist. */
  'not_found',
  /** Database error or timeout. */
  'db_error',
  /** Putting on and taking off again and again: the account has used up its rows of the ledger, the database was not asked. */
  'too_fast',
] as const;
export type CommitFailure = (typeof COMMIT_FAILURES)[number];

/**
 * System: outcome of a requested mutation, sent by the server adapter after the DB transaction.
 * `created` = instance ids the transaction made for the `create` ops (`opIndex` into `ops`).
 */
export type CommitPayload =
  | {
      mutationId: number;
      ok: true;
      revision: number;
      created: Array<{ opIndex: number; instanceId: string }>;
    }
  | { mutationId: number; ok: false; reason: CommitFailure };

/**
 * System: replace the sim's view with a fresh DB snapshot (after `conflict`, M5.md §6.3). While a
 * mutation of the entity is still pending the command answers `busy` and changes nothing (the
 * pending mutation's own commit, or its `conflict` and the next reload, brings the view back in
 * line with the DB; dropping it could leave the sim behind the DB, M5.md §4.4).
 */
export interface ReloadPayload {
  entity: EntityId;
  snapshot: InventorySnapshotPayload;
}

/** Snapshot as it travels in commands (= `InventorySnapshot` of @ronnage/shared). */
export interface InventorySnapshotPayload {
  revision: number;
  currency: number;
  items: Array<{ slot: SlotKey; instanceId: string; itemId: string; qty: number }>;
  /** V3 (ADR 0097): as in the DB; absent = NONE, so whoever builds a reload hands them on. */
  buckles?: BuckleSteps | undefined;
}

/** `CommandResult.reason` codes (the server maps them to `inventory_rejected` / `gm_result`). */
export const INVENTORY_ERRORS = {
  /** Player command with a null actor / system command with an actor. */
  forbidden: 'forbidden',
  invalid_payload: 'invalid_payload',
  /** No such entity, or it has no `Inventory` (not a loaded player). */
  invalid_actor: 'invalid_actor',
  dead: 'dead',
  /** No such instance in the actor's inventory / the place is empty. */
  not_found: 'not_found',
  not_equippable: 'not_equippable',
  wrong_class: 'wrong_class',
  level_too_low: 'level_too_low',
  bag_full: 'bag_full',
  /** A mutation of the entity is still pending (one at a time). */
  busy: 'busy',
  cooldown: 'cooldown',
  not_usable: 'not_usable',
  not_needed: 'not_needed',
  /** PV1: `encounters` says so (`registerUseGate`): no more draughts in this fight. */
  draughts_spent: 'draughts_spent',
  /** `grant`: unknown item/currency id. */
  unknown_item: 'unknown_item',
  /** `commit`: no pending mutation with that id (late or duplicate commit; ignored). */
  unknown_mutation: 'unknown_mutation',
} as const;
export type InventoryError = (typeof INVENTORY_ERRORS)[keyof typeof INVENTORY_ERRORS];

/** = `InventoryReason` of @ronnage/protocol = DB ledger reason (ADR 0027). */
export type InventoryMutationReason =
  | 'loot'
  | 'equip'
  | 'unequip'
  | 'move'
  | 'destroy'
  | 'use'
  | 'gm_grant'
  | 'starter_kit'
  // M5.1 (ADR 0033): reward of a successful invasion, requested by the `events` module.
  | 'event_reward'
  // M6 (ADR 0050): trades with an NPC, requested by the `shop` module.
  | 'shop_buy'
  | 'shop_sell'
  | 'shop_buyback'
  // M6.1 (ADR 0051): quest hand-in, requested by the `quests` module.
  | 'quest_reward'
  // M6.5 (ADR 0083): moves between the bag and a chest and inside a chest, requested by the `chest` module.
  | 'chest_put'
  | 'chest_take'
  | 'chest_move'
  // V3 (ADR 0097): gold and grains for a step of a buckle, requested by the `buckles` module.
  | 'temper';

/**
 * A planned change of one character's inventory, waiting for the DB (`inventory.mutation_requested`).
 * At most one per entity at a time (`PendingMutation`).
 */
export interface InventoryMutation {
  /** Unique within the simulation (counter from 1). */
  mutationId: number;
  entity: EntityId;
  characterId: string;
  reason: InventoryMutationReason;
  /** The sim's `Inventory.revision` when planned; the DB must still be at it. */
  expectedRevision: number;
  ops: InventoryOp[];
  /** Loot pickup: the drop entity (the server derives the DB loot key from it, ADR 0028). */
  loot?: { lootId: EntityId };
  /** Free reference copied into the ledger (`gm:<audit id>` etc.). */
  sourceRef?: string;
  /**
   * M5.1 (ADR 0033): an invasion reward. The server derives the DB claim key (`InventoryApplyInput
   * .lootKey` = `event:<roomInstanceId>:<runId>:<characterId>`) from it, so the same reward can be
   * committed at most once (a second attempt fails with `already_claimed`).
   */
  eventReward?: { runId: number; eventId: string };
  /**
   * M6 (ADR 0050): a trade with an NPC (`sourceRef` = the NPC id), for the buy-back list of the `shop`
   * module and the server's claim key: a `buyback` claims `buyback:<roomInstanceId>:<entryId>`, so
   * the same entry can be taken back at most once (`already_claimed`).
   */
  shop?: ShopMutation;
  /**
   * M6.1 (ADR 0051): a quest hand-in (reason `quest_reward`). The transaction inserts the row of
   * `character_quest_done` first, so one completion commits at most once (`already_claimed`).
   */
  quest?: QuestCompletion;
  /**
   * M6.5 (ADR 0083): the ONE chest that takes part, always with a reason `chest_*` (`sourceRef` = the keeper). `ops` then
   * go through `applyChestOps`.
   */
  chest?: ChestMutation;
  /** R3 (reason `use`): a candle for this answer; `answers` gives it on commit. */
  answer?: BranchAnswer;
  /** V3 (reason `temper`, always with it): the step the gold and the grains of `ops` pay. The transaction writes it only when it is exactly the next one. */
  buckle?: BuckleStep;
  /**
   * What the character gains (loot, grant): for `inventory_delta.gained`. Currency uses
   * `balance.currency.id`.
   */
  gained?: Array<{ itemId: string; qty: number }>;
  /** `use`: the effect to apply on commit. */
  effect?: { kind: 'restore_hp' | 'restore_mp'; amount: number };
  /**
   * M4.10 (ADR 0035 §7, review correctness-1): a BACKGROUND mutation the player did not ask for
   * (the automatic loot pickup). A player intent that arrives while only a background mutation is
   * pending is deferred instead of refused as `busy` (`DeferredIntent`) and runs right after it
   * settled, before the automatic pickup may claim again.
   */
  background?: true;
}

/** M6: what a trade mutation is about. */
export interface ShopMutation {
  kind: 'buy' | 'sell' | 'buyback';
  shopId: string;
  /** `sell`: the sold lines in request order; line `n` becomes buy-back entry `<mutationId>-<n>`. */
  lines?: Array<{ itemId: string; qty: number; price: number }>;
  /** `buyback`: the entry taken back. */
  entryId?: string;
}

/** M6.1: the completion a hand-in stores: its key and the XP the character still has to get. */
export interface QuestCompletion {
  /** `quest.*` or `contract.*`. */
  questId: string;
  /** Contracts: day of acceptance; quests: ''. */
  period: string;
  xp: number;
  sp: number;
}

/** V3 (ADR 0097): one step of the buckle of one place. */
export interface BuckleStep {
  slot: EquipSlot;
  step: number;
}

/** M6.5: what a move with a chest is about. */
export interface ChestMutation {
  action: 'put' | 'take' | 'move' | 'sort';
  /** The chest as it was when the move was planned; the DB must still have its revision (`chest_conflict`). */
  before: ChestSnapshot;
  /** Rows of `item_ledger` it writes (the budget of guests, G1). */
  rows: number;
}

/** Draft of a mutation for `requestMutation` (id, entity, character and revision are filled in). */
export type MutationDraft = Pick<
  InventoryMutation,
  | 'reason'
  | 'ops'
  | 'loot'
  | 'sourceRef'
  | 'gained'
  | 'effect'
  | 'eventReward'
  | 'background'
  | 'shop'
  | 'quest'
  | 'chest'
  | 'answer'
  | 'buckle'
>;
