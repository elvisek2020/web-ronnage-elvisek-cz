/**
 * M6.5 (ADR 0083, docs/milestones/M6.5.md §3.1): the chest of a character and the shared chest of its account. Own
 * file like npc.ts. Additive in v11.
 *
 * The feature `chest` of both sides owns the names. The server answers since step C5; until C6 the client drops the
 * messages (`unread`) and sends none.
 *
 * A keeper opens both chests (`npc_choose` of an option of kind `chest`, or `npc_interact {open: 'chest'}`). Every move
 * is one transaction between the bag and ONE chest, whole or nothing: `inventory_delta`, then `chest_delta`.
 */
import { z } from 'zod';
import { BagSlotKeySchema, type InventoryItemView } from './inventory';
import { NPC_LIMITS } from './npc';

/** `own` = of this character, `shared` = of all characters of the account. */
export const CHEST_KINDS = ['own', 'shared'] as const;
export type ChestKind = (typeof CHEST_KINDS)[number];

export const CHEST_LIMITS = {
  /** Most places of one chest (`chest:0` … `chest:99`); content-build keeps `balance.chest` below it. */
  maxSlots: 100,
  /** Most lines of one move; a full message is about 2.6 kB, the transport closes a socket above 4 kB. */
  maxLines: 40,
} as const;

/** `chest:<0..99>` without leading zeros. */
export const CHEST_SLOT_PATTERN = /^chest:(?:0|[1-9][0-9]?)$/;
export type ChestSlotKeyString = `chest:${number}`;

export const ChestSlotKeySchema = z.string().regex(CHEST_SLOT_PATTERN, 'must look like "chest:3"');
const KeeperRef = z
  .string()
  .max(NPC_LIMITS.maxIdLength)
  .regex(/^npc\.[a-z0-9]+(?:_[a-z0-9]+)*$/, 'must be a content id like "npc.some_name"');
const Chest = z.enum(CHEST_KINDS);
/** = `PROTOCOL_LIMITS.maxQty` (not imported: client-messages.ts imports this file). */
const Qty = z.number().int().positive().max(9_999);
const Gold = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

/** `to` = the place on the OTHER side: of the chest for a put, of the bag for a take. */
const moveSchema = (place: z.ZodString) =>
  z
    .strictObject({
      npcId: KeeperRef,
      chest: Chest,
      lines: z
        .array(z.strictObject({ instanceId: z.uuid(), qty: Qty, to: place.optional() }))
        .max(CHEST_LIMITS.maxLines),
      /** Money, only in the shared chest (the sim refuses it for `own`). */
      gold: Gold.optional(),
    })
    .superRefine(({ lines, gold }, ctx) => {
      const issue = (message: string) => ctx.addIssue({ code: 'custom', path: ['lines'], message });
      if (lines.length === 0 && gold === undefined) issue('nothing to move');
      if (new Set(lines.map((line) => line.instanceId)).size !== lines.length)
        issue('instance ids must be unique');
      if (lines.length > 1 && lines.some((line) => line.to !== undefined))
        issue('only a single line may name its place');
    });

/** C->S `chest_put`: bag → chest. Without `to` it fills stacks of the same item first, then the first free places. */
export const ChestPutSchema = moveSchema(ChestSlotKeySchema);
/** C->S `chest_take`: chest → bag. */
export const ChestTakeSchema = moveSchema(BagSlotKeySchema);
/** C->S `chest_move`: inside one chest; `qty` below the stack onto an empty place = split. */
export const ChestMoveSchema = z
  .strictObject({
    npcId: KeeperRef,
    chest: Chest,
    from: ChestSlotKeySchema,
    to: ChestSlotKeySchema,
    qty: Qty.optional(),
  })
  .refine(({ from, to }) => from !== to, { error: 'must be another place', path: ['to'] });
/** C->S `chest_sort`: merges stacks and puts everything in order. */
export const ChestSortSchema = z.strictObject({ npcId: KeeperRef, chest: Chest });

export type ChestPutMessage = z.output<typeof ChestPutSchema>;
export type ChestTakeMessage = z.output<typeof ChestTakeSchema>;
export type ChestMoveMessage = z.output<typeof ChestMoveSchema>;
export type ChestSortMessage = z.output<typeof ChestSortSchema>;
export type ChestLine = ChestPutMessage['lines'][number];

/** One-spread maps for client-messages.ts. */
export const CHEST_CLIENT_MESSAGE_SCHEMAS = {
  chest_put: ChestPutSchema,
  chest_take: ChestTakeSchema,
  chest_move: ChestMoveSchema,
  chest_sort: ChestSortSchema,
} as const;
/** All four also draw from `INVENTORY_MUTATION_RATE_LIMIT` (inventory.ts, already there). */
export const CHEST_CLIENT_MESSAGE_RATE_LIMITS = {
  chest_put: 3,
  chest_take: 3,
  chest_move: 4,
  chest_sort: 1,
} as const satisfies Record<keyof typeof CHEST_CLIENT_MESSAGE_SCHEMAS, number>;

// --- S->C ------------------------------------------------------------------------------------

export interface ChestSide {
  /** Places; things on higher ones (fewer places after an update) can only be taken out. */
  slots: number;
  /** +1 with every committed change of this chest. */
  revision: number;
  /** Always 0 in the own chest. */
  currency: number;
  /** Occupied places only, `slot` = `chest:<n>`. */
  items: InventoryItemView[];
}

/**
 * S->C `chest_open` (owner only): both chests as the database has them; at the opening and whenever the server read them
 * again (`changed`, a lost answer), also as the answer to a sort that had nothing to do. Replaces a side only when its revision is NOT LOWER than the known one.
 */
export interface ChestOpenMessage {
  npcId: string;
  own: ChestSide;
  shared: ChestSide;
  /** Level from which a character may put into the shared chest (`balance.chest`). */
  sharedPutLevel: number;
}

/**
 * S->C `chest_delta` (everybody of the account who has the chest open): one committed change, after the `inventory_delta`
 * of the same step. Revisions have no gaps; whoever sees one waits for `chest_open`.
 */
export interface ChestDeltaMessage {
  chest: ChestKind;
  revision: number;
  /** Places whose content changed and are occupied now. */
  upserted: InventoryItemView[];
  /** Places that are empty now. */
  removed: string[];
  /** New balance, present when it changed. */
  currency?: number;
  /** False = another character of the account did it. */
  mine: boolean;
}

/** `open` = the chests could not be read (`failed`): there is no `chest_open` to wait for. */
export const CHEST_ACTIONS = ['open', 'put', 'take', 'move', 'sort'] as const;
export type ChestAction = (typeof CHEST_ACTIONS)[number];

/** Why a move was refused or failed (nothing changed); check order: docs/milestones/M6.5.md §3.1. */
export const CHEST_REJECT_REASONS = {
  invalid: { i18nKey: 'error.invalid_message' },
  dead: { i18nKey: 'error.you_are_dead' },
  /** No open chest at this keeper. */
  no_session: { i18nKey: 'error.chest.no_session' },
  out_of_range: { i18nKey: 'error.chest.no_session' },
  /** Another change of the player is still being saved. */
  busy: { i18nKey: 'error.inventory.busy' },
  /** Putting into the shared chest; `params.level`. */
  level_too_low: { i18nKey: 'error.chest.level_too_low' },
  not_found: { i18nKey: 'error.inventory.not_found' },
  equipped: { i18nKey: 'error.chest.equipped' },
  /** `params.missing` = gold still needed. */
  not_enough_gold: { i18nKey: 'error.chest.not_enough_gold' },
  /** `params.missing` = places still needed. */
  chest_full: { i18nKey: 'error.chest.chest_full' },
  /** `params.missing` = places still needed. */
  bag_full: { i18nKey: 'error.chest.bag_full' },
  /** Over the budget of ledger rows of the account. */
  too_fast: { i18nKey: 'error.chest.too_fast' },
  /** The chest changed meanwhile (another character of the account); a fresh `chest_open` follows. */
  changed: { i18nKey: 'error.chest.changed' },
  /** The database refused or failed. */
  failed: { i18nKey: 'error.chest.failed' },
} as const satisfies Record<string, { i18nKey: string }>;
export type ChestRejectReason = keyof typeof CHEST_REJECT_REASONS;

/** S->C `chest_rejected` (owner only): exactly one per refused or failed move, or opening that failed. */
export interface ChestRejectedMessage {
  action: ChestAction;
  reason: ChestRejectReason;
  i18nKey: string;
  params?: { level?: number; missing?: number };
}

/** Extended by `ServerMessages` (server-messages.ts). */
export interface ChestServerMessages {
  chest_open: ChestOpenMessage;
  chest_delta: ChestDeltaMessage;
  chest_rejected: ChestRejectedMessage;
}
