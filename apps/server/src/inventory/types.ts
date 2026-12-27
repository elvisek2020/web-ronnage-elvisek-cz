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
import type { BuckleStep, CommitFailure, QuestCompletion } from '@ronnage/sim';
import type { EquipSlot } from '@ronnage/content-schema';
import type {
  ChestKind,
  ChestSnapshot,
  InventoryOp,
  InventorySnapshot,
  LedgerEntry,
} from '@ronnage/shared';
import type { CharacterAnswer } from '../characters/types';
import type { LedgerReason } from '../persistence/schema';

export type { CommitFailure } from '@ronnage/sim';
export type { ChestKind, ChestSnapshot, InventoryOp, InventorySnapshot } from '@ronnage/shared';
export { LEDGER_REASONS, type LedgerReason } from '../persistence/schema';

/** Content rules both implementations need (from `balance.inventory` + items). */
export interface InventoryRules {
  /** `balance.inventory.slots`. */
  bagSlots: number;
  /** 1 for equipment and unknown ids, `balance.inventory.max_stack` for stackables. */
  maxStackOf(itemId: string): number;
  /** M6.5: places of a chest (`balance.chest`); absent = chests have none. */
  chestPlaces?: Readonly<Record<ChestKind, number>>;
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
  /**
   * R3: the candle of another answer. The answer is written in the same transaction, its buttons stay: whoever leaves (or a server that stops)
   * between the candle and the commit in the zone comes back with what was paid for.
   */
  answer?: CharacterAnswer;
  /**
   * V3 (ADR 0097), always with the reason `temper` and never without it: the step that gold and grains of `ops` pay. Its row of `character_buckle` is written
   * in the same transaction, only when it is exactly the next step of that place (else `invalid_state`).
   */
  buckle?: BuckleStep;
  /** Copied to every ledger row (`source_ref`); the loot key when absent and `lootKey` is set. */
  sourceRef?: string;
  /**
   * M6.5 (ADR 0083): the chest that takes part, always with a reason `chest_*` and never without one. `ops`
   * then run through `applyChestOps` (zero-sum or nothing) and BOTH revisions grow by one.
   */
  chest?: { chestId: string; expectedRevision: number };
}

/** M6.5: everything a character reaches at a keeper, one consistent picture. */
export interface CharacterChests {
  bag: InventorySnapshot;
  own: ChestSnapshot;
  shared: ChestSnapshot;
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
   * not exist. V3: `buckles` = its steps, absent without any; read behind the same lock.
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
   * update `currency` and `inventory_version + 1`. Any database error answers `db_error` (never throws):
   * whole or not at all, but which of the two only the next read says (the answer to the commit may be
   * lost). The same input again is safe, it can only be a `conflict`.
   *
   * M6.5, with `chest`: after the character row the row of that ONE chest is locked (always in this order;
   * not a chest of the character or its account → `not_found`, another revision → `chest_conflict`), and
   * `applyChestOps` decides (`invalid_state` when refused, also for money in an own chest).
   */
  apply(input: InventoryMutationInput): Promise<InventoryApplyResult>;
  /**
   * M6.5: the bag and both chests of a character as they are now. Creates the chests that are missing, then
   * reads all three as ONE state behind the lock of the character row, so it also waits for a transaction
   * that is still committing after a lost answer. Grants no starter kit. Null when the character does not
   * exist; database errors reject (like `load`).
   */
  openChests(characterId: string): Promise<CharacterChests | null>;
  /**
   * M6.5 (ADR 0084): what characters wear (item id per place of the paper doll), for the list of characters.
   * One read without a lock and without a starter kit. Whoever wears nothing or does not exist is not in the
   * map; database errors reject.
   */
  equippedOf(
    characterIds: readonly string[],
  ): Promise<ReadonlyMap<string, Partial<Record<EquipSlot, string>>>>;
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
  /** M6.5: the row belongs to the side of a chest of this kind; null = to the character. */
  chest: ChestKind | null;
  /** M6.5: name of the character that did it (rows of a shared chest may be of another one); null = gone. */
  characterName: string | null;
}

/** M6.5: the chests of a character for the CLI; null = never opened. */
export interface ChestsRecord {
  accountId: string;
  own: ChestSnapshot | null;
  shared: ChestSnapshot | null;
}

/** itemId → {ledger, held}; only mismatching ids. The currency appears as itemId `$currency`. */
export type VerifyMismatches = Array<{ itemId: string; ledger: number; held: number }>;

/** Ledger sums vs. held items of one character (`inventory verify`). */
export interface InventoryVerifyResult {
  character: InventoryCharacterRef;
  ok: boolean;
  mismatches: VerifyMismatches;
}

/** M6.5: the same for one chest. */
export interface ChestVerifyResult {
  chestId: string;
  kind: ChestKind;
  /** The character of an own chest; null for a shared one. */
  character: InventoryCharacterRef | null;
  /** The account of a shared chest; null for an own one. */
  accountId: string | null;
  ok: boolean;
  mismatches: VerifyMismatches;
}

/** M6.5: a chest transaction that made or destroyed something (it must add up to zero). */
export interface BrokenTransaction {
  txId: string;
  characterId: string;
  /** Item id or `$currency` → what the rows add up to. */
  sums: Array<{ itemId: string; sum: number }>;
}

export interface InventoryVerifyReport {
  /** Everything below is all right. */
  ok: boolean;
  characters: InventoryVerifyResult[];
  chests: ChestVerifyResult[];
  /** M6.5: chest transactions (`checked`), only the broken ones by name. */
  transactions: { checked: number; broken: BrokenTransaction[] };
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
  /**
   * Newest first, at most `limit` rows; M6: only one ledger reason when given. M6.5: with `chest` every row
   * of that chest of the character, also those of the other characters of the account.
   */
  ledger(
    characterId: string,
    limit: number,
    reason?: LedgerReason,
    chest?: ChestKind,
  ): Promise<LedgerRecord[]>;
  /** M6.5: both chests of a character without creating them; null when it does not exist. */
  chestsOf(characterId: string): Promise<ChestsRecord | null>;
  /**
   * M6 (`inventory economy`): the whole ledger since `since`, summed per reason (money, only reasons
   * that moved any) and per shop reason and item (pieces). M4.19: players only (G1: no guests, neither living nor removed); `bots` = the money of the
   * server's bots, null when they moved none. M6.5: without chests, there money only changes its place.
   */
  economy(since: Date): Promise<EconomyData>;
  /**
   * One character with its two chests and their transactions, or everything: every character with ledger
   * rows, things or money (M4.11: deleted characters included, their ledger must still match), every chest
   * and every chest transaction. All of it in ONE snapshot of the database (M6.5), so it is exact while
   * the game runs.
   */
  verify(characterId?: string): Promise<InventoryVerifyReport>;
}
