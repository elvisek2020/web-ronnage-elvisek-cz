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
 *  5. writes: deletions, then changed slots through `tmp:<id>`, then final slots/quantities, then
 *     inserts (`created_reason` = reason), so the unique (character, slot) index never trips,
 *  6. one `item_ledger` row per recorded `LedgerEntry` with one fresh `tx_id` (pure in-bag
 *     rearrangements are not recorded, `recordedLedgerEntries`, ADR 0027),
 *  7. `UPDATE character SET currency, inventory_version = inventory_version + 1` (never `version`:
 *     position/HP saves and inventory changes never conflict).
 *
 * Database errors roll back and answer `db_error` (logged through `loggableError` with the
 * character id, never thrown). `load` errors propagate (the room maps them to 4500).
 */
import { randomUUID } from 'node:crypto';
import {
  applyInventoryOps,
  characterNameKey,
  recordedLedgerEntries,
  compareSlotKeys,
  type InventoryItem,
  type InventorySnapshot,
  type LedgerEntry,
} from '@ronnage/shared';
import { and, asc, desc, eq, gte, inArray, lt, ne, not, sql } from 'drizzle-orm';
import type {
  CommitFailure,
  EconomyItem,
  InventoryAdminRepository,
  InventoryApplyResult,
  InventoryCharacterRef,
  InventoryMutationInput,
  InventoryOp,
  InventoryRepository,
  InventoryRules,
  InventoryVerifyResult,
  LedgerReason,
  LedgerRecord,
} from '../inventory/types';
import { loggableError, type Logger } from '../logger';
import type { Db } from './db';
import { isUuid } from './pg-errors';
import {
  botProfile,
  character,
  characterQuest,
  characterQuestDone,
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
    })
    .from(character)
    .where(eq(character.id, characterId))
    .for('update');
  return row ?? null;
}

async function readItems(tx: Tx | Db, characterId: string): Promise<InventoryItem[]> {
  const rows = await tx
    .select({
      slot: itemInstance.slot,
      instanceId: itemInstance.id,
      itemId: itemInstance.itemId,
      qty: itemInstance.qty,
    })
    .from(itemInstance)
    .where(eq(itemInstance.characterId, characterId));
  return sortItems(rows);
}

/**
 * Writes the difference between two snapshots of one character (inside the locked transaction):
 * deletions, temporary slots for every moved row, final slots and quantities, inserts.
 */
async function writeDifference(
  tx: Tx,
  characterId: string,
  before: readonly InventoryItem[],
  after: readonly InventoryItem[],
  reason: LedgerReason,
): Promise<void> {
  const old = new Map(before.map((item) => [item.instanceId, item]));
  const next = new Map(after.map((item) => [item.instanceId, item]));
  const deleted = before.filter((item) => !next.has(item.instanceId)).map((i) => i.instanceId);
  const changed: InventoryItem[] = [];
  const moved: InventoryItem[] = [];
  const inserted: InventoryItem[] = [];
  for (const item of after) {
    const previous = old.get(item.instanceId);
    if (!previous) inserted.push(item);
    else if (previous.slot !== item.slot) moved.push(item);
    else if (previous.qty !== item.qty) changed.push(item);
  }
  if (deleted.length > 0) {
    await tx
      .delete(itemInstance)
      .where(and(eq(itemInstance.characterId, characterId), inArray(itemInstance.id, deleted)));
  }
  for (const item of moved) {
    await tx
      .update(itemInstance)
      .set({ slot: `tmp:${item.instanceId}` })
      .where(eq(itemInstance.id, item.instanceId));
  }
  for (const item of [...moved, ...changed]) {
    await tx
      .update(itemInstance)
      .set({ slot: item.slot, qty: item.qty, updatedAt: sql`now()` })
      .where(eq(itemInstance.id, item.instanceId));
  }
  if (inserted.length > 0) {
    await tx.insert(itemInstance).values(
      inserted.map((item) => ({
        id: item.instanceId,
        characterId,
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
  meta: { txId: string; characterId: string; reason: LedgerReason; sourceRef: string | null },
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
          await writeDifference(tx, characterId, items, result.snapshot.items, 'starter_kit');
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
          return result.snapshot;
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
          const result = applyInventoryOps(before, input.ops, applyOptions());
          if (!result.ok) {
            throw new Abort({
              ok: false,
              reason: 'invalid_state',
              detail: `op ${result.opIndex}: ${result.detail}`,
            });
          }
          await writeDifference(tx, characterId, items, result.snapshot.items, input.reason);
          await writeLedger(tx, result.ledger, {
            txId,
            characterId,
            reason: input.reason,
            sourceRef: input.sourceRef ?? input.lootKey ?? null,
          });
          await tx
            .update(character)
            .set({
              currency: result.snapshot.currency,
              inventoryVersion: sql`${character.inventoryVersion} + 1`,
            })
            .where(eq(character.id, characterId));
          return {
            ok: true,
            revision: result.snapshot.revision,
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

export function createInventoryAdminRepository(db: Db): InventoryAdminRepository {
  const refColumns = {
    id: character.id,
    name: character.name,
    classId: character.classId,
    level: character.level,
    deletedAt: character.deletedAt,
  };

  async function characterRefs(ids: readonly string[]): Promise<InventoryCharacterRef[]> {
    if (ids.length === 0) return [];
    return db
      .select(refColumns)
      .from(character)
      .where(inArray(character.id, [...ids]))
      .orderBy(asc(character.nameKey));
  }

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
      };
    },

    async ledger(characterId, limit, reason) {
      if (!isUuid(characterId)) return [];
      const rows = await db
        .select()
        .from(itemLedger)
        .where(
          and(
            eq(itemLedger.characterId, characterId),
            reason === undefined ? undefined : eq(itemLedger.reason, reason),
          ),
        )
        .orderBy(desc(itemLedger.id))
        .limit(clampLedgerLimit(limit));
      return rows.map((row): LedgerRecord => ({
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
      }));
    },

    async economy(since) {
      const recent = gte(itemLedger.createdAt, since);
      const moneyIn = sql<string>`coalesce(sum(${itemLedger.currencyDelta}) filter (where ${itemLedger.currencyDelta} > 0), 0)`;
      const moneyOut = sql<string>`coalesce(-sum(${itemLedger.currencyDelta}) filter (where ${itemLedger.currencyDelta} < 0), 0)`;
      // M4.19 (ADR 0064): what the server's bots earn and spend says nothing about the players.
      const ofBot = inArray(
        itemLedger.characterId,
        db.select({ id: botProfile.characterId }).from(botProfile),
      );
      const [botMoney] = await db
        .select({ in: moneyIn, out: moneyOut })
        .from(itemLedger)
        .where(and(recent, ne(itemLedger.currencyDelta, 0), ofBot));
      const bots = { in: toNumber(botMoney?.in ?? 0), out: toNumber(botMoney?.out ?? 0) };
      const flowRows = await db
        .select({
          reason: itemLedger.reason,
          in: moneyIn,
          out: moneyOut,
          transactions: sql<string>`count(distinct ${itemLedger.txId})`,
        })
        .from(itemLedger)
        .where(and(recent, ne(itemLedger.currencyDelta, 0), not(ofBot)))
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
            not(ofBot),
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

    async verify(characterId) {
      let ids: string[];
      if (characterId !== undefined) {
        if (!isUuid(characterId)) return [];
        ids = [characterId];
      } else {
        // Every character with ledger rows, held items or a non-zero balance: an item or balance
        // written outside the InventoryService (no ledger rows at all) is a mismatch too.
        const [ledgerIds, heldIds, balanceIds] = await Promise.all([
          db.selectDistinct({ id: itemLedger.characterId }).from(itemLedger),
          db.selectDistinct({ id: itemInstance.characterId }).from(itemInstance),
          db.select({ id: character.id }).from(character).where(ne(character.currency, 0)),
        ]);
        ids = [...new Set([...ledgerIds, ...heldIds, ...balanceIds].map((row) => row.id))];
      }
      const refs = await characterRefs(ids);
      if (refs.length === 0) return [];
      const existing = refs.map((ref) => ref.id);

      const ledgerRows = await db
        .select({
          characterId: itemLedger.characterId,
          itemId: itemLedger.itemId,
          qty: sql<string>`coalesce(sum(${itemLedger.qtyDelta}), 0)`,
          currency: sql<string>`coalesce(sum(${itemLedger.currencyDelta}), 0)`,
        })
        .from(itemLedger)
        .where(inArray(itemLedger.characterId, existing))
        .groupBy(itemLedger.characterId, itemLedger.itemId);
      const heldRows = await db
        .select({
          characterId: itemInstance.characterId,
          itemId: itemInstance.itemId,
          qty: sql<string>`sum(${itemInstance.qty})`,
        })
        .from(itemInstance)
        .where(inArray(itemInstance.characterId, existing))
        .groupBy(itemInstance.characterId, itemInstance.itemId);
      const balances = await db
        .select({ id: character.id, currency: character.currency })
        .from(character)
        .where(inArray(character.id, existing));

      const results: InventoryVerifyResult[] = [];
      for (const ref of refs) {
        const ledgerItems = new Map<string, number>();
        let ledgerCurrency = 0;
        for (const row of ledgerRows) {
          if (row.characterId !== ref.id) continue;
          ledgerCurrency += toNumber(row.currency);
          if (row.itemId !== null) {
            ledgerItems.set(row.itemId, (ledgerItems.get(row.itemId) ?? 0) + toNumber(row.qty));
          }
        }
        const held = new Map<string, number>();
        for (const row of heldRows) {
          if (row.characterId === ref.id) held.set(row.itemId, toNumber(row.qty));
        }
        const balance = balances.find((row) => row.id === ref.id)?.currency ?? 0;
        const mismatches: InventoryVerifyResult['mismatches'] = [];
        const keys = [...new Set([...ledgerItems.keys(), ...held.keys()])].sort();
        for (const itemId of keys) {
          const fromLedger = ledgerItems.get(itemId) ?? 0;
          const holding = held.get(itemId) ?? 0;
          if (fromLedger !== holding)
            mismatches.push({ itemId, ledger: fromLedger, held: holding });
        }
        if (ledgerCurrency !== balance) {
          mismatches.push({ itemId: CURRENCY_VERIFY_ID, ledger: ledgerCurrency, held: balance });
        }
        results.push({ character: ref, ok: mismatches.length === 0, mismatches });
      }
      return results;
    },
  };
}
