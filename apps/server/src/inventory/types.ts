/**
 * Inventory persistence contracts (M5, ADR 0027, docs/milestones/M5.md §6.1). FROZEN for the build
 * phase:
 * - `InventoryRepository` = the InventoryService the zone room uses: every item and currency
 *   movement is ONE database transaction with its `item_ledger` rows. Implementations: Drizzle
 *   `persistence/inventory.ts` (W3) and memory `persistence/memory-inventory.ts` (W3; used by the
 *   room tests through `test/fixtures.ts testDeps`). Both MUST decide outcomes with
 *   `applyInventoryOps` of @ronnage/shared, so they agree on every case; the shared contract cases
 *   (`test/inventory-repository-cases.ts`, W3) run against both.
 * - `InventoryAdminRepository` adds the read-only operator CLI queries (Drizzle only, W3).
 */
import type { CommitFailure, QuestCompletion } from '@ronnage/sim';
import type { InventoryOp, InventorySnapshot, LedgerEntry } from '@ronnage/shared';
import type { LedgerReason } from '../persistence/schema';

export type { CommitFailure } from '@ronnage/sim';
export type { InventoryOp, InventorySnapshot } from '@ronnage/shared';
export { LEDGER_REASONS, type LedgerReason } from '../persistence/schema';

/** Content rules both implementations need (from `balance.inventory` + items). */
export interface InventoryRules {
  /** `balance.inventory.slots`. */
  bagSlots: number;
  /** 1 for equipment and unknown ids, `balance.inventory.max_stack` for stackables. */
  maxStackOf(itemId: string): number;
}

/** One mutation as the zone room hands it over (from `inventory.mutation_requested`). */
export interface InventoryMutationInput {
  characterId: string;
  reason: LedgerReason;
  /** The sim's revision; the row must still have `inventory_version = expectedRevision`. */
  expectedRevision: number;
  ops: readonly InventoryOp[];
  /**
   * Loot pickup: `<room instance uuid>:<drop entity id>` (ADR 0028). Inserted into `loot_claim` in
   * the same transaction; an existing key = `already_claimed` (nothing written).
   */
  lootKey?: string;
  /**
   * M6.1 (ADR 0051): a quest hand-in. In the same transaction, right after the version check:
   * `INSERT INTO character_quest_done … ON CONFLICT DO NOTHING` (no row back = `already_claimed`, nothing
   * written; `xp_applied` starts false), then the running `character_quest` row is deleted.
   */
  quest?: QuestCompletion;
  /** Copied to every ledger row (`source_ref`); the loot key when absent and `lootKey` is set. */
  sourceRef?: string;
}

export type InventoryApplyResult =
  | {
      ok: true;
      /** `inventory_version` after the transaction (= expectedRevision + 1). */
      revision: number;
      /** Ids of the instances made by `create` ops (`opIndex` into `ops`). */
      created: Array<{ opIndex: number; instanceId: string }>;
      /** The transaction's `item_ledger.tx_id`. */
      txId: string;
    }
  | { ok: false; reason: CommitFailure; detail?: string };

export interface InventoryRepository {
  /**
   * The character's inventory (items sorted by `compareSlotKeys`). When `starter_kit_at` is null
   * it first grants `starterKit` (create ops for an empty inventory, `planStarterKit` of
   * @ronnage/shared, computed by the caller from the class) in ONE transaction: lock the character
   * row, re-check `starter_kit_at`, apply the ops (`applyInventoryOps`, new UUIDs), insert the
   * instances and ledger rows (reason `starter_kit`), set `starter_kit_at = now()` and
   * `inventory_version + 1`. A character that already holds items still gets its kit (old
   * characters have none). An empty kit only sets `starter_kit_at`. Null when the character does
   * not exist.
   */
  load(
    characterId: string,
    starterKit: readonly Extract<InventoryOp, { op: 'create' }>[],
  ): Promise<InventorySnapshot | null>;
  /**
   * Applies one mutation in ONE transaction: lock the character row (`SELECT … FOR UPDATE`;
   * missing → `not_found`), compare `inventory_version` (`conflict`), insert the loot claim
   * (`already_claimed`), read the character's `item_instance` rows, run `applyInventoryOps`
   * (`invalid_state` when refused), write the differences (new rows with UUIDs from
   * `randomUUID`, qty updates, deletions, slot changes through temporary `tmp:` slots so the unique
   * index never trips), insert one `item_ledger` row per `LedgerEntry` with one fresh `tx_id`,
   * update `currency` and `inventory_version + 1`. Any database error rolls everything back and
   * answers `db_error` (never throws).
   */
  apply(input: InventoryMutationInput): Promise<InventoryApplyResult>;
}

/** A character as the CLI resolves it (by id or by name, case-insensitive via `name_key`). */
export interface InventoryCharacterRef {
  id: string;
  name: string;
  classId: string;
  level: number;
  /** M4.11 (ADR 0042): soft delete time; null = live. */
  deletedAt: Date | null;
}

/** One `item_ledger` row for the CLI. */
export interface LedgerRecord extends LedgerEntry {
  id: number;
  txId: string;
  characterId: string;
  reason: LedgerReason;
  sourceRef: string | null;
  createdAt: Date;
}

/** Ledger sums vs. held items of one character (`inventory verify`). */
export interface InventoryVerifyResult {
  character: InventoryCharacterRef;
  ok: boolean;
  /** itemId → {ledger, held}; only mismatching ids. The currency appears as itemId `$currency`. */
  mismatches: Array<{ itemId: string; ledger: number; held: number }>;
}

/** M6 (ADR 0050): money one ledger reason brought to and took from characters. */
export interface EconomyFlow {
  reason: LedgerReason;
  /** Sum of the positive `currency_delta`. */
  in: number;
  /** Sum of the negative `currency_delta`, as a positive number. */
  out: number;
  /** Transactions that moved money. */
  transactions: number;
}

/** M6: pieces of one item that one shop reason moved. */
export interface EconomyItem {
  reason: 'shop_buy' | 'shop_sell' | 'shop_buyback';
  itemId: string;
  qty: number;
  transactions: number;
}

export interface EconomyData {
  flows: EconomyFlow[];
  items: EconomyItem[];
  /** M4.19 (ADR 0064): in no other number. */
  bots: { in: number; out: number } | null;
}

/** Read-only operator queries (CLI `inventory`, Drizzle only). */
export interface InventoryAdminRepository {
  /**
   * Resolves a character by UUID (any row) or by name (`characterNameKey`); null when unknown.
   * M4.11: a name prefers the live character, else the most recently deleted one.
   */
  findCharacter(ref: string): Promise<InventoryCharacterRef | null>;
  /** The current inventory WITHOUT granting the starter kit. */
  snapshot(characterId: string): Promise<InventorySnapshot | null>;
  /** Newest first, at most `limit` rows; M6: only one ledger reason when given. */
  ledger(characterId: string, limit: number, reason?: LedgerReason): Promise<LedgerRecord[]>;
  /**
   * M6 (`inventory economy`): the whole ledger since `since`, summed per reason (money, only reasons
   * that moved any) and per shop reason and item (pieces). M4.19: players only; `bots` = the money of the
   * server's bots, null when they moved none.
   */
  economy(since: Date): Promise<EconomyData>;
  /**
   * One character, or every character with ledger rows when `characterId` is omitted (M4.11:
   * deleted characters included, their ledger must still match).
   */
  verify(characterId?: string): Promise<InventoryVerifyResult[]>;
}
