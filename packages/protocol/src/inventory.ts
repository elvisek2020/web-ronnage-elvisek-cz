/**
 * M5 (protocol v9, docs/milestones/M5.md §3, ADR 0027, ADR 0028): ground loot, inventory and
 * equipment messages. Kept in their own file (appended to the message maps with one spread) so
 * parallel milestones that edit client-messages.ts / server-messages.ts merge cleanly.
 *
 * Slots are addressed by a `SlotKey` string everywhere (wire, sim, DB column `item_instance.slot`):
 * `bag:<n>` (0-based bag place, n < bag size) or `equip:<slot>` (paper doll). Item instances are
 * UUIDs created by the server's InventoryService.
 */
import { z } from 'zod';
import type { NPC_CLIENT_MESSAGE_SCHEMAS } from './npc';
import type { QUEST_CLIENT_MESSAGE_SCHEMAS } from './quests';

/** Paper-doll slots; must equal `EQUIP_SLOTS` of @ronnage/content-schema (content-build checks). */
export const EQUIP_SLOTS = [
  'right_hand',
  'left_hand',
  'head',
  'chest',
  'legs',
  'hands',
  'feet',
] as const;
export type EquipSlotName = (typeof EQUIP_SLOTS)[number];

/** Wire limits of the inventory (content-build checks `balance.inventory` against them). */
export const INVENTORY_LIMITS = {
  /** Most bag places (`bag:0` .. `bag:99`). */
  maxBagSlots: 100,
} as const;

/** `bag:<0..99>` without leading zeros. */
export const BAG_SLOT_PATTERN = /^bag:(?:0|[1-9][0-9]?)$/;
/** `equip:<EQUIP_SLOTS>`. */
export const EQUIP_SLOT_PATTERN = new RegExp(`^equip:(?:${EQUIP_SLOTS.join('|')})$`);

export const BagSlotKeySchema = z.string().regex(BAG_SLOT_PATTERN, 'must look like "bag:3"');
export const SlotKeySchema = z
  .string()
  .refine((value) => BAG_SLOT_PATTERN.test(value) || EQUIP_SLOT_PATTERN.test(value), {
    error: 'must look like "bag:3" or "equip:right_hand"',
  });
export const EquipSlotNameSchema = z.enum(EQUIP_SLOTS);

/** `bag:<n>` / `equip:<slot>` as a template literal type (the schemas above validate the format). */
export type SlotKeyString = `bag:${number}` | `equip:${EquipSlotName}`;

const EntityId = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const MoveSeq = z.number().int().nonnegative().max(0xffff_ffff);
const InstanceId = z.uuid();

/**
 * C->S messages of M5. Spread at the END of `CLIENT_MESSAGE_SCHEMAS` (client-messages.ts).
 * Every one is answered either by a state change (`inventory_delta`, the loot entry disappearing)
 * or by `loot_rejected` / `inventory_rejected`.
 */
export const INVENTORY_CLIENT_MESSAGE_SCHEMAS = {
  /**
   * Pick up one ground drop (`state.loot` entry). Farther than `balance.loot.pickup_range_m` but
   * within `approach_max_m`: the server walks the character there first (a `path` echoing `seq`,
   * like an attack approach) and picks it up on arrival; a new move, stop, steering or attack
   * cancels it silently. Rights: the owner during the protection, then anybody (ADR 0028).
   */
  loot_pickup: z.strictObject({ lootId: EntityId, seq: MoveSeq.optional() }),
  /** Pick up the nearest pickable drop within `balance.loot.nearest_radius_m` (key `G`). */
  loot_pickup_nearest: z.strictObject({ seq: MoveSeq.optional() }),
  /**
   * Equip a bag item into its content slot; an item already there swaps into the vacated bag
   * place. Class and level requirements are checked by the server.
   */
  item_equip: z.strictObject({ instanceId: InstanceId }),
  /** Take off an equipped item into `toSlot` (must be empty) or the first free bag place. */
  item_unequip: z.strictObject({ slot: EquipSlotNameSchema, toSlot: BagSlotKeySchema.optional() }),
  /**
   * Bag rearrangement (drag & drop): empty target = move; same stackable item = merge up to
   * `balance.inventory.max_stack` (the rest stays); otherwise the two places swap.
   */
  item_move: z.strictObject({ from: BagSlotKeySchema, to: BagSlotKeySchema }),
  /** Destroy a whole stack (bag or equipped). The client asks for confirmation first. */
  item_destroy: z.strictObject({ instanceId: InstanceId }),
  /** Use one consumable (healing draught, mana tonic): shared `balance.inventory.use_cooldown_s`. */
  item_use: z.strictObject({ instanceId: InstanceId }),
} as const;

/** Rate limits (messages/s per client) of the M5 messages, spread into `CLIENT_MESSAGE_RATE_LIMITS`. */
export const INVENTORY_CLIENT_MESSAGE_RATE_LIMITS = {
  loot_pickup: 5,
  loot_pickup_nearest: 4,
  item_equip: 5,
  item_unequip: 5,
  /** Drag & drop bursts. */
  item_move: 8,
  item_destroy: 2,
  item_use: 4,
} as const satisfies Record<keyof typeof INVENTORY_CLIENT_MESSAGE_SCHEMAS, number>;

/**
 * Shared budget of all bag and equipment changes of one client, on top of the per-type limits
 * (review security-1, ADR 0027): every accepted change is a DB transaction, equip / unequip /
 * destroy / use also write permanent `item_ledger` rows. A token bucket of `burst` refilled at
 * `perSecond`; excess messages are dropped with `error` `rate_limited` like any per-type limit.
 */
export const INVENTORY_MUTATION_RATE_LIMIT = {
  perSecond: 2,
  burst: 6,
  types: [
    'item_equip',
    'item_unequip',
    'item_move',
    'item_destroy',
    'item_use',
    // M6 (npc.ts): every trade is one inventory transaction too.
    'shop_buy',
    'shop_sell',
    'shop_buyback',
    // M6.1 (quests.ts): so is a hand-in.
    'quest_turn_in',
    // M6.5 (chest.ts): so is every move between the bag and a chest.
    'chest_put',
    'chest_take',
    'chest_move',
    'chest_sort',
    // R3 (branches.ts): another answer eats a candle, a rank saves the character at once.
    'branch_choose',
    'branch_learn',
    // V3 (buckles.ts): gold and grains for a step of a buckle.
    'buckle_temper',
  ],
} as const satisfies {
  perSecond: number;
  burst: number;
  types: readonly (
    | keyof typeof INVENTORY_CLIENT_MESSAGE_SCHEMAS
    | keyof typeof NPC_CLIENT_MESSAGE_SCHEMAS
    | keyof typeof QUEST_CLIENT_MESSAGE_SCHEMAS
    // `CHEST_CLIENT_MESSAGE_SCHEMAS`: chest.ts imports this file, its test compares the names.
    | `chest_${'put' | 'take' | 'move' | 'sort'}`
    // `BRANCH_CLIENT_MESSAGE_SCHEMAS`: the same (branches.test.ts).
    | `branch_${'choose' | 'learn'}`
    // `BUCKLE_CLIENT_MESSAGE_SCHEMAS`: the same (buckles.test.ts).
    | 'buckle_temper'
  )[];
};

export type LootPickupPayload = z.output<typeof INVENTORY_CLIENT_MESSAGE_SCHEMAS.loot_pickup>;
export type ItemEquipPayload = z.output<typeof INVENTORY_CLIENT_MESSAGE_SCHEMAS.item_equip>;
export type ItemUnequipPayload = z.output<typeof INVENTORY_CLIENT_MESSAGE_SCHEMAS.item_unequip>;
export type ItemMovePayload = z.output<typeof INVENTORY_CLIENT_MESSAGE_SCHEMAS.item_move>;

// --- S->C ------------------------------------------------------------------------------------

/**
 * Why an inventory changed (= ledger reason of the DB transaction, ADR 0027). `starter_kit` never
 * reaches a client as a delta (it is part of the first full `inventory`).
 */
export const INVENTORY_REASONS = [
  'loot',
  'equip',
  'unequip',
  'move',
  'destroy',
  'use',
  'gm_grant',
  'starter_kit',
  // M5.1 (ADR 0033): reward of a successful town invasion (currency + rolled item).
  'event_reward',
  // M6 (ADR 0050): trades with an NPC.
  'shop_buy',
  'shop_sell',
  'shop_buyback',
  // Reserved in v11 for M6.1 (quest turn-in); M6 never writes it.
  'quest_reward',
  // M6.5 (ADR 0083): moves between the bag and a chest; no `gained`, nothing was earned. The database takes them from
  // migration 0018 on, together with `LEDGER_REASONS` of the server.
  'chest_put',
  'chest_take',
  'chest_move',
  // V3 (ADR 0097): gold and grains for a step of a buckle; no `gained`. The database takes it from migration 0023 on.
  'temper',
] as const;
export type InventoryReason = (typeof INVENTORY_REASONS)[number];

/** One occupied place of the bag or the paper doll. */
export interface InventoryItemView {
  slot: string;
  instanceId: string;
  /** Content id (`item.oak_cudgel`); names, icons and stats come from the client's item catalog. */
  itemId: string;
  qty: number;
}

/**
 * Full inventory of the own character: after `self` (spawn, takeover, reconnection) and after a
 * server-side resync. Replaces everything the client knew.
 */
export interface InventoryMessage {
  /** DB `character.inventory_version`; every committed change adds 1. */
  revision: number;
  /** Bag size (`balance.inventory.slots`). */
  bagSlots: number;
  currency: number;
  /** Occupied places only, bag and paper doll (`equip:*`). */
  items: InventoryItemView[];
}

/** One committed change of the own inventory (one DB transaction). */
export interface InventoryDeltaMessage {
  /** Revision after the change; a client that sees a gap waits for the next full `inventory`. */
  revision: number;
  reason: InventoryReason;
  /** Places whose content changed and are occupied now. */
  upserted: InventoryItemView[];
  /** Places that are empty now. */
  removed: string[];
  /** New balance, present when it changed. */
  currency?: number;
  /**
   * What the character gained (loot, GM grant): item ids with quantities; currency appears with
   * `itemId = balance.currency.id`. Drives the loot toast and the Deník line „Získáno: …“.
   */
  gained?: Array<{ itemId: string; qty: number }>;
}

/** Why a loot pickup was refused (to the picker only). */
export const LOOT_REJECT_REASONS = {
  invalid: { i18nKey: 'error.invalid_message' },
  not_found: { i18nKey: 'error.loot.not_found' },
  /** Another player's drop during its protection time. */
  not_owner: { i18nKey: 'error.loot.not_owner' },
  /** Somebody else is picking it up right now. */
  claimed: { i18nKey: 'error.loot.claimed' },
  /** M4.9: also a seated picker out of `pickup_range_m` (i18nKey `SIT_STAND_FIRST_I18N_KEY`). */
  out_of_range: { i18nKey: 'error.loot.out_of_range' },
  unreachable: { i18nKey: 'error.loot.unreachable' },
  inventory_full: { i18nKey: 'error.loot.inventory_full' },
  nothing_nearby: { i18nKey: 'error.loot.nothing_nearby' },
  dead: { i18nKey: 'error.you_are_dead' },
  /** Another inventory change of the character is still being saved. */
  busy: { i18nKey: 'error.inventory.busy' },
  /** The database refused or failed (nothing changed). */
  failed: { i18nKey: 'error.inventory.failed' },
} as const;
export type LootRejectReason = keyof typeof LOOT_REJECT_REASONS;

export interface LootRejectedMessage {
  /** The drop asked for; null for `loot_pickup_nearest`. */
  lootId: number | null;
  reason: LootRejectReason;
  i18nKey: string;
  /**
   * M4.10 (protocol v10): true when the refusal comes from the AUTOMATIC pickup (`inventory_full`,
   * `failed` (the DB refused the automatic claim; not retried automatically) or `claimed`, at most
   * once per drop and character); absent for manual pickups. The client shows it as a quiet line
   * (no error sound).
   */
  auto?: true;
}

/** Why an inventory action was refused (to the actor only). */
export const INVENTORY_REJECT_REASONS = {
  invalid: { i18nKey: 'error.invalid_message' },
  /** No such item instance / empty place. */
  not_found: { i18nKey: 'error.inventory.not_found' },
  not_equippable: { i18nKey: 'error.inventory.not_equippable' },
  wrong_class: { i18nKey: 'error.inventory.wrong_class' },
  /** `params.level` = the required level. */
  level_too_low: { i18nKey: 'error.inventory.level_too_low' },
  bag_full: { i18nKey: 'error.inventory.bag_full' },
  not_usable: { i18nKey: 'error.inventory.not_usable' },
  /** Using a draught at full HP (or a tonic at full MP). */
  not_needed: { i18nKey: 'error.inventory.not_needed' },
  /** `params.seconds` = whole seconds until the next use. */
  cooldown: { i18nKey: 'error.inventory.cooldown' },
  /** PV1: the fight of one's own allows no more of them (`encounter.draughts`); the draught stays in the bag. */
  draughts_spent: { i18nKey: 'error.inventory.draughts_spent' },
  dead: { i18nKey: 'error.you_are_dead' },
  busy: { i18nKey: 'error.inventory.busy' },
  failed: { i18nKey: 'error.inventory.failed' },
  /** `equip` / `unequip` hundreds of times in a row: the ledger budget of the account is empty for the moment. */
  too_fast: { i18nKey: 'error.inventory.too_fast' },
} as const;
export type InventoryRejectReason = keyof typeof INVENTORY_REJECT_REASONS;

export type InventoryAction = 'equip' | 'unequip' | 'move' | 'destroy' | 'use';

export interface InventoryRejectedMessage {
  action: InventoryAction;
  reason: InventoryRejectReason;
  i18nKey: string;
  params?: Record<string, string | number>;
}

/** S->C messages of M5, merged into `ServerMessages` (server-messages.ts). */
export interface InventoryServerMessages {
  inventory: InventoryMessage;
  inventory_delta: InventoryDeltaMessage;
  inventory_rejected: InventoryRejectedMessage;
  loot_rejected: LootRejectedMessage;
}

// --- State ------------------------------------------------------------------------------------

/**
 * One ground drop in the client's area of interest (`state.loot`, keyed by `lootKey(id)`). Static
 * except `ownerId` and `isProtected` (the protection ends; the owner leaves or re-enters the zone).
 * Removed when picked up or despawned.
 */
export interface LootStateView {
  /** Sim entity id of the drop (unique across players, mobs and loot). */
  readonly id: number;
  /** Item content id, or `balance.currency.id` for money. */
  readonly itemId: string;
  /** i18n key of the name (item `name_key`, currency `name_key`). */
  readonly nameKey: string;
  /** `RARITIES` of @ronnage/content-schema (`common` for money). */
  readonly rarity: string;
  readonly qty: number;
  /** Quantised like players (see STATE_POSITION_MAX_M). */
  readonly x: number;
  readonly z: number;
  /**
   * Entity id of the owner's current player entity while the drop is protected; 0 = the owner is
   * not in the zone (protected) or anybody (not protected). Follows the owner's relog (the server
   * updates it when the owner character re-enters the zone); the server checks the owner by
   * character (ADR 0028).
   */
  readonly ownerId: number;
  /**
   * True while only the owner may pick the drop up (`balance.loot.protect_s` after the kill). A
   * client shows a protected drop as its own only when `ownerId` is its own entity.
   */
  readonly isProtected: boolean;
  /**
   * M4.10 (protocol v10, ADR 0035 §4): true during the last `balance.loot.expiry_warning_s` seconds
   * before the drop despawns (set once, never reset; a drop claimed by a pending pickup keeps it).
   * The client fades / blinks the drop and its label. No clock sync needed.
   */
  readonly expiring: boolean;
}

/** Map key of a drop in `ZoneStateView.loot`. */
export function lootKey(entityId: number): string {
  return String(entityId);
}
