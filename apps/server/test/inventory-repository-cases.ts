/**
 * M5 (docs/milestones/M5.md §6.1, §12.1, ADR 0027/0028): contract cases of the InventoryService
 * (`InventoryRepository`), shared by the memory repository (inventory-repository.test.ts) and the
 * Drizzle one on PostgreSQL (inventory.db.test.ts). Not a test file itself. When a case and the
 * documentation in src/inventory/types.ts disagree, the documentation wins.
 *
 * Every case creates its own characters and random loot keys, so the cases also run against a
 * persistent database shared with other test files and earlier runs.
 */
import { randomUUID } from 'node:crypto';
import {
  applyInventoryOps,
  bagSlotKey,
  equipSlotKey,
  firstFreeBagSlot,
  ledgerTotals,
  snapshotTotals,
  totalsEqual,
  type InventoryOp,
  type InventorySnapshot,
  type LedgerEntry,
} from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import type { EquipSlot } from '@ronnage/content-schema';
import type {
  InventoryMutationInput,
  InventoryRepository,
  InventoryRules,
  LedgerReason,
} from '../src/inventory/types';

/** Stackable ids of the cases (everything else is equipment: max stack 1). */
const STACKABLE = new Set(['item.test_herb', 'item.test_pelt']);
export const CASE_MAX_STACK = 50;

/** Rules both harnesses build their repository with (small bag: full-bag cases stay cheap). */
export const CASE_RULES: InventoryRules = {
  bagSlots: 6,
  maxStackOf: (itemId) => (STACKABLE.has(itemId) ? CASE_MAX_STACK : 1),
};

export type CreateOp = Extract<InventoryOp, { op: 'create' }>;

/** A starter kit like `planStarterKit` makes: a weapon on the paper doll and two herbs. */
export const CASE_KIT: readonly CreateOp[] = [
  { op: 'create', itemId: 'item.test_sword', qty: 1, slot: equipSlotKey('right_hand') },
  { op: 'create', itemId: 'item.test_herb', qty: 2, slot: bagSlotKey(0) },
];

/** A ledger row as the harness reports it (oldest first). */
export interface CaseLedgerRow extends LedgerEntry {
  txId: string;
  reason: LedgerReason;
  sourceRef: string | null;
}

export interface InventoryRepoHarness {
  readonly repo: InventoryRepository;
  /** A new, existing character (starter kit not granted yet). */
  newCharacter(): Promise<string>;
  /** An id of a character that does not exist. */
  missingCharacter(): Promise<string>;
  /** Every ledger row of the character, oldest first. */
  ledgerOf(characterId: string): Promise<CaseLedgerRow[]>;
  /** True when the loot key is claimed. */
  isClaimed(lootKey: string): Promise<boolean>;
  /** R3: `character.answer` and its buttons; null = this harness has no characters beside the bags. */
  answerOf(characterId: string): Promise<{ answer: string | null; rank: number } | null>;
}

/** A loot key unique across runs (`<room instance>:<entity>`). */
export const caseLootKey = (entity = 7) => `${randomUUID()}:${entity}`;

async function expectLedgerMatches(h: InventoryRepoHarness, id: string) {
  const stored = await h.repo.load(id, []);
  if (!stored) throw new Error('character missing');
  expect(totalsEqual(ledgerTotals(await h.ledgerOf(id)), snapshotTotals(stored))).toBe(true);
  return stored;
}

/** Deterministic PRNG (mulberry32) for the random sequences. */
function rngOf(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T,
  };
}

/** A random but structurally valid mutation for `snapshot` (null when nothing fits). */
function randomOps(
  snapshot: InventorySnapshot,
  rng: ReturnType<typeof rngOf>,
): InventoryOp[] | null {
  const items = snapshot.items;
  const free = firstFreeBagSlot(items, CASE_RULES.bagSlots);
  const kinds: string[] = ['currency'];
  if (free !== null) kinds.push('create', 'create');
  if (items.length > 0) kinds.push('remove', 'remove');
  if (items.some((i) => STACKABLE.has(i.itemId) && i.qty < CASE_MAX_STACK)) kinds.push('add');
  if (items.length > 0 && free !== null) kinds.push('move');
  if (items.length > 1) kinds.push('swap');
  const kind = rng.pick(kinds);
  switch (kind) {
    case 'create': {
      const itemId = rng.pick(['item.test_herb', 'item.test_pelt', 'item.test_sword']);
      const qty = STACKABLE.has(itemId) ? rng.int(1, 10) : 1;
      return [{ op: 'create', itemId, qty, slot: free as string }];
    }
    case 'add': {
      const item = rng.pick(items.filter((i) => STACKABLE.has(i.itemId) && i.qty < CASE_MAX_STACK));
      return [
        { op: 'add', instanceId: item.instanceId, qty: rng.int(1, CASE_MAX_STACK - item.qty) },
      ];
    }
    case 'remove': {
      const item = rng.pick(items);
      return [{ op: 'remove', instanceId: item.instanceId, qty: rng.int(1, item.qty) }];
    }
    case 'move': {
      const item = rng.pick(items);
      return [{ op: 'move', instanceId: item.instanceId, from: item.slot, to: free as string }];
    }
    case 'swap': {
      const a = rng.pick(items);
      const b = rng.pick(items.filter((i) => i !== a));
      return [
        {
          op: 'swap',
          a: { instanceId: a.instanceId, slot: a.slot },
          b: { instanceId: b.instanceId, slot: b.slot },
        },
      ];
    }
    default: {
      const delta = rng.int(-snapshot.currency, 500);
      return delta === 0 ? null : [{ op: 'currency', delta }];
    }
  }
}

const stripIds = (snapshot: InventorySnapshot) => ({
  revision: snapshot.revision,
  currency: snapshot.currency,
  items: snapshot.items.map(({ slot, itemId, qty }) => ({ slot, itemId, qty })),
});

export function describeInventoryRepository(
  name: string,
  create: () => Promise<InventoryRepoHarness>,
  options: { readonly skip?: boolean } = {},
): void {
  describe.skipIf(options.skip === true)(name, () => {
    it('a candle and its answer are one transaction (R3)', async () => {
      const h = await create();
      const id = await h.newCharacter();
      const bag = (await h.repo.load(id, CASE_KIT))!;
      const candle = bag.items.find(({ itemId }) => itemId === 'item.test_herb')!;
      const burn = (expectedRevision: number, answer: 'stay' | 'go') =>
        h.repo.apply({
          ...{ characterId: id, reason: 'use', expectedRevision, answer },
          ops: [{ op: 'remove', instanceId: candle.instanceId, qty: 1 }],
        });
      expect(await burn(bag.revision, 'go')).toMatchObject({ ok: true });
      const first = await h.answerOf(id);
      if (first) expect(first).toEqual({ answer: 'go', rank: 1 });
      // Refused, neither of the two happened.
      expect(await burn(bag.revision, 'stay')).toMatchObject({ ok: false, reason: 'conflict' });
      expect(await h.answerOf(id)).toEqual(first);
      expect((await h.repo.load(id, CASE_KIT))!.items).toContainEqual({ ...candle, qty: 1 });
    });

    describe('load', () => {
      it('unknown character → null', async () => {
        const h = await create();
        expect(await h.repo.load(await h.missingCharacter(), CASE_KIT)).toBeNull();
      });

      it('grants the starter kit once (one transaction, ledger reason starter_kit)', async () => {
        const h = await create();
        const id = await h.newCharacter();
        const first = await h.repo.load(id, CASE_KIT);
        expect(first && stripIds(first)).toEqual({
          revision: 1,
          currency: 0,
          items: [
            { slot: 'bag:0', itemId: 'item.test_herb', qty: 2 },
            { slot: 'equip:right_hand', itemId: 'item.test_sword', qty: 1 },
          ],
        });
        const ledger = await h.ledgerOf(id);
        expect(ledger).toHaveLength(2);
        expect(new Set(ledger.map((row) => row.txId)).size).toBe(1);
        expect(ledger.every((row) => row.reason === 'starter_kit' && row.op === 'create')).toBe(
          true,
        );
        expect(ledger.map((row) => row.instanceId).sort()).toEqual(
          first?.items.map((item) => item.instanceId).sort(),
        );
        // A second load (another kit, e.g. after a content change) grants nothing.
        const second = await h.repo.load(id, [
          { op: 'create', itemId: 'item.test_pelt', qty: 1, slot: bagSlotKey(1) },
        ]);
        expect(second).toEqual(first);
        expect(await h.ledgerOf(id)).toHaveLength(2);
      });

      it('an empty kit only marks the kit granted (no revision bump, no ledger rows)', async () => {
        const h = await create();
        const id = await h.newCharacter();
        expect(await h.repo.load(id, [])).toEqual({ revision: 0, currency: 0, items: [] });
        expect(await h.repo.load(id, CASE_KIT)).toEqual({ revision: 0, currency: 0, items: [] });
        expect(await h.ledgerOf(id)).toEqual([]);
      });

      it('a character that already holds items still gets its kit; a kit that does not fit is skipped', async () => {
        const h = await create();
        const id = await h.newCharacter();
        // Items before the first load (e.g. a mutation applied by another path).
        const pre = await h.repo.apply({
          characterId: id,
          reason: 'gm_grant',
          expectedRevision: 0,
          ops: [{ op: 'create', itemId: 'item.test_pelt', qty: 3, slot: bagSlotKey(1) }],
        });
        expect(pre.ok).toBe(true);
        const loaded = await h.repo.load(id, CASE_KIT);
        expect(loaded && stripIds(loaded)).toEqual({
          revision: 2,
          currency: 0,
          items: [
            { slot: 'bag:0', itemId: 'item.test_herb', qty: 2 },
            { slot: 'bag:1', itemId: 'item.test_pelt', qty: 3 },
            { slot: 'equip:right_hand', itemId: 'item.test_sword', qty: 1 },
          ],
        });

        const other = await h.newCharacter();
        await h.repo.apply({
          characterId: other,
          reason: 'gm_grant',
          expectedRevision: 0,
          ops: [{ op: 'create', itemId: 'item.test_pelt', qty: 1, slot: bagSlotKey(0) }],
        });
        // bag:0 is taken: the kit is refused as a whole, marked granted, nothing else changes.
        const skipped = await h.repo.load(other, CASE_KIT);
        expect(skipped && stripIds(skipped)).toEqual({
          revision: 1,
          currency: 0,
          items: [{ slot: 'bag:0', itemId: 'item.test_pelt', qty: 1 }],
        });
        expect(await h.repo.load(other, [])).toEqual(skipped);
        expect((await h.ledgerOf(other)).map((row) => row.reason)).toEqual(['gm_grant']);
      });

      it('returns items sorted by slot key (bag by index, then the paper doll)', async () => {
        const h = await create();
        const id = await h.newCharacter();
        await h.repo.load(id, []);
        await h.repo.apply({
          characterId: id,
          reason: 'gm_grant',
          expectedRevision: 0,
          ops: [
            { op: 'create', itemId: 'item.test_sword', qty: 1, slot: equipSlotKey('head') },
            { op: 'create', itemId: 'item.test_herb', qty: 1, slot: bagSlotKey(5) },
            { op: 'create', itemId: 'item.test_sword', qty: 1, slot: equipSlotKey('right_hand') },
            { op: 'create', itemId: 'item.test_pelt', qty: 1, slot: bagSlotKey(2) },
          ],
        });
        const loaded = await h.repo.load(id, []);
        expect(loaded?.items.map((item) => item.slot)).toEqual([
          'bag:2',
          'bag:5',
          'equip:right_hand',
          'equip:head',
        ]);
      });
    });

    describe('apply', () => {
      async function fresh(h: InventoryRepoHarness) {
        const id = await h.newCharacter();
        const snapshot = await h.repo.load(id, CASE_KIT);
        if (!snapshot) throw new Error('character missing');
        return { id, snapshot };
      }

      it('every op kind: result, stored snapshot and ledger rows (one tx id, reason, source)', async () => {
        const h = await create();
        const { id, snapshot } = await fresh(h);
        const herb = snapshot.items.find((i) => i.itemId === 'item.test_herb');
        const sword = snapshot.items.find((i) => i.itemId === 'item.test_sword');
        if (!herb || !sword) throw new Error('kit missing');

        const created = await h.repo.apply({
          characterId: id,
          reason: 'loot',
          expectedRevision: 1,
          ops: [
            { op: 'create', itemId: 'item.test_pelt', qty: 4, slot: bagSlotKey(1) },
            { op: 'add', instanceId: herb.instanceId, qty: 3 },
            { op: 'currency', delta: 25 },
          ],
          sourceRef: 'test:create',
        });
        expect(created).toMatchObject({ ok: true, revision: 2 });
        if (!created.ok) throw new Error('unreachable');
        expect(created.created).toHaveLength(1);
        expect(created.created[0]?.opIndex).toBe(0);
        const peltId = created.created[0]?.instanceId ?? '';
        expect(peltId).toMatch(/^[0-9a-f-]{36}$/);

        const moved = await h.repo.apply({
          characterId: id,
          reason: 'unequip',
          expectedRevision: 2,
          ops: [
            { op: 'move', instanceId: sword.instanceId, from: 'equip:right_hand', to: 'bag:2' },
          ],
        });
        expect(moved).toMatchObject({ ok: true, revision: 3 });
        const swapped = await h.repo.apply({
          characterId: id,
          reason: 'move',
          expectedRevision: 3,
          ops: [
            {
              op: 'swap',
              a: { instanceId: herb.instanceId, slot: 'bag:0' },
              b: { instanceId: peltId, slot: 'bag:1' },
            },
          ],
        });
        expect(swapped).toMatchObject({ ok: true, revision: 4 });
        const removed = await h.repo.apply({
          characterId: id,
          reason: 'destroy',
          expectedRevision: 4,
          ops: [
            { op: 'remove', instanceId: herb.instanceId, qty: 2 },
            { op: 'remove', instanceId: peltId, qty: 4 },
            { op: 'currency', delta: -5 },
          ],
        });
        expect(removed).toMatchObject({ ok: true, revision: 5 });

        const loaded = await h.repo.load(id, []);
        expect(loaded).toEqual({
          revision: 5,
          currency: 20,
          items: [
            { slot: 'bag:1', instanceId: herb.instanceId, itemId: 'item.test_herb', qty: 3 },
            { slot: 'bag:2', instanceId: sword.instanceId, itemId: 'item.test_sword', qty: 1 },
          ],
        });

        const ledger = await h.ledgerOf(id);
        const strip = (row: CaseLedgerRow) => ({
          reason: row.reason,
          op: row.op,
          itemId: row.itemId,
          qtyDelta: row.qtyDelta,
          currencyDelta: row.currencyDelta,
          fromSlot: row.fromSlot,
          toSlot: row.toSlot,
          sourceRef: row.sourceRef,
        });
        expect(ledger.slice(2).map(strip)).toEqual([
          {
            reason: 'loot',
            op: 'create',
            itemId: 'item.test_pelt',
            qtyDelta: 4,
            currencyDelta: 0,
            fromSlot: null,
            toSlot: 'bag:1',
            sourceRef: 'test:create',
          },
          {
            reason: 'loot',
            op: 'qty',
            itemId: 'item.test_herb',
            qtyDelta: 3,
            currencyDelta: 0,
            fromSlot: null,
            toSlot: null,
            sourceRef: 'test:create',
          },
          {
            reason: 'loot',
            op: 'currency',
            itemId: null,
            qtyDelta: 0,
            currencyDelta: 25,
            fromSlot: null,
            toSlot: null,
            sourceRef: 'test:create',
          },
          {
            reason: 'unequip',
            op: 'move',
            itemId: 'item.test_sword',
            qtyDelta: 0,
            currencyDelta: 0,
            fromSlot: 'equip:right_hand',
            toSlot: 'bag:2',
            sourceRef: null,
          },
          // The bag swap (reason move) is a pure rearrangement: no ledger rows (security-1).
          {
            reason: 'destroy',
            op: 'qty',
            itemId: 'item.test_herb',
            qtyDelta: -2,
            currencyDelta: 0,
            fromSlot: null,
            toSlot: null,
            sourceRef: null,
          },
          {
            reason: 'destroy',
            op: 'delete',
            itemId: 'item.test_pelt',
            qtyDelta: -4,
            currencyDelta: 0,
            fromSlot: 'bag:0',
            toSlot: null,
            sourceRef: null,
          },
          {
            reason: 'destroy',
            op: 'currency',
            itemId: null,
            qtyDelta: 0,
            currencyDelta: -5,
            fromSlot: null,
            toSlot: null,
            sourceRef: null,
          },
        ]);
        // One tx id per recorded transaction, the returned one (the bag swap recorded none).
        const txIds = ledger.map((row) => row.txId);
        expect(new Set(txIds).size).toBe(4);
        if (swapped.ok) expect(txIds).not.toContain(swapped.txId);
        expect(txIds.slice(2, 5)).toEqual([created.txId, created.txId, created.txId]);
        expect(totalsEqual(ledgerTotals(ledger), snapshotTotals(loaded ?? snapshot))).toBe(true);
      });

      it('equip swap through the paper doll keeps the unique slot index happy (two moves in one tx)', async () => {
        const h = await create();
        const { id, snapshot } = await fresh(h);
        const sword = snapshot.items.find((i) => i.slot === 'equip:right_hand');
        const grant = await h.repo.apply({
          characterId: id,
          reason: 'gm_grant',
          expectedRevision: 1,
          ops: [{ op: 'create', itemId: 'item.test_axe', qty: 1, slot: bagSlotKey(3) }],
        });
        if (!grant.ok || !sword) throw new Error('grant failed');
        const axeId = grant.created[0]?.instanceId ?? '';
        const equip = await h.repo.apply({
          characterId: id,
          reason: 'equip',
          expectedRevision: 2,
          ops: [
            {
              op: 'swap',
              a: { instanceId: axeId, slot: 'bag:3' },
              b: { instanceId: sword.instanceId, slot: 'equip:right_hand' },
            },
          ],
        });
        expect(equip).toMatchObject({ ok: true, revision: 3 });
        const loaded = await h.repo.load(id, []);
        expect(loaded?.items.find((i) => i.slot === 'equip:right_hand')?.instanceId).toBe(axeId);
        expect(loaded?.items.find((i) => i.slot === 'bag:3')?.instanceId).toBe(sword.instanceId);
      });

      it('conflict: another expected revision → nothing written', async () => {
        const h = await create();
        const { id, snapshot } = await fresh(h);
        const result = await h.repo.apply({
          characterId: id,
          reason: 'loot',
          expectedRevision: 0,
          ops: [{ op: 'currency', delta: 10 }],
          lootKey: caseLootKey(),
        });
        expect(result).toMatchObject({ ok: false, reason: 'conflict' });
        expect(await h.repo.load(id, [])).toEqual(snapshot);
        expect(await h.ledgerOf(id)).toHaveLength(2);
      });

      it('not_found: the character does not exist', async () => {
        const h = await create();
        const result = await h.repo.apply({
          characterId: await h.missingCharacter(),
          reason: 'gm_grant',
          expectedRevision: 0,
          ops: [{ op: 'currency', delta: 1 }],
        });
        expect(result).toMatchObject({ ok: false, reason: 'not_found' });
      });

      it('invalid_state: a refused op writes nothing and does not keep the loot claim', async () => {
        const h = await create();
        const { id, snapshot } = await fresh(h);
        const key = caseLootKey();
        const refused = await h.repo.apply({
          characterId: id,
          reason: 'loot',
          expectedRevision: 1,
          ops: [
            { op: 'currency', delta: 5 },
            { op: 'create', itemId: 'item.test_pelt', qty: 1, slot: bagSlotKey(0) },
          ],
          lootKey: key,
        });
        expect(refused).toMatchObject({ ok: false, reason: 'invalid_state' });
        expect(await h.isClaimed(key)).toBe(false);
        expect(await h.repo.load(id, [])).toEqual(snapshot);
        expect(await h.ledgerOf(id)).toHaveLength(2);
        // Stack limit, negative balance and unknown instances are refused the same way.
        for (const ops of [
          [{ op: 'add', instanceId: snapshot.items[0]?.instanceId ?? '', qty: CASE_MAX_STACK }],
          [{ op: 'currency', delta: -1 }],
          [{ op: 'remove', instanceId: randomUUID(), qty: 1 }],
          [{ op: 'create', itemId: 'item.test_pelt', qty: 1, slot: bagSlotKey(6) }],
        ] as InventoryOp[][]) {
          const result = await h.repo.apply({
            characterId: id,
            reason: 'move',
            expectedRevision: 1,
            ops,
          });
          expect(result).toMatchObject({ ok: false, reason: 'invalid_state' });
        }
        // The same key works for a valid transaction afterwards.
        const ok = await h.repo.apply({
          characterId: id,
          reason: 'loot',
          expectedRevision: 1,
          ops: [{ op: 'currency', delta: 5 }],
          lootKey: key,
        });
        expect(ok).toMatchObject({ ok: true, revision: 2 });
        expect(await h.isClaimed(key)).toBe(true);
      });

      it('already_claimed: a loot key wins once; the source ref defaults to the loot key', async () => {
        const h = await create();
        const a = await fresh(h);
        const b = await fresh(h);
        const key = caseLootKey(42);
        const first = await h.repo.apply({
          characterId: a.id,
          reason: 'loot',
          expectedRevision: 1,
          ops: [{ op: 'create', itemId: 'item.test_pelt', qty: 2, slot: bagSlotKey(1) }],
          lootKey: key,
        });
        expect(first).toMatchObject({ ok: true });
        expect((await h.ledgerOf(a.id)).at(-1)?.sourceRef).toBe(key);
        for (const who of [a, b]) {
          const again = await h.repo.apply({
            characterId: who.id,
            reason: 'loot',
            expectedRevision: who === a ? 2 : 1,
            ops: [{ op: 'currency', delta: 3 }],
            lootKey: key,
          });
          expect(again).toMatchObject({ ok: false, reason: 'already_claimed' });
        }
        expect(await h.repo.load(b.id, [])).toEqual(b.snapshot);
        expect(await h.ledgerOf(b.id)).toHaveLength(2);
      });

      it('concurrent pickup of one drop by two characters: exactly one wins, no duplication', async () => {
        const h = await create();
        for (let round = 0; round < 5; round++) {
          const a = await fresh(h);
          const b = await fresh(h);
          const key = caseLootKey(round);
          const pickup = (characterId: string) =>
            h.repo.apply({
              characterId,
              reason: 'loot',
              expectedRevision: 1,
              ops: [{ op: 'create', itemId: 'item.test_pelt', qty: 1, slot: bagSlotKey(1) }],
              lootKey: key,
            });
          const results = await Promise.all([pickup(a.id), pickup(b.id)]);
          expect(results.filter((r) => r.ok)).toHaveLength(1);
          expect(results.filter((r) => !r.ok)).toMatchObject([
            { ok: false, reason: 'already_claimed' },
          ]);
          const pelts = [
            ...((await h.repo.load(a.id, []))?.items ?? []),
            ...((await h.repo.load(b.id, []))?.items ?? []),
          ].filter((item) => item.itemId === 'item.test_pelt');
          expect(pelts).toHaveLength(1);
          const ledgerRows = [...(await h.ledgerOf(a.id)), ...(await h.ledgerOf(b.id))].filter(
            (row) => row.sourceRef === key,
          );
          expect(ledgerRows).toHaveLength(1);
        }
      });

      it('concurrent mutations of one character are serialised: one wins per revision', async () => {
        const h = await create();
        const { id } = await fresh(h);
        const results = await Promise.all(
          Array.from({ length: 6 }, (_, i) =>
            h.repo.apply({
              characterId: id,
              reason: 'gm_grant',
              expectedRevision: 1,
              ops: [{ op: 'currency', delta: 10 + i }],
            }),
          ),
        );
        const winners = results.filter((r) => r.ok);
        expect(winners).toHaveLength(1);
        expect(results.filter((r) => !r.ok && r.reason === 'conflict')).toHaveLength(5);
        const loaded = await h.repo.load(id, []);
        expect(loaded?.revision).toBe(2);
        const ledger = await h.ledgerOf(id);
        expect(ledger.filter((row) => row.op === 'currency')).toHaveLength(1);
        expect(totalsEqual(ledgerTotals(ledger), snapshotTotals(loaded as InventorySnapshot))).toBe(
          true,
        );

        // Mutations chained by revision and fired together still all land, in revision order.
        const chained = await Promise.all(
          [2, 3, 4].map(async (revision, i) => {
            // Each waits until the previous revision committed (like the sim's one-pending rule).
            for (let attempt = 0; attempt < 200; attempt++) {
              const result = await h.repo.apply({
                characterId: id,
                reason: 'gm_grant',
                expectedRevision: revision,
                ops: [{ op: 'currency', delta: 1 + i }],
              });
              if (result.ok || result.reason !== 'conflict') return result;
              await new Promise((resolve) => setTimeout(resolve, 5));
            }
            throw new Error('never committed');
          }),
        );
        expect(chained.map((r) => (r.ok ? r.revision : r.reason))).toEqual([3, 4, 5]);
      });

      it('random sequences: ledger totals == holdings, and the stored state == a local replay', async () => {
        const h = await create();
        for (const seed of [1, 7, 42]) {
          const rng = rngOf(seed);
          const { id, snapshot: start } = await fresh(h);
          let model: InventorySnapshot = start;
          for (let step = 0; step < 40; step++) {
            const ops = randomOps(model, rng);
            if (ops === null) continue;
            const result = await h.repo.apply({
              characterId: id,
              reason: rng.pick(['loot', 'move', 'destroy', 'gm_grant'] as const),
              expectedRevision: model.revision,
              ops,
            });
            expect(result.ok, `seed ${seed} step ${step}`).toBe(true);
            if (!result.ok) break;
            const replay = applyInventoryOps(model, ops, {
              ...CASE_RULES,
              newInstanceId: (opIndex) =>
                result.created.find((c) => c.opIndex === opIndex)?.instanceId ?? '',
            });
            if (!replay.ok) throw new Error(`replay failed: ${replay.detail}`);
            model = replay.snapshot;
          }
          const stored = await h.repo.load(id, []);
          expect(stored).toEqual(model);
          const ledger = await h.ledgerOf(id);
          expect(totalsEqual(ledgerTotals(ledger), snapshotTotals(model))).toBe(true);
        }
      });
    });

    // M6.5: what the list of characters shows.
    describe('equippedOf', () => {
      it('names what each character has on its body, never what lies in the bag', async () => {
        const h = await create();
        const [worn, bare, gone] = [
          await h.newCharacter(),
          await h.newCharacter(),
          await h.newCharacter(),
        ];
        await h.repo.load(worn, [
          ...CASE_KIT,
          { op: 'create', itemId: 'item.test_cap', qty: 1, slot: equipSlotKey('head') },
        ]);
        await h.repo.load(bare, [CASE_KIT[1]!]);
        const ids = [worn, bare, gone, await h.missingCharacter(), 'no uuid'];
        const equipped = await h.repo.equippedOf(ids);
        expect([...equipped]).toEqual([
          [worn, { right_hand: 'item.test_sword', head: 'item.test_cap' }],
        ]);
        // Only asked: a character that never entered the world still gets its starter kit there.
        expect((await h.repo.load(gone, CASE_KIT))?.items).toHaveLength(2);
        expect(await h.repo.equippedOf([])).toEqual(new Map());
      });
    });

    // M6 (ADR 0050, docs/milestones/M6.md §9.3, §15): shop trades happen exactly once.
    describe('buckles (V3)', () => {
      const PELT = 'item.test_pelt';
      const PRICES = [
        { gold: 10, grains: 1 },
        { gold: 20, grains: 3 },
        { gold: 40, grains: 6 },
      ];
      /** 1 000 coins and 40 pelts. */
      async function buyer(h: InventoryRepoHarness) {
        const id = await h.newCharacter();
        await h.repo.load(id, []);
        const given = await h.repo.apply({
          characterId: id,
          reason: 'gm_grant',
          expectedRevision: 0,
          ops: [
            { op: 'create', itemId: PELT, qty: 40, slot: bagSlotKey(2) },
            { op: 'currency', delta: 1000 },
          ],
        });
        if (!given.ok) throw new Error(given.reason);
        return { id, pelts: given.created[0]!.instanceId };
      }
      const step = (
        { id, pelts }: { id: string; pelts: string },
        expectedRevision: number,
        buckle: { slot: EquipSlot; step: number },
      ): InventoryMutationInput => {
        const { gold, grains } = PRICES[buckle.step - 1]!;
        return {
          characterId: id,
          reason: 'temper',
          expectedRevision,
          ops: [
            { op: 'currency', delta: -gold },
            { op: 'remove', instanceId: pelts, qty: grains },
          ],
          sourceRef: `buckle:${buckle.slot}:${buckle.step}`,
          buckle,
        };
      };

      it('gold, grains, the step and the ledger are one transaction; every other change keeps the steps', async () => {
        const h = await create();
        const who = await buyer(h);
        expect(await h.repo.load(who.id, [])).not.toHaveProperty('buckles');
        const first = await h.repo.apply(step(who, 1, { slot: 'chest', step: 1 }));
        expect(first).toMatchObject({ ok: true, revision: 2 });
        expect(await h.repo.apply(step(who, 2, { slot: 'chest', step: 2 }))).toMatchObject({
          ok: true,
          revision: 3,
        });
        expect(await h.repo.apply(step(who, 3, { slot: 'feet', step: 1 }))).toMatchObject({
          ok: true,
        });
        const stored = await h.repo.load(who.id, []);
        expect(stored).toMatchObject({ revision: 4, currency: 960 });
        expect(stored?.buckles).toEqual({ chest: 2, feet: 1 });
        const rows = (await h.ledgerOf(who.id)).filter(({ reason }) => reason === 'temper');
        expect(rows.map((r) => [r.sourceRef, r.op, r.itemId, r.qtyDelta, r.currencyDelta])).toEqual(
          [
            ['buckle:chest:1', 'currency', null, 0, -10],
            ['buckle:chest:1', 'qty', PELT, -1, 0],
            ['buckle:chest:2', 'currency', null, 0, -20],
            ['buckle:chest:2', 'qty', PELT, -3, 0],
            ['buckle:feet:1', 'currency', null, 0, -10],
            ['buckle:feet:1', 'qty', PELT, -1, 0],
          ],
        );
        expect(new Set(rows.map(({ txId }) => txId)).size).toBe(3);

        await h.repo.apply({
          characterId: who.id,
          reason: 'loot',
          expectedRevision: 4,
          ops: [{ op: 'currency', delta: 1 }],
        });
        // The chests read the bag as well.
        expect((await h.repo.openChests(who.id))?.bag).toEqual(await h.repo.load(who.id, []));
        expect((await h.repo.load(who.id, []))?.buckles).toEqual({ chest: 2, feet: 1 });
        await expectLedgerMatches(h, who.id);
      });

      it('only exactly the next step, and only with its reason and its price; a refused one takes nothing', async () => {
        const h = await create();
        const who = await buyer(h);
        await h.repo.apply(step(who, 1, { slot: 'head', step: 1 }));
        const good = step(who, 2, { slot: 'head', step: 2 });
        for (const bad of [
          step(who, 2, { slot: 'head', step: 1 }),
          step(who, 2, { slot: 'head', step: 3 }),
          step(who, 2, { slot: 'legs', step: 2 }),
          { ...good, reason: 'use' as const },
          { ...good, buckle: undefined },
          { ...good, ops: good.ops.slice(1) },
          // More grains than there are: the row of the buckle goes back with everything else.
          {
            ...good,
            ops: [good.ops[0]!, { op: 'remove' as const, instanceId: who.pelts, qty: 45 }],
          },
        ]) {
          expect(await h.repo.apply(bad)).toMatchObject({ ok: false, reason: 'invalid_state' });
        }
        expect(await h.repo.apply(step(who, 1, { slot: 'head', step: 2 }))).toMatchObject({
          ok: false,
          reason: 'conflict',
        });
        const stored = await h.repo.load(who.id, []);
        expect(stored).toMatchObject({ revision: 2, currency: 990, buckles: { head: 1 } });
        await expectLedgerMatches(h, who.id);
      });

      it('20 parallel presses for one step: exactly one pays', async () => {
        const h = await create();
        const who = await buyer(h);
        // Everybody with the revision of now, again and again: only the step itself can refuse.
        const press = async (): Promise<string> => {
          for (let attempt = 0; attempt < 100; attempt++) {
            const revision = (await h.repo.load(who.id, []))?.revision ?? 0;
            const result = await h.repo.apply(step(who, revision, { slot: 'hands', step: 1 }));
            if (result.ok) return 'ok';
            if (result.reason !== 'conflict') return result.reason;
          }
          return 'gave up';
        };
        const results = await Promise.all(Array.from({ length: 20 }, press));
        expect(results.filter((r) => r === 'ok')).toHaveLength(1);
        expect(results.filter((r) => r === 'invalid_state')).toHaveLength(19);
        expect(await h.repo.load(who.id, [])).toMatchObject({
          currency: 990,
          buckles: { hands: 1 },
        });
        await expectLedgerMatches(h, who.id);
      });
    });

    describe('trades', () => {
      const NPC = 'npc.test_trader';
      const BUYBACK_PRICE = 12;

      /** A character with 4 pelts on bag:0 and `gold`. */
      async function trader(h: InventoryRepoHarness, gold: number) {
        const id = await h.newCharacter();
        await h.repo.load(id, []);
        const granted = await h.repo.apply({
          characterId: id,
          reason: 'gm_grant',
          expectedRevision: 0,
          ops: [
            { op: 'create', itemId: 'item.test_pelt', qty: 4, slot: bagSlotKey(0) },
            { op: 'currency', delta: gold },
          ],
        });
        if (!granted.ok) throw new Error('grant failed');
        return { id, peltId: granted.created[0]?.instanceId ?? '' };
      }

      const sale = (id: string, instanceId: string, expectedRevision = 1) => ({
        characterId: id,
        reason: 'shop_sell' as const,
        expectedRevision,
        ops: [
          { op: 'remove' as const, instanceId, qty: 4 },
          { op: 'currency' as const, delta: BUYBACK_PRICE },
        ],
        sourceRef: NPC,
      });

      it('writes one transaction with the reason and the NPC as the source', async () => {
        const h = await create();
        const { id, peltId } = await trader(h, 100);
        const sold = await h.repo.apply(sale(id, peltId));
        expect(sold).toMatchObject({ ok: true, revision: 2 });
        const bought = await h.repo.apply({
          characterId: id,
          reason: 'shop_buy',
          expectedRevision: 2,
          ops: [
            { op: 'create', itemId: 'item.test_sword', qty: 1, slot: bagSlotKey(0) },
            { op: 'currency', delta: -70 },
          ],
          sourceRef: NPC,
        });
        expect(bought).toMatchObject({ ok: true, revision: 3 });
        const key = `buyback:${randomUUID()}:2-0`;
        const back = await h.repo.apply({
          characterId: id,
          reason: 'shop_buyback',
          expectedRevision: 3,
          ops: [
            { op: 'create', itemId: 'item.test_pelt', qty: 4, slot: bagSlotKey(1) },
            { op: 'currency', delta: -BUYBACK_PRICE },
          ],
          lootKey: key,
          sourceRef: NPC,
        });
        expect(back).toMatchObject({ ok: true, revision: 4 });
        expect(await h.isClaimed(key)).toBe(true);
        const rows = (await h.ledgerOf(id)).slice(2);
        expect(rows.map((r) => [r.reason, r.op, r.qtyDelta, r.currencyDelta, r.sourceRef])).toEqual(
          [
            ['shop_sell', 'delete', -4, 0, NPC],
            ['shop_sell', 'currency', 0, 12, NPC],
            ['shop_buy', 'create', 1, 0, NPC],
            ['shop_buy', 'currency', 0, -70, NPC],
            ['shop_buyback', 'create', 4, 0, NPC],
            ['shop_buyback', 'currency', 0, -12, NPC],
          ],
        );
        expect(new Set(rows.map((r) => r.txId)).size).toBe(3);
        expect((await expectLedgerMatches(h, id)).currency).toBe(30);
      });

      it('20 parallel sales of one stack: exactly one succeeds', async () => {
        const h = await create();
        const { id, peltId } = await trader(h, 1);
        const results = await Promise.all(
          Array.from({ length: 20 }, () => h.repo.apply(sale(id, peltId))),
        );
        expect(results.filter((r) => r.ok)).toHaveLength(1);
        // Even a second request that already knows the new revision finds nothing to sell.
        expect(await h.repo.apply(sale(id, peltId, 2))).toMatchObject({
          ok: false,
          reason: 'invalid_state',
        });
        expect(await expectLedgerMatches(h, id)).toEqual({ revision: 2, currency: 13, items: [] });
      });

      it('20 parallel purchases with money for one: exactly one succeeds, never below zero', async () => {
        const h = await create();
        const { id } = await trader(h, 100);
        // Each attempt follows the revision, so only the balance can refuse the losers.
        const buy = async (): Promise<string> => {
          for (let attempt = 0; attempt < 100; attempt++) {
            const revision = (await h.repo.load(id, []))?.revision ?? 0;
            const result = await h.repo.apply({
              characterId: id,
              reason: 'shop_buy',
              expectedRevision: revision,
              ops: [
                { op: 'create', itemId: 'item.test_sword', qty: 1, slot: bagSlotKey(1) },
                { op: 'currency', delta: -70 },
              ],
              sourceRef: NPC,
            });
            if (result.ok) return 'ok';
            if (result.reason !== 'conflict') return result.reason;
          }
          return 'gave up';
        };
        const results = await Promise.all(Array.from({ length: 20 }, buy));
        expect(results.filter((r) => r === 'ok')).toHaveLength(1);
        expect(results.filter((r) => r === 'invalid_state')).toHaveLength(19);
        const stored = await expectLedgerMatches(h, id);
        expect(stored.currency).toBe(30);
        expect(stored.items.filter((i) => i.itemId === 'item.test_sword')).toHaveLength(1);
      });

      it('20 parallel buy-backs of one entry: the claim lets exactly one through', async () => {
        const h = await create();
        const { id } = await trader(h, 1000);
        const lootKey = `buyback:${randomUUID()}:7-0`;
        // Room for every attempt and money for all of them: only the claim key can refuse.
        const back = async (): Promise<string> => {
          for (let attempt = 0; attempt < 100; attempt++) {
            const snapshot = await h.repo.load(id, []);
            const slot = firstFreeBagSlot(snapshot?.items ?? [], CASE_RULES.bagSlots) as string;
            const result = await h.repo.apply({
              characterId: id,
              reason: 'shop_buyback',
              expectedRevision: snapshot?.revision ?? 0,
              ops: [
                { op: 'create', itemId: 'item.test_axe', qty: 1, slot },
                { op: 'currency', delta: -BUYBACK_PRICE },
              ],
              lootKey,
              sourceRef: NPC,
            });
            if (result.ok) return 'ok';
            if (result.reason !== 'conflict') return result.reason;
          }
          return 'gave up';
        };
        const results = await Promise.all(Array.from({ length: 20 }, back));
        expect(results.filter((r) => r === 'ok')).toHaveLength(1);
        expect(results.filter((r) => r === 'already_claimed')).toHaveLength(19);
        const stored = await expectLedgerMatches(h, id);
        expect(stored.currency).toBe(1000 - BUYBACK_PRICE);
        expect(stored.items.filter((i) => i.itemId === 'item.test_axe')).toHaveLength(1);
      });

      it('a refused buy-back (no money) does not burn its claim', async () => {
        const h = await create();
        const { id } = await trader(h, 5);
        const lootKey = `buyback:${randomUUID()}:9-1`;
        const attempt = (expectedRevision: number) =>
          h.repo.apply({
            characterId: id,
            reason: 'shop_buyback',
            expectedRevision,
            ops: [
              { op: 'create', itemId: 'item.test_axe', qty: 1, slot: bagSlotKey(1) },
              { op: 'currency', delta: -BUYBACK_PRICE },
            ],
            lootKey,
            sourceRef: NPC,
          });
        expect(await attempt(1)).toMatchObject({ ok: false, reason: 'invalid_state' });
        expect(await h.isClaimed(lootKey)).toBe(false);
        await h.repo.apply({
          characterId: id,
          reason: 'loot',
          expectedRevision: 1,
          ops: [{ op: 'currency', delta: 50 }],
        });
        expect(await attempt(2)).toMatchObject({ ok: true, revision: 3 });
      });
    });
  });
}
