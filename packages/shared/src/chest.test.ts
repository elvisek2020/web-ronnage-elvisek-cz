/** M6.5 (ADR 0083): the core of the chests. One move between a bag and a chest can neither make nor destroy anything. */
import { describe, expect, it } from 'vitest';
import {
  applyChestOps,
  chestSlotKey,
  ledgerOfOwner,
  type ChestApplyOptions,
  type ChestLedgerEntry,
  type ChestOp,
  type ChestSideState,
} from './chest';
import {
  applyInventoryOps,
  bagSlotKey,
  compareSlotKeys,
  equipSlotKey,
  isChestSlotKey,
  isLedgerRecorded,
  ledgerTotals,
  ownerOfSlot,
  parseSlotKey,
  recordedLedgerEntries,
  snapshotTotals,
  totalsEqual,
  type InventoryItem,
  type InventoryOp,
} from './inventory';

const HERB = 'item.herb';
const PELT = 'item.pelt';
const SWORD = 'item.sword';
const MAX_STACK = 10;
const BAG_SLOTS = 6;
const CHEST_SLOTS = 8;

const options = (over: Partial<ChestApplyOptions> = {}): ChestApplyOptions => ({
  bagSlots: BAG_SLOTS,
  chestSlots: CHEST_SLOTS,
  maxStackOf: (itemId) => (itemId === HERB || itemId === PELT ? MAX_STACK : 1),
  newInstanceId: (opIndex) => `new-${opIndex}`,
  ...over,
});

const at = (slot: string, instanceId: string, itemId: string, qty = 1): InventoryItem => ({
  slot,
  instanceId,
  itemId,
  qty,
});
const BAG: ChestSideState = {
  revision: 4,
  currency: 100,
  items: [
    at('bag:0', 'herb-b', HERB, 7),
    at('bag:1', 'sword-b', SWORD),
    at('equip:right_hand', 'sword-w', SWORD),
  ],
};
const CHEST: ChestSideState = {
  revision: 9,
  currency: 50,
  items: [at('chest:0', 'herb-c', HERB, 5), at('chest:3', 'sword-c', SWORD)],
};

function moved(ops: ChestOp[], over?: Partial<ChestApplyOptions>) {
  const result = applyChestOps(BAG, CHEST, ops, options(over));
  if (!result.ok) throw new Error(`${result.reason}: ${result.detail}`);
  return result;
}
const refusal = (ops: ChestOp[], bag = BAG, chest = CHEST) => {
  const result = applyChestOps(bag, chest, ops, options());
  return result.ok ? 'ok' : result.reason;
};
const places = (side: ChestSideState) =>
  side.items.map((item) => `${item.slot} ${item.instanceId}×${item.qty}`);
const rows = (ledger: readonly ChestLedgerEntry[]) =>
  ledger.map((row) => [row.owner, row.op, row.instanceId, row.qtyDelta, row.currencyDelta]);

describe('slot keys of a chest', () => {
  it('parse, size, order behind bag and paper doll', () => {
    expect(parseSlotKey(chestSlotKey(12))).toEqual({ kind: 'chest', index: 12 });
    for (const bad of ['chest:01', 'chest:-1', 'chest:', 'chest:x', 'chests:1']) {
      expect(parseSlotKey(bad), bad).toBeNull();
    }
    expect(isChestSlotKey('chest:7', 8)).toBe(true);
    expect(isChestSlotKey('chest:8', 8)).toBe(false);
    expect(isChestSlotKey('bag:1', 8)).toBe(false);
    expect(ownerOfSlot('chest:1')).toBe('chest');
    // The paper doll has a place called `chest`; it is no chest.
    expect(ownerOfSlot(equipSlotKey('chest'))).toBe('character');
    expect(['chest:10', 'equip:feet', 'chest:2', 'bag:30', 'bag:4'].sort(compareSlotKeys)).toEqual([
      'bag:4',
      'bag:30',
      'equip:feet',
      'chest:2',
      'chest:10',
    ]);
  });

  it('without a chest every chest key and its purse are refused, as before M6.5', () => {
    const { chestSlots: _none, ...plain } = options();
    const bag = { ...BAG };
    const attempts: InventoryOp[] = [
      { op: 'create', itemId: HERB, qty: 1, slot: 'chest:1' },
      { op: 'move', instanceId: 'herb-b', from: 'bag:0', to: 'chest:1' },
      { op: 'currency', delta: 5, purse: 'chest' },
    ];
    for (const op of attempts) {
      expect(applyInventoryOps(bag, [op], plain), op.op).toMatchObject({ ok: false });
    }
    const plainMove = applyInventoryOps(
      bag,
      [{ op: 'move', instanceId: 'herb-b', from: 'bag:0', to: 'bag:5' }],
      plain,
    );
    if (!plainMove.ok) throw new Error(plainMove.detail);
    expect(plainMove.ledger[0]).not.toHaveProperty('owner');
    expect(plainMove).not.toHaveProperty('chestCurrency');
  });
});

describe('applyChestOps', () => {
  it('put of a whole thing: it keeps its id, both sides get one row, both revisions grow', () => {
    const result = moved([{ op: 'move', instanceId: 'sword-b', from: 'bag:1', to: 'chest:1' }]);
    expect(result.bag).toEqual({
      revision: 5,
      currency: 100,
      items: [BAG.items[0], BAG.items[2]],
    });
    expect(result.chest.revision).toBe(10);
    expect(places(result.chest)).toEqual([
      'chest:0 herb-c×5',
      'chest:1 sword-b×1',
      'chest:3 sword-c×1',
    ]);
    expect(result.ledger).toEqual([
      expect.objectContaining({
        owner: 'character',
        qtyDelta: -1,
        fromSlot: 'bag:1',
        toSlot: 'chest:1',
      }),
      expect.objectContaining({
        owner: 'chest',
        qtyDelta: 1,
        fromSlot: 'bag:1',
        toSlot: 'chest:1',
      }),
    ]);
    expect(recordedLedgerEntries(result.ledger)).toHaveLength(2);
  });

  it('take of a part: a split makes a new instance, a merge none', () => {
    const split = moved([
      { op: 'remove', instanceId: 'herb-c', qty: 2 },
      { op: 'create', itemId: HERB, qty: 2, slot: 'bag:4' },
    ]);
    expect(split.created).toEqual([{ opIndex: 1, instanceId: 'new-1' }]);
    expect(rows(split.ledger)).toEqual([
      ['chest', 'qty', 'herb-c', -2, 0],
      ['character', 'create', 'new-1', 2, 0],
    ]);
    const merge = moved([
      { op: 'remove', instanceId: 'herb-c', qty: 3 },
      { op: 'add', instanceId: 'herb-b', qty: 3 },
    ]);
    expect(places(merge.bag)[0]).toBe('bag:0 herb-b×10');
    expect(merge.created).toEqual([]);
  });

  it('a swap across writes four rows, inside the chest none is stored', () => {
    const across = moved([
      {
        op: 'swap',
        a: { instanceId: 'herb-b', slot: 'bag:0' },
        b: { instanceId: 'sword-c', slot: 'chest:3' },
      },
    ]);
    expect(rows(across.ledger)).toEqual([
      ['character', 'move', 'herb-b', -7, 0],
      ['chest', 'move', 'herb-b', 7, 0],
      ['chest', 'move', 'sword-c', -1, 0],
      ['character', 'move', 'sword-c', 1, 0],
    ]);
    const inside = moved([
      {
        op: 'swap',
        a: { instanceId: 'herb-c', slot: 'chest:0' },
        b: { instanceId: 'sword-c', slot: 'chest:3' },
      },
      { op: 'move', instanceId: 'herb-c', from: 'chest:3', to: 'chest:7' },
    ]);
    expect(inside.bag).toEqual({ ...BAG, revision: 5 });
    expect(inside.ledger.every((row) => row.owner === 'chest' && row.qtyDelta === 0)).toBe(true);
    expect(recordedLedgerEntries(inside.ledger)).toEqual([]);
    expect(isLedgerRecorded({ op: 'move', fromSlot: 'chest:1', toSlot: 'bag:1' })).toBe(true);
  });

  it('money goes from one purse to the other', () => {
    const result = moved([
      { op: 'currency', delta: -30 },
      { op: 'currency', delta: 30, purse: 'chest' },
    ]);
    expect([result.bag.currency, result.chest.currency]).toEqual([70, 80]);
    expect(rows(result.ledger)).toEqual([
      ['character', 'currency', null, 0, -30],
      ['chest', 'currency', null, 0, 30],
    ]);
    const more: ChestOp[] = [
      { op: 'currency', delta: 51 },
      { op: 'currency', delta: -51, purse: 'chest' },
    ];
    expect(refusal(more)).toBe('invalid_state');
  });

  it.each<[string, ChestOp[]]>([
    ['a thing out of nothing', [{ op: 'add', instanceId: 'herb-c', qty: 1 }]],
    ['a thing that disappears', [{ op: 'remove', instanceId: 'herb-b', qty: 1 }]],
    [
      'another thing instead',
      [
        { op: 'remove', instanceId: 'herb-b', qty: 2 },
        { op: 'create', itemId: PELT, qty: 2, slot: 'chest:1' },
      ],
    ],
    [
      'one piece more than was taken',
      [
        { op: 'remove', instanceId: 'herb-b', qty: 2 },
        { op: 'create', itemId: HERB, qty: 3, slot: 'chest:1' },
      ],
    ],
    ['money out of nothing', [{ op: 'currency', delta: 1, purse: 'chest' }]],
    [
      'money for a thing',
      [
        { op: 'remove', instanceId: 'herb-b', qty: 1 },
        { op: 'currency', delta: 1 },
      ],
    ],
  ])('not zero-sum is refused: %s', (_name, ops) => {
    expect(refusal(ops)).toBe('not_zero_sum');
  });

  it.each<[string, ChestOp[]]>([
    ['no step', []],
    [
      'a place above the size',
      [{ op: 'move', instanceId: 'herb-b', from: 'bag:0', to: 'chest:8' }],
    ],
    ['an occupied place', [{ op: 'move', instanceId: 'herb-b', from: 'bag:0', to: 'chest:0' }]],
    [
      'the worn weapon into the chest',
      [{ op: 'move', instanceId: 'sword-w', from: 'equip:right_hand', to: 'chest:1' }],
    ],
    [
      'the paper doll swapped with the chest',
      [
        {
          op: 'swap',
          a: { instanceId: 'sword-w', slot: 'equip:right_hand' },
          b: { instanceId: 'sword-c', slot: 'chest:3' },
        },
      ],
    ],
    [
      'the worn weapon by way of the bag',
      [
        { op: 'move', instanceId: 'sword-w', from: 'equip:right_hand', to: 'bag:5' },
        { op: 'move', instanceId: 'sword-w', from: 'bag:5', to: 'chest:1' },
      ],
    ],
    [
      'something from the chest straight onto the body',
      [
        { op: 'remove', instanceId: 'herb-c', qty: 1 },
        { op: 'create', itemId: HERB, qty: 1, slot: 'equip:head' },
      ],
    ],
    [
      'a sword made anew instead of moved',
      [
        { op: 'remove', instanceId: 'sword-b', qty: 1 },
        { op: 'create', itemId: SWORD, qty: 1, slot: 'chest:1' },
      ],
    ],
    [
      'more than a stack holds',
      [
        { op: 'remove', instanceId: 'herb-b', qty: 6 },
        { op: 'add', instanceId: 'herb-c', qty: 6 },
      ],
    ],
  ])('structure is refused: %s', (_name, ops) => {
    expect(refusal(ops)).toBe('invalid_state');
  });

  it('a side with places of the other one is refused', () => {
    expect(refusal([{ op: 'currency', delta: -1 }], CHEST, CHEST)).toBe('invalid_state');
    expect(refusal([{ op: 'currency', delta: -1 }], BAG, BAG)).toBe('invalid_state');
  });

  it('fewer places after an update: what lies higher can be taken, never exchanged', () => {
    const high = { ...CHEST, items: [at('chest:20', 'herb-h', HERB, 3)] };
    const move: ChestOp = { op: 'move', instanceId: 'herb-h', from: 'chest:20', to: 'bag:3' };
    expect(refusal([move], BAG, high)).toBe('ok');
    const swap: ChestOp = {
      op: 'swap',
      a: { instanceId: 'herb-b', slot: 'bag:0' },
      b: { instanceId: 'herb-h', slot: 'chest:20' },
    };
    expect(refusal([swap], BAG, high)).toBe('invalid_state');
    const more: ChestOp[] = [
      { op: 'remove', instanceId: 'herb-b', qty: 1 },
      { op: 'add', instanceId: 'herb-h', qty: 1 },
    ];
    expect(refusal(more, BAG, high)).toBe('invalid_state');
  });
});

// --- random sequences -------------------------------------------------------------------------

function rngOf(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  return { int, pick: <T>(list: readonly T[]): T => list[int(0, list.length - 1)] as T };
}
type Rng = ReturnType<typeof rngOf>;

const ALL_PLACES = [
  ...Array.from({ length: BAG_SLOTS + 1 }, (_, i) => bagSlotKey(i)),
  ...Array.from({ length: CHEST_SLOTS + 1 }, (_, i) => chestSlotKey(i)),
  equipSlotKey('right_hand'),
  equipSlotKey('head'),
  'chest:01',
];

/** One to five steps that often fit and sometimes make no sense at all; no rule of the core is known here. */
function randomOps(items: readonly InventoryItem[], rng: Rng): ChestOp[] {
  const ops: ChestOp[] = [];
  for (let n = rng.int(1, 5); n > 0; n--) {
    const item = rng.pick(items);
    const other = rng.pick(items);
    const qty = rng.int(1, Math.max(1, item.qty));
    const place = rng.pick(ALL_PLACES);
    const gold = rng.int(1, 40);
    const honest = rng.int(0, 9) > 0;
    switch (rng.int(0, 5)) {
      case 0:
        ops.push({ op: 'move', instanceId: item.instanceId, from: item.slot, to: place });
        break;
      case 1:
        ops.push({
          op: 'swap',
          a: { instanceId: item.instanceId, slot: item.slot },
          b: { instanceId: other.instanceId, slot: other.slot },
        });
        break;
      case 2:
        ops.push({ op: 'remove', instanceId: item.instanceId, qty });
        if (honest) ops.push({ op: 'create', itemId: item.itemId, qty, slot: place });
        break;
      case 3:
        ops.push({ op: 'remove', instanceId: item.instanceId, qty });
        if (honest) ops.push({ op: 'add', instanceId: other.instanceId, qty });
        break;
      case 4:
        ops.push({ op: 'currency', delta: -gold });
        if (honest) ops.push({ op: 'currency', delta: gold, purse: 'chest' });
        break;
      default:
        ops.push({ op: 'currency', delta: gold });
        if (honest) ops.push({ op: 'currency', delta: -gold, purse: 'chest' });
    }
  }
  return ops;
}

describe('random sequences', () => {
  it('two characters, three chests: the three sums hold after every move, refused = nothing', () => {
    const seen = { ok: 0, invalid_state: 0, not_zero_sum: 0 };
    for (let seed = 1; seed <= 25; seed++) {
      const rng = rngOf(seed);
      let instance = 0;
      const bags = ['a', 'b'].map((who): ChestSideState => ({
        revision: 0,
        currency: 200,
        items: [
          at('bag:0', `${who}-herb`, HERB, 9),
          at('bag:1', `${who}-pelt`, PELT, 4),
          at('bag:2', `${who}-sword`, SWORD),
          at('equip:head', `${who}-helm`, 'item.helm'),
        ],
      }));
      const empty = (): ChestSideState => ({ revision: 0, currency: 0, items: [] });
      /** Own chest of a, own chest of b, the shared one. */
      const chests = [empty(), empty(), empty()];
      const bagRows: ChestLedgerEntry[][] = [[], []];
      const chestRows: ChestLedgerEntry[][] = [[], [], []];
      const bagStart = bags.map((bag) => snapshotTotals(bag));
      const world = () => {
        const all = [...bags, ...chests];
        return snapshotTotals({
          items: all.flatMap((side) => side.items),
          currency: all.reduce((sum, side) => sum + side.currency, 0),
        });
      };
      const start = world();
      const things = () =>
        [...bags, ...chests]
          .flatMap((side) => side.items)
          .filter((item) => item.itemId === SWORD || item.itemId === 'item.helm')
          .map((item) => item.instanceId)
          .sort();
      const startThings = things();

      for (let step = 0; step < 300; step++) {
        const who = rng.int(0, 1);
        const which = rng.pick([who, 2]);
        const bag = bags[who] as ChestSideState;
        const chest = chests[which] as ChestSideState;
        const ops = randomOps([...bag.items, ...chest.items], rng);
        const copy = JSON.stringify({ bag, chest, ops });
        const result = applyChestOps(
          bag,
          chest,
          ops,
          options({ newInstanceId: () => `n${instance++}` }),
        );
        expect(JSON.stringify({ bag, chest, ops })).toBe(copy); // never changes what it was given
        seen[result.ok ? 'ok' : result.reason]++;
        if (!result.ok) continue;
        bags[who] = result.bag;
        chests[which] = result.chest;
        expect([result.bag.revision, result.chest.revision]).toEqual([
          bag.revision + 1,
          chest.revision + 1,
        ]);
        const zero = ledgerTotals(result.ledger);
        expect([zero.items.size, zero.currency]).toEqual([0, 0]);
        const stored = recordedLedgerEntries(result.ledger) as ChestLedgerEntry[];
        bagRows[who]?.push(...ledgerOfOwner(stored, 'character'));
        chestRows[which]?.push(...ledgerOfOwner(stored, 'chest'));
      }

      expect(totalsEqual(world(), start), `seed ${seed}`).toBe(true);
      // Not a sword or helm got lost, doubled or another id.
      expect(things()).toEqual(startThings);
      chests.forEach((chest, i) => {
        expect(totalsEqual(ledgerTotals(chestRows[i] ?? []), snapshotTotals(chest))).toBe(true);
        expect(chest.items.every((item) => isChestSlotKey(item.slot, CHEST_SLOTS))).toBe(true);
      });
      bags.forEach((bag, i) => {
        const total = ledgerTotals(bagRows[i] ?? []);
        for (const [id, qty] of bagStart[i]?.items ?? []) {
          total.items.set(id, (total.items.get(id) ?? 0) + qty);
        }
        total.currency += bagStart[i]?.currency ?? 0;
        expect(totalsEqual(total, snapshotTotals(bag))).toBe(true);
        expect(bag.items.some((item) => ownerOfSlot(item.slot) === 'chest')).toBe(false);
      });
      const slots = [...bags, ...chests].map((side) => side.items.map((item) => item.slot));
      for (const list of slots) expect(new Set(list).size).toBe(list.length);
    }
    // The generator really reaches all three answers, many times.
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(200);
  });
});
