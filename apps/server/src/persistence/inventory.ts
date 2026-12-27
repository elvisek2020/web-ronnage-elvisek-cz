/**
 * Drizzle InventoryService (M5, ADR 0027, docs/milestones/M5.md §6.1): every item and currency
 * movement is ONE transaction with its `item_ledger` rows. Semantics per method in
 * `inventory/types.ts`; outcomes are decided by `applyInventoryOps` of @ronnage/shared (the sim and
 * the memory repository use the same function, so they agree on every case).
 *
 * `apply` (one `db.transaction`):
 *  1. `SELECT … FROM character WHERE id = $1 FOR UPDATE` (row lock serialises every mutation of the
 *     character; none → `not_found`),
 *  2. `inventory_version` must equal `expectedRevision` (else `conflict`),
 *  3. loot pickups insert into `loot_claim` (`ON CONFLICT DO NOTHING`: an existing or concurrently
 *     committed key → `already_claimed`; a concurrent uncommitted insert of the same key makes us
 *     wait for it, so exactly one transaction wins); a quest hand-in (M6.1, ADR 0051) inserts its
 *     `character_quest_done` row the same way and deletes the running `character_quest` row,
 *  4. the character's `item_instance` rows → snapshot → `applyInventoryOps` with `randomUUID()`
 *     (refused → `invalid_state`, the whole transaction rolls back incl. the claim),
 *  5. writes: deletions, then changed slots through `tmp:<id>`, then final owners, slots and quantities,
 *     then inserts (`created_reason` = reason), so the unique (owner, slot) indexes never trip. At most
 *     one statement each, however many things move,
 *  6. one `item_ledger` row per recorded `LedgerEntry` with one fresh `tx_id` (pure in-bag
 *     rearrangements are not recorded, `recordedLedgerEntries`, ADR 0027),
 *     V3 (ADR 0097): the step of a buckle is written here, behind its price, and only when it is exactly the next one,
 *  7. `UPDATE character SET currency, inventory_version = inventory_version + 1` (never `version`:
 *     position/HP saves and inventory changes never conflict).
 *
 * M6.5 (ADR 0083), `apply` with `chest`: between 2 and 3 the row of that ONE `item_chest` is locked, in 4 and 5
 * bag and chest are one state (`applyChestOps`), a ledger row of the chest's side carries its `chest_id`, and 7 also
 * writes the chest (`revision + 1`, `currency`). LOCK ORDER FOR EVER: `character`, then one `item_chest`, nothing after
 * it; never the account row (`softDelete` locks account → character, so that would be a cycle). Two characters of an
 * account meet only at the shared chest, the last lock of both, hence no deadlock.
 *
 * Database errors answer `db_error` (logged through `loggableError` with the character id, never thrown): the
 * transaction is whole or not there at all (also when neither a statement nor the rollback gets an answer, see
 * `transactionsOf` in db.ts), and after a lost answer to the commit it is whole: read again. `load` errors propagate (the room maps them to 4500).
 */
import { randomUUID } from 'node:crypto';
import {
  applyInventoryOps,
  characterNameKey,
  recordedLedgerEntries,
  compareSlotKeys,
  parseSlotKey,
  temperedBuckles,
  type BuckleSteps,
  type ChestKind,
  type ChestSnapshot,
  type InventoryItem,
  type InventorySnapshot,
  type LedgerEntry,
} from '@ronnage/shared';
import type { EquipSlot } from '@ronnage/content-schema';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  like,
  lt,
  ne,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import {
  applyMutation,
  buckleInputError,
  CHEST_REASONS,
  chestInputError,
} from '../inventory/chest-move';
import type {
  BrokenTransaction,
  CharacterChests,
  ChestsRecord,
  ChestVerifyResult,
  CommitFailure,
  EconomyItem,
  InventoryAdminRepository,
  InventoryApplyResult,
  InventoryMutationInput,
  InventoryOp,
  InventoryRepository,
  InventoryRules,
  InventoryVerifyReport,
  LedgerReason,
  LedgerRecord,
  VerifyMismatches,
} from '../inventory/types';
import { loggableError, type Logger } from '../logger';
import type { Db } from './db';
import { isUuid } from './pg-errors';
import {
  account,
  type AccountKind,
  character,
  characterBuckle,
  characterQuest,
  characterQuestDone,
  itemChest,
  itemInstance,
  itemLedger,
  lootClaim,
} from './schema';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Most ledger rows `ledger()` returns. */
export const INVENTORY_LEDGER_MAX_LIMIT = 1000;

/** Item id under which `verify` reports a currency mismatch. */
export const CURRENCY_VERIFY_ID = '$currency';

export interface InventoryRepositoryOptions {
  /** Logs `db_error` and skipped starter kits (warn/error). Silent when absent. */
  readonly logger?: Logger;
}

/** Thrown inside a transaction to roll it back with a result (never escapes this module). */
class Abort extends Error {
  constructor(readonly result: Extract<InventoryApplyResult, { ok: false }>) {
    super(`inventory transaction aborted: ${result.reason}`);
  }
}

const sortItems = (items: InventoryItem[]): InventoryItem[] =>
  items.sort((a, b) => compareSlotKeys(a.slot, b.slot));

async function lockCharacter(tx: Tx, characterId: string) {
  const [row] = await tx
    .select({
      currency: character.currency,
      inventoryVersion: character.inventoryVersion,
      starterKitAt: character.starterKitAt,
      accountId: character.accountId,
    })
    .from(character)
    .where(eq(character.id, characterId))
    .for('update');
  return row ?? null;
}

const itemColumns = {
  slot: itemInstance.slot,
  instanceId: itemInstance.id,
  itemId: itemInstance.itemId,
  qty: itemInstance.qty,
};

async function readItems(tx: Tx | Db, characterId: string): Promise<InventoryItem[]> {
  const rows = await tx
    .select(itemColumns)
    .from(itemInstance)
    .where(eq(itemInstance.characterId, characterId));
  return sortItems(rows);
}

/** V3: the steps of the buckles as a part of a snapshot, nothing for a character without any. */
async function readBuckles(tx: Tx | Db, characterId: string): Promise<{ buckles?: BuckleSteps }> {
  const rows = await tx
    .select({ slot: characterBuckle.slot, step: characterBuckle.step })
    .from(characterBuckle)
    .where(eq(characterBuckle.characterId, characterId));
  return rows.length === 0
    ? {}
    : { buckles: Object.fromEntries(rows.map(({ slot, step }) => [slot, step])) };
}

/**
 * M6.5: the chest a move is about, locked; the caller holds the character row. Its things are read after the lock, in a
 * statement of their own: that one sees what the holder before us committed.
 */
async function lockChest(
  tx: Tx,
  chestId: string,
  who: { characterId: string; accountId: string },
): Promise<ChestSnapshot | null> {
  if (!isUuid(chestId)) return null;
  const [row] = await tx.select().from(itemChest).where(eq(itemChest.id, chestId)).for('update');
  if (!row || (row.characterId !== who.characterId && row.accountId !== who.accountId)) return null;
  const items = await tx
    .select(itemColumns)
    .from(itemInstance)
    .where(eq(itemInstance.chestId, chestId));
  return {
    chestId,
    kind: row.characterId === null ? 'shared' : 'own',
    revision: row.revision,
    currency: row.currency,
    items: sortItems(items),
  };
}

/** M6.5: both chests with their things in ONE statement, so nobody's commit can come between. */
async function readChests(
  tx: Tx | Db,
  who: { characterId: string; accountId: string },
): Promise<Pick<ChestsRecord, 'own' | 'shared'>> {
  const rows = await tx
    .select({ chest: itemChest, item: itemColumns })
    .from(itemChest)
    .leftJoin(itemInstance, eq(itemInstance.chestId, itemChest.id))
    .where(or(eq(itemChest.characterId, who.characterId), eq(itemChest.accountId, who.accountId)));
  const chests: Pick<ChestsRecord, 'own' | 'shared'> = { own: null, shared: null };
  for (const { chest, item } of rows) {
    const kind: ChestKind = chest.characterId === null ? 'shared' : 'own';
    const { id: chestId, revision, currency } = chest;
    const snapshot = (chests[kind] ??= { chestId, kind, revision, currency, items: [] });
    if (item) snapshot.items.push(item);
  }
  for (const chest of [chests.own, chests.shared]) if (chest) sortItems(chest.items);
  return chests;
}

/** A thing with the side it belongs to, as `item_instance` has it. */
interface StoredItem extends InventoryItem {
  readonly characterId: string | null;
  readonly chestId: string | null;
}
const ofCharacter = (items: readonly InventoryItem[], characterId: string): StoredItem[] =>
  items.map((item) => ({ ...item, characterId, chestId: null }));
const ofChest = (items: readonly InventoryItem[], chestId: string): StoredItem[] =>
  items.map((item) => ({ ...item, characterId: null, chestId }));

/** The locks make another number impossible; if it happens all the same, nothing may be written. */
function expectRows(what: string, wanted: number, rowCount: number | null): void {
  if (rowCount !== wanted) throw new Error(`${what}: ${rowCount} rows instead of ${wanted}`);
}

/**
 * Writes the difference between two states (inside the locked transaction): deletions, temporary slots for every moved
 * row, final owners, slots and quantities, inserts. A thing that goes from a bag into a chest is one row that changes its
 * owner and slot in one UPDATE (its id and `created_at` stay).
 */
async function writeDifference(
  tx: Tx,
  before: readonly StoredItem[],
  after: readonly StoredItem[],
  reason: LedgerReason,
): Promise<void> {
  const old = new Map(before.map((item) => [item.instanceId, item]));
  const next = new Set(after.map((item) => item.instanceId));
  const deleted = before.filter((item) => !next.has(item.instanceId)).map((i) => i.instanceId);
  const moved: StoredItem[] = [];
  const updated: StoredItem[] = [];
  const inserted: StoredItem[] = [];
  for (const item of after) {
    const previous = old.get(item.instanceId);
    if (!previous) {
      inserted.push(item);
      continue;
    }
    const elsewhere = previous.slot !== item.slot || previous.chestId !== item.chestId;
    if (elsewhere) moved.push(item);
    if (elsewhere || previous.qty !== item.qty) updated.push(item);
  }
  if (deleted.length > 0) {
    const { rowCount } = await tx.delete(itemInstance).where(inArray(itemInstance.id, deleted));
    expectRows('items deleted', deleted.length, rowCount);
  }
  if (moved.length > 0) {
    const { rowCount } = await tx
      .update(itemInstance)
      .set({ slot: sql`'tmp:' || ${itemInstance.id}::text` })
      .where(
        inArray(
          itemInstance.id,
          moved.map((item) => item.instanceId),
        ),
      );
    expectRows('items lifted', moved.length, rowCount);
  }
  if (updated.length > 0) {
    const rows = updated.map(
      ({ instanceId, slot, qty, characterId, chestId }) =>
        sql`(${instanceId}::uuid, ${slot}::text, ${qty}::integer, ${characterId}::uuid, ${chestId}::uuid)`,
    );
    const { rowCount } = await tx.execute(sql`
      UPDATE ${itemInstance} AS i
      SET slot = v.slot, qty = v.qty, character_id = v.character_id, chest_id = v.chest_id, updated_at = now()
      FROM (VALUES ${sql.join(rows, sql`, `)}) AS v(id, slot, qty, character_id, chest_id)
      WHERE i.id = v.id`);
    expectRows('items updated', updated.length, rowCount);
  }
  if (inserted.length > 0) {
    await tx.insert(itemInstance).values(
      inserted.map((item) => ({
        id: item.instanceId,
        characterId: item.characterId,
        chestId: item.chestId,
        itemId: item.itemId,
        qty: item.qty,
        slot: item.slot,
        createdReason: reason,
      })),
    );
  }
}

async function writeLedger(
  tx: Tx,
  entries: readonly LedgerEntry[],
  meta: {
    txId: string;
    characterId: string;
    reason: LedgerReason;
    sourceRef: string | null;
    chestId?: string;
  },
): Promise<void> {
  const recorded = recordedLedgerEntries(entries);
  if (recorded.length === 0) return;
  await tx.insert(itemLedger).values(
    recorded.map((entry) => ({
      txId: meta.txId,
      characterId: meta.characterId,
      reason: meta.reason,
      op: entry.op,
      instanceId: entry.instanceId,
      itemId: entry.itemId,
      qtyDelta: entry.qtyDelta,
      currencyDelta: entry.currencyDelta,
      fromSlot: entry.fromSlot,
      toSlot: entry.toSlot,
      sourceRef: meta.sourceRef,
      chestId: entry.owner === 'chest' ? (meta.chestId ?? null) : null,
    })),
  );
}

export function createInventoryRepository(
  db: Db,
  rules: InventoryRules,
  options: InventoryRepositoryOptions = {},
): InventoryRepository {
  const logger = options.logger?.child({ component: 'inventory' });
  const applyOptions = () => ({
    bagSlots: rules.bagSlots,
    maxStackOf: (itemId: string) => rules.maxStackOf(itemId),
    newInstanceId: () => randomUUID(),
  });

  return {
    async load(characterId, starterKit) {
      if (!isUuid(characterId)) return null;
      return db.transaction(async (tx) => {
        const row = await lockCharacter(tx, characterId);
        if (!row) return null;
        const items = await readItems(tx, characterId);
        const snapshot: InventorySnapshot = {
          revision: row.inventoryVersion,
          currency: row.currency,
          items,
          ...(await readBuckles(tx, characterId)),
        };
        if (row.starterKitAt !== null) return snapshot;

        const kit: readonly InventoryOp[] = starterKit;
        const result = kit.length > 0 ? applyInventoryOps(snapshot, kit, applyOptions()) : null;
        if (result && !result.ok) {
          // Never block a character over a kit that no longer fits: mark it granted, log it.
          logger?.warn(
            { characterId, opIndex: result.opIndex, detail: result.detail },
            'starter kit skipped',
          );
        }
        if (result?.ok) {
          await writeDifference(
            tx,
            ofCharacter(items, characterId),
            ofCharacter(result.snapshot.items, characterId),
            'starter_kit',
          );
          await writeLedger(tx, result.ledger, {
            txId: randomUUID(),
            characterId,
            reason: 'starter_kit',
            sourceRef: null,
          });
          await tx
            .update(character)
            .set({
              starterKitAt: sql`now()`,
              inventoryVersion: sql`${character.inventoryVersion} + 1`,
            })
            .where(eq(character.id, characterId));
          return { ...result.snapshot, buckles: snapshot.buckles };
        }
        await tx
          .update(character)
          .set({ starterKitAt: sql`now()` })
          .where(eq(character.id, characterId));
        return snapshot;
      });
    },

    async apply(input: InventoryMutationInput): Promise<InventoryApplyResult> {
      const { characterId } = input;
      if (!isUuid(characterId)) return { ok: false, reason: 'not_found' };
      const wrong = chestInputError(input) ?? buckleInputError(input);
      if (wrong !== null) return { ok: false, reason: 'invalid_state', detail: wrong };
      try {
        return await db.transaction(async (tx): Promise<InventoryApplyResult> => {
          const row = await lockCharacter(tx, characterId);
          if (!row) throw new Abort({ ok: false, reason: 'not_found' });
          if (row.inventoryVersion !== input.expectedRevision) {
            throw new Abort({
              ok: false,
              reason: 'conflict',
              detail: `revision ${row.inventoryVersion} != ${input.expectedRevision}`,
            });
          }
          const chest = input.chest
            ? await lockChest(tx, input.chest.chestId, { characterId, accountId: row.accountId })
            : null;
          if (input.chest) {
            if (!chest) throw new Abort({ ok: false, reason: 'not_found', detail: 'chest' });
            if (chest.revision !== input.chest.expectedRevision) {
              throw new Abort({
                ok: false,
                reason: 'chest_conflict',
                detail: `chest revision ${chest.revision} != ${input.chest.expectedRevision}`,
              });
            }
          }
          const txId = randomUUID();
          if (input.lootKey !== undefined) {
            const claimed = await tx
              .insert(lootClaim)
              .values({ lootKey: input.lootKey, characterId, txId })
              .onConflictDoNothing()
              .returning({ lootKey: lootClaim.lootKey });
            if (claimed.length === 0) throw new Abort({ ok: false, reason: 'already_claimed' });
          }
          if (input.quest) {
            const { questId, period, xp, sp } = input.quest;
            const finished = await tx
              .insert(characterQuestDone)
              .values({ characterId, questId, period, xp, sp, txId })
              .onConflictDoNothing()
              .returning({ questId: characterQuestDone.questId });
            if (finished.length === 0) throw new Abort({ ok: false, reason: 'already_claimed' });
            await tx
              .delete(characterQuest)
              .where(
                and(
                  eq(characterQuest.characterId, characterId),
                  eq(characterQuest.questId, questId),
                ),
              );
          }
          const items = await readItems(tx, characterId);
          const before: InventorySnapshot = {
            revision: row.inventoryVersion,
            currency: row.currency,
            items,
          };
          const result = applyMutation(before, chest, input.ops, rules, randomUUID);
          if (!result.ok) {
            throw new Abort({
              ok: false,
              reason: 'invalid_state',
              detail: `op ${result.opIndex}: ${result.detail}`,
            });
          }
          const { bag } = result;
          const stored = ofCharacter(items, characterId);
          const changed = ofCharacter(bag.items, characterId);
          if (chest && result.chest) {
            stored.push(...ofChest(chest.items, chest.chestId));
            changed.push(...ofChest(result.chest.items, chest.chestId));
          }
          await writeDifference(tx, stored, changed, input.reason);
          await writeLedger(tx, result.ledger, {
            txId,
            characterId,
            reason: input.reason,
            sourceRef: input.sourceRef ?? input.lootKey ?? null,
            ...(chest ? { chestId: chest.chestId } : {}),
          });
          if (input.buckle) {
            const { slot, step } = input.buckle;
            const { buckles } = await readBuckles(tx, characterId);
            if (!temperedBuckles(buckles, { slot, step })) {
              throw new Abort({
                ok: false,
                reason: 'invalid_state',
                detail: `buckle ${slot}: ${step} is not the next step`,
              });
            }
            await tx
              .insert(characterBuckle)
              .values({ characterId, slot, step })
              .onConflictDoUpdate({
                target: [characterBuckle.characterId, characterBuckle.slot],
                set: { step, updatedAt: sql`now()` },
              });
          }
          await tx
            .update(character)
            .set({
              currency: bag.currency,
              inventoryVersion: sql`${character.inventoryVersion} + 1`,
              ...(input.answer === undefined
                ? {}
                : { answer: input.answer, answerRank: sql`greatest(${character.answerRank}, 1)` }),
            })
            .where(eq(character.id, characterId));
          if (chest && result.chest) {
            await tx
              .update(itemChest)
              .set({ currency: result.chest.currency, revision: result.chest.revision })
              .where(eq(itemChest.id, chest.chestId));
          }
          return {
            ok: true,
            revision: bag.revision,
            created: result.created,
            txId,
          };
        });
      } catch (error) {
        if (error instanceof Abort) return error.result;
        logger?.error(
          { err: loggableError(error), characterId, reason: input.reason },
          'inventory transaction failed',
        );
        const failure: CommitFailure = 'db_error';
        return { ok: false, reason: failure };
      }
    },

    async openChests(characterId): Promise<CharacterChests | null> {
      if (!isUuid(characterId)) return null;
      // Two statements on their own, each with ONE parent row (a foreign key takes a share lock on it): the
      // account must never be touched by a transaction that holds a character.
      const me = sql`FROM ${character} WHERE ${character.id} = ${characterId} ON CONFLICT DO NOTHING`;
      await db.execute(sql`INSERT INTO ${itemChest} (character_id) SELECT ${character.id} ${me}`);
      await db.execute(
        sql`INSERT INTO ${itemChest} (account_id) SELECT ${character.accountId} ${me}`,
      );
      return db.transaction(async (tx) => {
        const row = await lockCharacter(tx, characterId);
        if (!row) return null;
        const bag: InventorySnapshot = {
          revision: row.inventoryVersion,
          currency: row.currency,
          items: await readItems(tx, characterId),
          ...(await readBuckles(tx, characterId)),
        };
        const { own, shared } = await readChests(tx, { characterId, accountId: row.accountId });
        if (!own || !shared) throw new Error('a chest is missing right after it was created');
        return { bag, own, shared };
      });
    },

    async equippedOf(characterIds) {
      const worn = new Map<string, Partial<Record<EquipSlot, string>>>();
      const ids = characterIds.filter(isUuid);
      if (ids.length === 0) return worn;
      const rows = await db
        .select({
          characterId: itemInstance.characterId,
          slot: itemInstance.slot,
          itemId: itemInstance.itemId,
        })
        .from(itemInstance)
        .where(and(inArray(itemInstance.characterId, ids), like(itemInstance.slot, 'equip:%')));
      for (const { characterId, slot, itemId } of rows) {
        const place = parseSlotKey(slot);
        if (characterId === null || place?.kind !== 'equip') continue;
        const mine = worn.get(characterId) ?? {};
        mine[place.slot] = itemId;
        worn.set(characterId, mine);
      }
      return worn;
    },
  };
}

/** Housekeeping of `loot_claim` (M5 §6.8, LOOT_CLAIM_RETENTION_DAYS); the ledger is never deleted. */
export interface LootClaimRepository {
  /** Deletes claims with `created_at < before`; returns the number of deleted rows. */
  deleteOlderThan(before: Date): Promise<number>;
}

export function createLootClaimRepository(db: Db): LootClaimRepository {
  return {
    async deleteOlderThan(before) {
      const rows = await db
        .delete(lootClaim)
        .where(lt(lootClaim.createdAt, before))
        .returning({ lootKey: lootClaim.lootKey });
      return rows.length;
    },
  };
}

/** Clamps `ledger --limit` to 1..INVENTORY_LEDGER_MAX_LIMIT. */
export function clampLedgerLimit(limit: number): number {
  if (!Number.isFinite(limit)) return 1;
  return Math.min(INVENTORY_LEDGER_MAX_LIMIT, Math.max(1, Math.floor(limit)));
}

/** `bigint` sums come back from node-postgres as strings. */
const toNumber = (value: unknown): number => {
  const parsed = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

const refColumns = {
  id: character.id,
  name: character.name,
  classId: character.classId,
  level: character.level,
  deletedAt: character.deletedAt,
};

async function chestsOf(db: Db, characterId: string): Promise<ChestsRecord | null> {
  if (!isUuid(characterId)) return null;
  const [row] = await db
    .select({ accountId: character.accountId })
    .from(character)
    .where(eq(character.id, characterId));
  if (!row) return null;
  return { ...row, ...(await readChests(db, { characterId, accountId: row.accountId })) };
}

// --- verify (M5; M6.5: chests and chest transactions) ---------------------------------------------

const NOTHING: InventoryVerifyReport = {
  ok: true,
  characters: [],
  chests: [],
  transactions: { checked: 0, broken: [] },
};

/** Sums per owner and item; money under `CURRENCY_VERIFY_ID`. */
type Sums = Map<string, Map<string, number>>;

function addTo(sums: Sums, owner: string | null, itemId: string, amount: number): void {
  if (owner === null || amount === 0) return;
  const mine = sums.get(owner) ?? new Map<string, number>();
  mine.set(itemId, (mine.get(itemId) ?? 0) + amount);
  sums.set(owner, mine);
}

/** Items in the order of their ids, money last. */
function mismatchesOf(owner: string, ledger: Sums, held: Sums): VerifyMismatches {
  const booked = ledger.get(owner) ?? new Map<string, number>();
  const real = held.get(owner) ?? new Map<string, number>();
  const ids = [...new Set([...booked.keys(), ...real.keys()])].sort(
    (a, b) =>
      Number(a === CURRENCY_VERIFY_ID) - Number(b === CURRENCY_VERIFY_ID) || (a < b ? -1 : 1),
  );
  return ids
    .map((itemId) => ({ itemId, ledger: booked.get(itemId) ?? 0, held: real.get(itemId) ?? 0 }))
    .filter((row) => row.ledger !== row.held);
}

/**
 * The three sums of ADR 0083, the statements one after another on the connection of the transaction:
 *  - per character: rows WITHOUT a chest = bag, paper doll and money,
 *  - per chest: rows of that chest = what lies in it and its money,
 *  - per chest transaction: every item and the money add up to zero.
 */
async function verifyIn(tx: Tx, characterId: string | undefined): Promise<InventoryVerifyReport> {
  const refs = await tx
    .select({ ...refColumns, accountId: character.accountId, currency: character.currency })
    .from(character)
    .where(characterId === undefined ? undefined : eq(character.id, characterId))
    .orderBy(asc(character.nameKey));
  const [one] = refs;
  if (!one) return NOTHING;
  const chests = await tx
    .select()
    .from(itemChest)
    .where(
      characterId === undefined
        ? undefined
        : or(eq(itemChest.characterId, one.id), eq(itemChest.accountId, one.accountId)),
    )
    .orderBy(asc(itemChest.createdAt), asc(itemChest.id));
  const chestIds = chests.map((chest) => chest.id);
  /** Rows of the characters (chest null) and of the chests that are looked at. */
  const wanted = (owner: typeof itemLedger | typeof itemInstance, mine: SQL | undefined) =>
    characterId === undefined
      ? undefined
      : or(mine, chestIds.length > 0 ? inArray(owner.chestId, chestIds) : undefined);

  const ledgerRows = await tx
    .select({
      // Rows of a chest belong to the chest, whoever wrote them.
      characterId: sql<
        string | null
      >`case when ${itemLedger.chestId} is null then ${itemLedger.characterId} end`.as('owner'),
      chestId: itemLedger.chestId,
      itemId: itemLedger.itemId,
      qty: sql<string>`sum(${itemLedger.qtyDelta})`,
      currency: sql<string>`sum(${itemLedger.currencyDelta})`,
    })
    .from(itemLedger)
    .where(
      wanted(
        itemLedger,
        and(isNull(itemLedger.chestId), eq(itemLedger.characterId, characterId ?? '')),
      ),
    )
    .groupBy(sql`1`, itemLedger.chestId, itemLedger.itemId);
  const heldRows = await tx
    .select({
      characterId: itemInstance.characterId,
      chestId: itemInstance.chestId,
      itemId: itemInstance.itemId,
      qty: sql<string>`sum(${itemInstance.qty})`,
    })
    .from(itemInstance)
    .where(wanted(itemInstance, eq(itemInstance.characterId, characterId ?? '')))
    .groupBy(itemInstance.characterId, itemInstance.chestId, itemInstance.itemId);

  const ledger: Sums = new Map();
  const held: Sums = new Map();
  /** Characters without a trace of things or money are not reported (M5). */
  const traced = new Set<string>();
  for (const row of ledgerRows) {
    const owner = row.chestId ?? row.characterId;
    if (owner !== null) traced.add(owner);
    if (row.itemId !== null) addTo(ledger, owner, row.itemId, toNumber(row.qty));
    addTo(ledger, owner, CURRENCY_VERIFY_ID, toNumber(row.currency));
  }
  for (const row of heldRows) {
    const owner = row.chestId ?? row.characterId;
    if (owner !== null) traced.add(owner);
    addTo(held, owner, row.itemId, toNumber(row.qty));
  }
  for (const { id, currency } of [...refs, ...chests]) {
    if (currency !== 0) traced.add(id);
    addTo(held, id, CURRENCY_VERIFY_ID, currency);
  }

  const refOf = new Map(
    refs.map(({ accountId: _account, currency: _currency, ...ref }) => [ref.id, ref]),
  );
  const characters = [...refOf.values()]
    .filter((ref) => characterId !== undefined || traced.has(ref.id))
    .map((ref) => {
      const mismatches = mismatchesOf(ref.id, ledger, held);
      return { character: ref, ok: mismatches.length === 0, mismatches };
    });
  const checkedChests = chests.map((chest): ChestVerifyResult => {
    const mismatches = mismatchesOf(chest.id, ledger, held);
    return {
      chestId: chest.id,
      kind: chest.characterId === null ? 'shared' : 'own',
      character: chest.characterId === null ? null : (refOf.get(chest.characterId) ?? null),
      accountId: chest.accountId,
      ok: mismatches.length === 0,
      mismatches,
    };
  });
  const transactions = await verifyChestTransactions(tx, characterId, chestIds);
  return {
    ok:
      [...characters, ...checkedChests].every((result) => result.ok) &&
      transactions.broken.length === 0,
    characters,
    chests: checkedChests,
    transactions,
  };
}

async function verifyChestTransactions(
  tx: Tx,
  characterId: string | undefined,
  chestIds: readonly string[],
): Promise<InventoryVerifyReport['transactions']> {
  // Every row of a transaction, also the side of a chest or character that is not looked at.
  const ofChests = and(
    inArray(itemLedger.reason, [...CHEST_REASONS]),
    characterId === undefined
      ? undefined
      : or(
          eq(itemLedger.characterId, characterId),
          chestIds.length > 0 ? inArray(itemLedger.chestId, [...chestIds]) : undefined,
        ),
  );
  const [count] = await tx
    .select({ checked: sql<string>`count(distinct ${itemLedger.txId})` })
    .from(itemLedger)
    .where(ofChests);
  const checked = toNumber(count?.checked ?? 0);
  if (checked === 0) return { checked, broken: [] };
  const rows = await tx
    .select({
      txId: itemLedger.txId,
      characterId: sql<string>`min(${itemLedger.characterId}::text)`,
      itemId: itemLedger.itemId,
      qty: sql<string>`sum(${itemLedger.qtyDelta})`,
      currency: sql<string>`sum(${itemLedger.currencyDelta})`,
    })
    .from(itemLedger)
    .where(
      inArray(
        itemLedger.txId,
        tx.select({ txId: itemLedger.txId }).from(itemLedger).where(ofChests),
      ),
    )
    .groupBy(itemLedger.txId, itemLedger.itemId)
    .having(sql`sum(${itemLedger.qtyDelta}) <> 0 or sum(${itemLedger.currencyDelta}) <> 0`)
    .orderBy(asc(itemLedger.txId), asc(itemLedger.itemId));
  const broken = new Map<string, BrokenTransaction>();
  for (const { txId, characterId: who, itemId, qty, currency } of rows) {
    const found = broken.get(txId) ?? { txId, characterId: who, sums: [] };
    if (itemId !== null && toNumber(qty) !== 0) found.sums.push({ itemId, sum: toNumber(qty) });
    if (toNumber(currency) !== 0)
      found.sums.push({ itemId: CURRENCY_VERIFY_ID, sum: toNumber(currency) });
    broken.set(txId, found);
  }
  return { checked, broken: [...broken.values()] };
}

export function createInventoryAdminRepository(db: Db): InventoryAdminRepository {
  return {
    async findCharacter(ref) {
      const trimmed = ref.trim();
      if (trimmed.length === 0) return null;
      if (isUuid(trimmed)) {
        const [row] = await db
          .select(refColumns)
          .from(character)
          .where(eq(character.id, trimmed))
          .limit(1);
        return row ?? null;
      }
      // M4.11 (ADR 0042): names repeat after a deletion; the live character first, then the most
      // recently deleted one.
      const [row] = await db
        .select(refColumns)
        .from(character)
        .where(eq(character.nameKey, characterNameKey(trimmed)))
        .orderBy(sql`${character.deletedAt} IS NOT NULL`, desc(character.deletedAt))
        .limit(1);
      return row ?? null;
    },

    async snapshot(characterId) {
      if (!isUuid(characterId)) return null;
      const [row] = await db
        .select({ currency: character.currency, inventoryVersion: character.inventoryVersion })
        .from(character)
        .where(eq(character.id, characterId));
      if (!row) return null;
      return {
        revision: row.inventoryVersion,
        currency: row.currency,
        items: await readItems(db, characterId),
        ...(await readBuckles(db, characterId)),
      };
    },

    async ledger(characterId, limit, reason, chest) {
      if (!isUuid(characterId)) return [];
      let side = eq(itemLedger.characterId, characterId);
      if (chest !== undefined) {
        const chests = await chestsOf(db, characterId);
        const chestId = chests?.[chest]?.chestId;
        if (chestId === undefined) return [];
        side = eq(itemLedger.chestId, chestId);
      }
      const rows = await db
        .select({ row: itemLedger, ofCharacter: itemChest.characterId, name: character.name })
        .from(itemLedger)
        .leftJoin(itemChest, eq(itemChest.id, itemLedger.chestId))
        .leftJoin(character, eq(character.id, itemLedger.characterId))
        .where(and(side, reason === undefined ? undefined : eq(itemLedger.reason, reason)))
        .orderBy(desc(itemLedger.id))
        .limit(clampLedgerLimit(limit));
      return rows.map(({ row, ofCharacter, name }): LedgerRecord => ({
        id: row.id,
        txId: row.txId,
        characterId: row.characterId,
        reason: row.reason,
        op: row.op,
        instanceId: row.instanceId,
        itemId: row.itemId,
        qtyDelta: row.qtyDelta,
        currencyDelta: row.currencyDelta,
        fromSlot: row.fromSlot,
        toSlot: row.toSlot,
        sourceRef: row.sourceRef,
        createdAt: row.createdAt,
        chest: row.chestId === null ? null : ofCharacter === null ? 'shared' : 'own',
        characterName: name,
      }));
    },

    chestsOf: (characterId) => chestsOf(db, characterId),

    async economy(since) {
      // M6.5: money that goes into a chest and out of it is neither earned nor spent.
      const recent = and(
        gte(itemLedger.createdAt, since),
        notInArray(itemLedger.reason, [...CHEST_REASONS]),
      );
      const moneyIn = sql<string>`coalesce(sum(${itemLedger.currencyDelta}) filter (where ${itemLedger.currencyDelta} > 0), 0)`;
      const moneyOut = sql<string>`coalesce(-sum(${itemLedger.currencyDelta}) filter (where ${itemLedger.currencyDelta} < 0), 0)`;
      // M4.19 (ADR 0064): what the server's bots earn and spend says nothing about the players. By the account:
      // the characters they had before they started again are in no slot any more.
      const ofKind = (kind: AccountKind) =>
        inArray(
          itemLedger.characterId,
          db
            .select({ id: character.id })
            .from(character)
            .innerJoin(account, and(eq(account.id, character.accountId), eq(account.kind, kind))),
        );
      // G1 (ADR 0098): the players are those with an account of a player. So a guest is out, also a removed one, whose rows stay, and who
      // registered counts from his beginning.
      const ofPlayer = ofKind('player');
      const [botMoney] = await db
        .select({ in: moneyIn, out: moneyOut })
        .from(itemLedger)
        .where(and(recent, ne(itemLedger.currencyDelta, 0), ofKind('bot')));
      const bots = { in: toNumber(botMoney?.in ?? 0), out: toNumber(botMoney?.out ?? 0) };
      const flowRows = await db
        .select({
          reason: itemLedger.reason,
          in: moneyIn,
          out: moneyOut,
          transactions: sql<string>`count(distinct ${itemLedger.txId})`,
        })
        .from(itemLedger)
        .where(and(recent, ne(itemLedger.currencyDelta, 0), ofPlayer))
        .groupBy(itemLedger.reason)
        .orderBy(asc(itemLedger.reason));
      const itemRows = await db
        .select({
          reason: itemLedger.reason,
          itemId: itemLedger.itemId,
          qty: sql<string>`sum(abs(${itemLedger.qtyDelta}))`,
          transactions: sql<string>`count(distinct ${itemLedger.txId})`,
        })
        .from(itemLedger)
        .where(
          and(
            recent,
            inArray(itemLedger.reason, ['shop_buy', 'shop_sell', 'shop_buyback']),
            ne(itemLedger.qtyDelta, 0),
            ofPlayer,
          ),
        )
        .groupBy(itemLedger.reason, itemLedger.itemId)
        .orderBy(asc(itemLedger.reason), asc(itemLedger.itemId));
      return {
        bots: bots.in + bots.out > 0 ? bots : null,
        flows: flowRows.map((row) => ({
          reason: row.reason,
          in: toNumber(row.in),
          out: toNumber(row.out),
          transactions: toNumber(row.transactions),
        })),
        items: itemRows.flatMap((row) =>
          row.itemId === null
            ? []
            : [
                {
                  // The WHERE clause admits these three only.
                  reason: row.reason as EconomyItem['reason'],
                  itemId: row.itemId,
                  qty: toNumber(row.qty),
                  transactions: toNumber(row.transactions),
                },
              ],
        ),
      };
    },

    verify(characterId) {
      if (characterId !== undefined && !isUuid(characterId)) return Promise.resolve(NOTHING);
      // ONE snapshot for all statements: a move committed between two of them would look like a loss.
      return db.transaction((tx) => verifyIn(tx, characterId), {
        isolationLevel: 'repeatable read',
        accessMode: 'read only',
      });
    },
  };
}
