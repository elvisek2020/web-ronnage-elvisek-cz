/**
 * M6.5 (ADR 0083): contract cases of the chests of the InventoryService, shared by the memory repository
 * (chest-repository.test.ts) and the Drizzle one on PostgreSQL (chest.db.test.ts). Not a test file itself.
 */
import { randomUUID } from 'node:crypto';
import {
  bagSlotKey,
  chestSlotKey,
  ledgerTotals,
  snapshotTotals,
  totalsEqual,
  type ChestKind,
  type ChestSnapshot,
  type InventoryItem,
  type InventoryOp,
  type InventoryTotals,
  type LedgerEntry,
} from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import type {
  CharacterChests,
  InventoryApplyResult,
  InventoryMutationInput,
  InventoryRepository,
  InventoryRules,
  LedgerReason,
} from '../src/inventory/types';

const HERB = 'item.test_herb';
const PELT = 'item.test_pelt';
const SWORD = 'item.test_sword';
const KEEPER = 'npc.test_keeper';
const MAX_STACK = 50;

export const CHEST_CASE_RULES: InventoryRules = {
  bagSlots: 40,
  maxStackOf: (itemId) => (itemId === HERB || itemId === PELT ? MAX_STACK : 1),
  chestPlaces: { own: 4, shared: 48 },
};

export interface ChestLedgerRow extends LedgerEntry {
  txId: string;
  characterId: string;
  reason: LedgerReason;
  sourceRef: string | null;
  chestId: string | null;
}

export interface ChestRepoHarness {
  readonly repo: InventoryRepository;
  newAccount(): Promise<string>;
  /** Without a starter kit. */
  newCharacter(accountId: string): Promise<string>;
  missingCharacter(): Promise<string>;
  /** Every row written by one of the characters, oldest first. */
  ledgerOf(characterIds: readonly string[]): Promise<ChestLedgerRow[]>;
}

export async function open(repo: InventoryRepository, characterId: string) {
  const chests = await repo.openChests(characterId);
  if (!chests) throw new Error('character missing');
  return chests;
}

export function committed(
  result: InventoryApplyResult,
): Extract<InventoryApplyResult, { ok: true }> {
  if (!result.ok) throw new Error(`${result.reason}: ${result.detail ?? ''}`);
  return result;
}

/** Things out of nothing, as loot would bring them: bag places from 0, then money. */
export async function give(
  repo: InventoryRepository,
  characterId: string,
  things: ReadonlyArray<[itemId: string, qty: number]>,
  gold = 0,
): Promise<string[]> {
  const { bag } = await open(repo, characterId);
  const ops: InventoryOp[] = things.map(([itemId, qty], i) => ({
    op: 'create',
    itemId,
    qty,
    slot: bagSlotKey(i),
  }));
  if (gold > 0) ops.push({ op: 'currency', delta: gold });
  const result = committed(
    await repo.apply({ characterId, reason: 'gm_grant', expectedRevision: bag.revision, ops }),
  );
  return result.created.map((created) => created.instanceId);
}

/** A mutation planned on `view`. */
export function moveInput(
  characterId: string,
  view: CharacterChests,
  chest: ChestSnapshot,
  reason: LedgerReason,
  ops: readonly InventoryOp[],
): InventoryMutationInput {
  return {
    characterId,
    reason,
    expectedRevision: view.bag.revision,
    ops,
    sourceRef: KEEPER,
    chest: { chestId: chest.chestId, expectedRevision: chest.revision },
  };
}

export const moneyOps = (intoChest: number): InventoryOp[] => [
  { op: 'currency', delta: -intoChest },
  { op: 'currency', delta: intoChest, purse: 'chest' },
];
const moveOp = (item: InventoryItem, to: string): InventoryOp => ({
  op: 'move',
  instanceId: item.instanceId,
  from: item.slot,
  to,
});
const places = (items: readonly InventoryItem[]) =>
  items.map(({ slot, itemId, qty }) => `${slot} ${itemId.slice(10)}×${qty}`);
const itemAt = (items: readonly InventoryItem[], slot: string): InventoryItem => {
  const item = items.find((candidate) => candidate.slot === slot);
  if (!item) throw new Error(`nothing at ${slot}`);
  return item;
};

/** The three sums of ADR 0083 over everything the characters of ONE account ever did. */
export async function expectSums(h: ChestRepoHarness, characterIds: readonly string[]) {
  const rows = await h.ledgerOf(characterIds);
  const views = await Promise.all(characterIds.map((id) => open(h.repo, id)));
  const same = (wanted: ChestLedgerRow[], held: InventoryTotals, what: string) =>
    expect(totalsEqual(ledgerTotals(wanted), held), what).toBe(true);
  characterIds.forEach((id, i) => {
    const { bag, own } = views[i] as CharacterChests;
    same(
      rows.filter((row) => row.characterId === id && row.chestId === null),
      snapshotTotals(bag),
      `bag ${i}`,
    );
    same(
      rows.filter((row) => row.chestId === own.chestId),
      snapshotTotals(own),
      `own chest ${i}`,
    );
  });
  const shared = (views[0] as CharacterChests).shared;
  same(
    rows.filter((row) => row.chestId === shared.chestId),
    snapshotTotals(shared),
    'shared chest',
  );
  const byTx = Map.groupBy(
    rows.filter((row) => row.reason.startsWith('chest_')),
    (row) => row.txId,
  );
  for (const [txId, list] of byTx) {
    const sum = ledgerTotals(list);
    expect([sum.items.size, sum.currency], txId).toEqual([0, 0]);
  }
  return { rows, views, chestTransactions: byTx.size };
}

function rngOf(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  return { int, pick: <T>(list: readonly T[]): T => list[int(0, list.length - 1)] as T };
}
export type CaseRng = ReturnType<typeof rngOf>;
export const caseRng = rngOf;

/** One valid move between the bag and `kind`; null when nothing fits this time. */
export function randomMove(
  view: CharacterChests,
  kind: ChestKind,
  rng: CaseRng,
): { reason: LedgerReason; ops: InventoryOp[] } | null {
  const chest = view[kind];
  const size = CHEST_CASE_RULES.chestPlaces?.[kind] ?? 0;
  const freeOf = (items: readonly InventoryItem[], key: (n: number) => string, count: number) =>
    Array.from({ length: count }, (_, n) => key(n)).filter(
      (slot) => !items.some((item) => item.slot === slot),
    );
  const bagFree = freeOf(view.bag.items, bagSlotKey, CHEST_CASE_RULES.bagSlots);
  const chestFree = freeOf(chest.items, chestSlotKey, size);
  const action = rng.int(0, 5);
  if (action === 0 && kind === 'shared') {
    const into = rng.int(-chest.currency, view.bag.currency);
    if (into === 0) return null;
    return { reason: into > 0 ? 'chest_put' : 'chest_take', ops: moneyOps(into) };
  }
  if (action === 1 && chest.items.length > 0 && chestFree.length > 0) {
    return {
      reason: 'chest_move',
      ops: [moveOp(rng.pick(chest.items), rng.pick(chestFree))],
    };
  }
  const put = rng.int(0, 1) === 0;
  const from = put ? view.bag.items : chest.items;
  const target = put ? chest.items : view.bag.items;
  const free = put ? chestFree : bagFree;
  if (from.length === 0) return null;
  const item = rng.pick(from);
  const reason = put ? 'chest_put' : 'chest_take';
  const room = target.find((other) => other.itemId === item.itemId && other.qty < MAX_STACK);
  if (action === 2 && item.itemId !== SWORD && room) {
    const qty = rng.int(1, Math.min(item.qty, MAX_STACK - room.qty));
    return {
      reason,
      ops: [
        { op: 'remove', instanceId: item.instanceId, qty },
        { op: 'add', instanceId: room.instanceId, qty },
      ],
    };
  }
  if (action === 3 && target.length > 0) {
    const other = rng.pick(target);
    const side = (one: InventoryItem) => ({ instanceId: one.instanceId, slot: one.slot });
    return { reason, ops: [{ op: 'swap', a: side(item), b: side(other) }] };
  }
  if (free.length === 0) return null;
  if (action === 4 && item.qty > 1) {
    const qty = rng.int(1, item.qty - 1);
    return {
      reason,
      ops: [
        { op: 'remove', instanceId: item.instanceId, qty },
        { op: 'create', itemId: item.itemId, qty, slot: rng.pick(free) },
      ],
    };
  }
  return { reason, ops: [moveOp(item, rng.pick(free))] };
}

export function describeChestRepository(
  name: string,
  create: () => Promise<ChestRepoHarness>,
  options: { readonly skip?: boolean } = {},
): void {
  describe.skipIf(options.skip === true)(name, () => {
    /** Two characters of one account; the first has two stacks, a sword and money. */
    async function family() {
      const h = await create();
      const account = await h.newAccount();
      const [a, b] = [await h.newCharacter(account), await h.newCharacter(account)];
      const [herb, pelt, sword] = (await give(
        h.repo,
        a,
        [
          [HERB, 30],
          [PELT, 5],
          [SWORD, 1],
        ],
        100,
      )) as [string, string, string];
      const move = async (
        who: string,
        kind: ChestKind,
        reason: LedgerReason,
        ops: InventoryOp[],
      ) => {
        const view = await open(h.repo, who);
        return h.repo.apply(moveInput(who, view, view[kind], reason, ops));
      };
      return { h, account, a, b, herb, pelt, sword, move };
    }

    it('openChests: one chest per character, one per account, made once', async () => {
      const h = await create();
      const account = await h.newAccount();
      const [a, b] = [await h.newCharacter(account), await h.newCharacter(account)];
      const stranger = await h.newCharacter(await h.newAccount());
      const first = await open(h.repo, a);
      const empty = { revision: 0, currency: 0, items: [] };
      expect(first).toEqual({
        bag: empty,
        own: { ...empty, kind: 'own', chestId: first.own.chestId },
        shared: { ...empty, kind: 'shared', chestId: first.shared.chestId },
      });
      expect(await open(h.repo, a)).toEqual(first);
      const second = await open(h.repo, b);
      expect(second.shared).toEqual(first.shared);
      expect(second.own.chestId).not.toBe(first.own.chestId);
      const other = await open(h.repo, stranger);
      expect(
        new Set([first, second, other].flatMap((v) => [v.own.chestId, v.shared.chestId])).size,
      ).toBe(5);
      expect(await h.repo.openChests(await h.missingCharacter())).toBeNull();
    });

    it('put a whole thing: it keeps its id, two rows of one transaction, both revisions +1', async () => {
      const { h, a, sword, move } = await family();
      const before = await open(h.repo, a);
      const result = committed(
        await move(a, 'own', 'chest_put', [
          moveOp(itemAt(before.bag.items, 'bag:2'), chestSlotKey(3)),
        ]),
      );
      expect(result).toMatchObject({ revision: before.bag.revision + 1, created: [] });
      const after = await open(h.repo, a);
      expect(places(after.bag.items)).toEqual(['bag:0 herb×30', 'bag:1 pelt×5']);
      expect(after.own).toEqual({
        ...before.own,
        revision: 1,
        items: [{ slot: 'chest:3', instanceId: sword, itemId: SWORD, qty: 1 }],
      });
      expect(after.shared).toEqual(before.shared);
      const { rows } = await expectSums(h, [a]);
      expect(
        rows.slice(-2).map((r) => [r.txId, r.reason, r.op, r.qtyDelta, r.chestId, r.sourceRef]),
      ).toEqual([
        [result.txId, 'chest_put', 'move', -1, null, KEEPER],
        [result.txId, 'chest_put', 'move', 1, before.own.chestId, KEEPER],
      ]);
      expect(rows.at(-1)).toMatchObject({
        fromSlot: 'bag:2',
        toSlot: 'chest:3',
        instanceId: sword,
      });
      // The bag is still an ordinary one: `load` and other mutations do not see the chest.
      expect(await h.repo.load(a, [])).toEqual(after.bag);
    });

    it('a part of a stack: split into an empty place, merged back', async () => {
      const { h, a, herb, move } = await family();
      const split = committed(
        await move(a, 'shared', 'chest_put', [
          { op: 'remove', instanceId: herb, qty: 12 },
          { op: 'create', itemId: HERB, qty: 12, slot: chestSlotKey(0) },
        ]),
      );
      const part = split.created[0]?.instanceId ?? '';
      expect(split.created).toEqual([{ opIndex: 1, instanceId: part }]);
      expect((await open(h.repo, a)).shared.items).toEqual([
        { slot: 'chest:0', instanceId: part, itemId: HERB, qty: 12 },
      ]);
      committed(
        await move(a, 'shared', 'chest_take', [
          { op: 'remove', instanceId: part, qty: 12 },
          { op: 'add', instanceId: herb, qty: 12 },
        ]),
      );
      const view = await open(h.repo, a);
      expect(places(view.bag.items)[0]).toBe('bag:0 herb×30');
      expect(view.shared).toMatchObject({ revision: 2, items: [] });
      await expectSums(h, [a]);
    });

    it('swaps across, splits and rearranges inside; order inside a chest is not recorded', async () => {
      const { h, a, herb, pelt, sword, move } = await family();
      committed(
        await move(a, 'own', 'chest_put', [
          { op: 'move', instanceId: sword, from: 'bag:2', to: 'chest:0' },
          { op: 'move', instanceId: pelt, from: 'bag:1', to: 'chest:1' },
        ]),
      );
      committed(
        await move(a, 'own', 'chest_put', [
          {
            op: 'swap',
            a: { instanceId: herb, slot: 'bag:0' },
            b: { instanceId: sword, slot: 'chest:0' },
          },
        ]),
      );
      let view = await open(h.repo, a);
      expect(places(view.bag.items)).toEqual(['bag:0 sword×1']);
      expect(places(view.own.items)).toEqual(['chest:0 herb×30', 'chest:1 pelt×5']);
      const rowsBefore = (await h.ledgerOf([a])).length;
      committed(
        await move(a, 'own', 'chest_move', [
          {
            op: 'swap',
            a: { instanceId: herb, slot: 'chest:0' },
            b: { instanceId: pelt, slot: 'chest:1' },
          },
          { op: 'move', instanceId: herb, from: 'chest:1', to: 'chest:2' },
        ]),
      );
      const bag = view.bag;
      view = await open(h.repo, a);
      expect(places(view.own.items)).toEqual(['chest:0 pelt×5', 'chest:2 herb×30']);
      expect(view.own.revision).toBe(3);
      // The bag did not change, its revision did: one path, revisions without a gap.
      expect(view.bag).toEqual({ ...bag, revision: bag.revision + 1 });
      expect(await h.ledgerOf([a])).toHaveLength(rowsBefore);
      committed(
        await move(a, 'own', 'chest_move', [
          { op: 'remove', instanceId: herb, qty: 10 },
          { op: 'create', itemId: HERB, qty: 10, slot: 'chest:1' },
        ]),
      );
      const { rows } = await expectSums(h, [a]);
      expect(rows.slice(rowsBefore).map((r) => [r.op, r.qtyDelta, r.chestId])).toEqual([
        ['qty', -10, view.own.chestId],
        ['create', 10, view.own.chestId],
      ]);
    });

    it('money lies only in the shared chest', async () => {
      const { h, a, b, move } = await family();
      committed(await move(a, 'shared', 'chest_put', moneyOps(70)));
      committed(await move(b, 'shared', 'chest_take', moneyOps(-30)));
      const refused = await move(a, 'own', 'chest_put', moneyOps(5));
      expect(refused).toMatchObject({ ok: false, reason: 'invalid_state' });
      const { views, rows } = await expectSums(h, [a, b]);
      expect(views.map((view) => view.bag.currency)).toEqual([30, 30]);
      expect(views[0]?.shared.currency).toBe(40);
      expect(rows.slice(-4).map((r) => [r.characterId, r.currencyDelta, r.chestId])).toEqual([
        [a, -70, null],
        [a, 70, views[0]?.shared.chestId],
        [b, 30, null],
        [b, -30, views[0]?.shared.chestId],
      ]);
      expect(await move(b, 'shared', 'chest_take', moneyOps(-41))).toMatchObject({ ok: false });
    });

    it('the second character takes what the first one put; the same id wanders on', async () => {
      const { h, a, b, sword, move } = await family();
      committed(
        await move(a, 'shared', 'chest_put', [
          { op: 'move', instanceId: sword, from: 'bag:2', to: 'chest:9' },
        ]),
      );
      const stale = await open(h.repo, a);
      committed(
        await move(b, 'shared', 'chest_take', [
          { op: 'move', instanceId: sword, from: 'chest:9', to: 'bag:0' },
        ]),
      );
      expect((await open(h.repo, b)).bag.items).toEqual([
        { slot: 'bag:0', instanceId: sword, itemId: SWORD, qty: 1 },
      ]);
      // The first one still sees it lying there: refused, nothing written, and the bag is no reason for it.
      const late = await h.repo.apply(
        moveInput(a, stale, stale.shared, 'chest_take', [
          { op: 'move', instanceId: sword, from: 'chest:9', to: 'bag:5' },
        ]),
      );
      expect(late).toMatchObject({ ok: false, reason: 'chest_conflict' });
      expect((await open(h.repo, a)).bag).toEqual(stale.bag);
      await expectSums(h, [a, b]);
    });

    it('refused moves write nothing', async () => {
      const { h, a, b, herb, sword } = await family();
      const stranger = await h.newCharacter(await h.newAccount());
      const view = await open(h.repo, a);
      const theirs = await open(h.repo, stranger);
      const sister = await open(h.repo, b);
      const put: InventoryOp[] = [{ op: 'move', instanceId: sword, from: 'bag:2', to: 'chest:0' }];
      const input = moveInput(a, view, view.own, 'chest_put', put);
      const attempts: Array<[string, InventoryMutationInput, string]> = [
        ['old bag', { ...input, expectedRevision: 0 }, 'conflict'],
        [
          'old chest',
          { ...input, chest: { chestId: view.own.chestId, expectedRevision: 7 } },
          'chest_conflict',
        ],
        [
          'chest of another account',
          moveInput(a, view, theirs.shared, 'chest_put', put),
          'not_found',
        ],
        ['own chest of a stranger', moveInput(a, view, theirs.own, 'chest_put', put), 'not_found'],
        [
          'own chest of the other character of the account',
          moveInput(a, view, sister.own, 'chest_put', put),
          'not_found',
        ],
        [
          'no such chest',
          { ...input, chest: { chestId: randomUUID(), expectedRevision: 0 } },
          'not_found',
        ],
        [
          'malformed chest id',
          { ...input, chest: { chestId: 'x', expectedRevision: 0 } },
          'not_found',
        ],
        ['another reason', { ...input, reason: 'move' }, 'invalid_state'],
        ['no chest', { ...input, chest: undefined }, 'invalid_state'],
        ['a claim', { ...input, lootKey: `${randomUUID()}:1` }, 'invalid_state'],
        [
          'a place above the size',
          { ...input, ops: [{ op: 'move', instanceId: sword, from: 'bag:2', to: 'chest:4' }] },
          'invalid_state',
        ],
        ['nothing to do', { ...input, ops: [] }, 'invalid_state'],
        [
          'a thing out of nothing',
          { ...input, ops: [...put, { op: 'add', instanceId: herb, qty: 1 }] },
          'invalid_state',
        ],
        [
          'a thing that disappears',
          { ...input, ops: [...put, { op: 'remove', instanceId: herb, qty: 1 }] },
          'invalid_state',
        ],
        [
          'money out of nothing',
          { ...input, ops: [{ op: 'currency', delta: 5 }] },
          'invalid_state',
        ],
      ];
      const rows = await h.ledgerOf([a, b, stranger]);
      for (const [what, attempt, reason] of attempts) {
        expect(await h.repo.apply(attempt), what).toMatchObject({ ok: false, reason });
      }
      // A thing of a chest is out of reach of every ordinary mutation.
      committed(await h.repo.apply(input));
      const revision = (await open(h.repo, a)).bag.revision;
      const steal: InventoryMutationInput = {
        characterId: a,
        reason: 'destroy',
        expectedRevision: revision,
        ops: [{ op: 'remove', instanceId: sword, qty: 1 }],
      };
      expect(await h.repo.apply(steal)).toMatchObject({ ok: false, reason: 'invalid_state' });
      expect(await open(h.repo, stranger)).toEqual(theirs);
      expect(await h.ledgerOf([a, b, stranger])).toHaveLength(rows.length + 2);
      await expectSums(h, [a, b]);
    });

    it('40 things at once, and back in the opposite order', async () => {
      const h = await create();
      const a = await h.newCharacter(await h.newAccount());
      await give(
        h.repo,
        a,
        Array.from({ length: 40 }, (_, i) => [i % 2 === 0 ? SWORD : PELT, 1]),
      );
      const before = await open(h.repo, a);
      const all = before.bag.items;
      committed(
        await h.repo.apply(
          moveInput(
            a,
            before,
            before.shared,
            'chest_put',
            all.map((item, i) => moveOp(item, chestSlotKey(47 - i))),
          ),
        ),
      );
      const there = await open(h.repo, a);
      expect(there.bag.items).toEqual([]);
      expect(there.shared.items.map((item) => item.instanceId)).toEqual(
        all.map((item) => item.instanceId).reverse(),
      );
      // Everything changes its place inside: a circle of 40.
      const lying = there.shared.items;
      const turn = lying.slice(1).map((item, i): InventoryOp => ({
        op: 'swap',
        a: { instanceId: (lying[0] as InventoryItem).instanceId, slot: chestSlotKey(8 + i) },
        b: { instanceId: item.instanceId, slot: item.slot },
      }));
      committed(await h.repo.apply(moveInput(a, there, there.shared, 'chest_move', turn)));
      const turned = await open(h.repo, a);
      expect(turned.shared.items.map((item) => item.instanceId)).toEqual([
        ...lying.slice(1).map((item) => item.instanceId),
        lying[0]?.instanceId,
      ]);
      committed(
        await h.repo.apply(
          moveInput(
            a,
            turned,
            turned.shared,
            'chest_take',
            turned.shared.items.map((item, i) => moveOp(item, bagSlotKey(i))),
          ),
        ),
      );
      const { rows } = await expectSums(h, [a]);
      expect(rows.filter((row) => row.reason === 'chest_put')).toHaveLength(80);
      expect(rows.filter((row) => row.reason === 'chest_move')).toHaveLength(0);
    });

    it('random moves of two characters: the three sums always hold', async () => {
      for (const seed of [3, 11, 29]) {
        const rng = rngOf(seed);
        const { h, a, b, move } = await family();
        await give(h.repo, b, [
          [HERB, 20],
          [SWORD, 1],
        ]);
        let done = 0;
        for (let step = 0; step < 60; step++) {
          const who = rng.pick([a, b]);
          const kind = rng.pick(['own', 'shared', 'shared'] as const);
          const wanted = randomMove(await open(h.repo, who), kind, rng);
          if (!wanted) continue;
          committed(await move(who, kind, wanted.reason, wanted.ops));
          done++;
        }
        expect(done).toBeGreaterThan(30);
        const { views } = await expectSums(h, [a, b]);
        const swords = [
          ...views.flatMap((view) => [...view.bag.items, ...view.own.items]),
          ...(views[0]?.shared.items ?? []),
        ].filter((item) => item.itemId === SWORD);
        expect(new Set(swords.map((item) => item.instanceId)).size).toBe(2);
        expect(swords).toHaveLength(2);
      }
    });
  });
}
