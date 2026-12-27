/**
 * M5 inventory core (docs/milestones/M5.md §4.1): apply semantics, ledger, totals, gear bonuses,
 * starter kit. Writers may add cases; the semantics are frozen.
 */
import type { Item } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { derivePlayerStats } from './formulas';
import {
  applyInventoryOps,
  bagSlotKey,
  equipSlotKey,
  firstFreeBagSlot,
  gearBonusOf,
  ledgerTotals,
  parseSlotKey,
  planStarterKit,
  snapshotTotals,
  totalsEqual,
  ZERO_GEAR,
  type ApplyOptions,
  type InventorySnapshot,
  isLedgerRecorded,
  recordedLedgerEntries,
} from './inventory';

const OPTIONS: ApplyOptions = {
  bagSlots: 4,
  maxStackOf: (itemId) => (itemId === 'item.draught' ? 5 : 1),
  newInstanceId: (opIndex) => `new-${opIndex}`,
};

const EMPTY: InventorySnapshot = { revision: 0, currency: 0, items: [] };

const BASE: InventorySnapshot = {
  revision: 3,
  currency: 10,
  items: [
    { slot: 'bag:0', instanceId: 'a', itemId: 'item.draught', qty: 4 },
    { slot: 'bag:1', instanceId: 'b', itemId: 'item.club', qty: 1 },
    { slot: 'equip:right_hand', instanceId: 'c', itemId: 'item.staff', qty: 1 },
  ],
};

describe('slot keys', () => {
  it('round-trips bag and equip keys and rejects malformed ones', () => {
    expect(parseSlotKey(bagSlotKey(7))).toEqual({ kind: 'bag', index: 7 });
    expect(parseSlotKey(equipSlotKey('head'))).toEqual({ kind: 'equip', slot: 'head' });
    for (const bad of ['bag:01', 'bag:-1', 'equip:ring', 'tmp:x', '']) {
      expect(parseSlotKey(bad)).toBeNull();
    }
    expect(firstFreeBagSlot(BASE.items, 4)).toBe('bag:2');
    expect(firstFreeBagSlot(BASE.items, 2)).toBeNull();
  });
});

describe('applyInventoryOps', () => {
  it('creates, stacks, moves, swaps and spends with one ledger entry per change', () => {
    const result = applyInventoryOps(
      BASE,
      [
        { op: 'add', instanceId: 'a', qty: 1 },
        { op: 'create', itemId: 'item.draught', qty: 2, slot: 'bag:2' },
        {
          op: 'swap',
          a: { instanceId: 'b', slot: 'bag:1' },
          b: { instanceId: 'c', slot: 'equip:right_hand' },
        },
        { op: 'move', instanceId: 'c', from: 'bag:1', to: 'bag:3' },
        { op: 'currency', delta: -10 },
      ],
      OPTIONS,
    );
    if (!result.ok) throw new Error(result.detail);
    expect(result.snapshot).toEqual({
      revision: 4,
      currency: 0,
      items: [
        { slot: 'bag:0', instanceId: 'a', itemId: 'item.draught', qty: 5 },
        { slot: 'bag:2', instanceId: 'new-1', itemId: 'item.draught', qty: 2 },
        { slot: 'bag:3', instanceId: 'c', itemId: 'item.staff', qty: 1 },
        { slot: 'equip:right_hand', instanceId: 'b', itemId: 'item.club', qty: 1 },
      ],
    });
    expect(result.created).toEqual([{ opIndex: 1, instanceId: 'new-1' }]);
    expect(result.ledger.map((e) => e.op)).toEqual([
      'qty',
      'create',
      'move',
      'move',
      'move',
      'currency',
    ]);
    // The ledger explains the difference between both snapshots exactly.
    const before = snapshotTotals(BASE);
    const after = snapshotTotals(result.snapshot);
    const delta = ledgerTotals(result.ledger);
    for (const [itemId, qty] of delta.items) {
      expect((after.items.get(itemId) ?? 0) - (before.items.get(itemId) ?? 0)).toBe(qty);
    }
    expect(after.currency - before.currency).toBe(delta.currency);
  });

  it('deletes an instance whose stack reaches zero', () => {
    const result = applyInventoryOps(BASE, [{ op: 'remove', instanceId: 'a', qty: 4 }], OPTIONS);
    if (!result.ok) throw new Error(result.detail);
    expect(result.snapshot.items.map((i) => i.instanceId)).toEqual(['b', 'c']);
    expect(result.ledger).toEqual([
      {
        op: 'delete',
        instanceId: 'a',
        itemId: 'item.draught',
        qtyDelta: -4,
        currencyDelta: 0,
        fromSlot: 'bag:0',
        toSlot: null,
      },
    ]);
  });

  it.each([
    ['empty mutation', []],
    ['occupied create', [{ op: 'create', itemId: 'item.club', qty: 1, slot: 'bag:0' }]],
    ['bag overflow', [{ op: 'create', itemId: 'item.club', qty: 1, slot: 'bag:4' }]],
    ['stack overflow', [{ op: 'add', instanceId: 'a', qty: 2 }]],
    ['non-stackable stack', [{ op: 'add', instanceId: 'b', qty: 1 }]],
    ['remove too many', [{ op: 'remove', instanceId: 'a', qty: 5 }]],
    ['stale move', [{ op: 'move', instanceId: 'b', from: 'bag:0', to: 'bag:3' }]],
    ['move into occupied', [{ op: 'move', instanceId: 'b', from: 'bag:1', to: 'bag:0' }]],
    ['negative balance', [{ op: 'currency', delta: -11 }]],
    ['unknown instance', [{ op: 'remove', instanceId: 'zz', qty: 1 }]],
  ] as const)('refuses %s and leaves the input untouched', (_name, ops) => {
    const copy = JSON.parse(JSON.stringify(BASE)) as InventorySnapshot;
    const result = applyInventoryOps(BASE, ops, OPTIONS);
    expect(result.ok).toBe(false);
    expect(BASE).toEqual(copy);
  });

  it('refuses a duplicate instance id from newInstanceId', () => {
    const result = applyInventoryOps(
      EMPTY,
      [
        { op: 'create', itemId: 'item.club', qty: 1, slot: 'bag:0' },
        { op: 'create', itemId: 'item.club', qty: 1, slot: 'bag:1' },
      ],
      { ...OPTIONS, newInstanceId: () => 'same' },
    );
    expect(result).toMatchObject({ ok: false, opIndex: 1 });
  });

  it('keeps ledger totals equal to the inventory over a sequence of mutations', () => {
    let snapshot = EMPTY;
    const ledger = [];
    const steps = [
      [{ op: 'create', itemId: 'item.draught', qty: 3, slot: 'bag:0' }],
      [{ op: 'currency', delta: 25 }],
      [{ op: 'create', itemId: 'item.club', qty: 1, slot: 'equip:right_hand' }],
      [{ op: 'remove', instanceId: 'r0-0', qty: 1 }],
      [{ op: 'currency', delta: -5 }],
    ] as const;
    for (const [round, ops] of steps.entries()) {
      const result = applyInventoryOps(snapshot, ops, {
        ...OPTIONS,
        newInstanceId: (i) => `r${round}-${i}`,
      });
      if (!result.ok) throw new Error(result.detail);
      snapshot = result.snapshot;
      ledger.push(...result.ledger);
    }
    expect(snapshot.revision).toBe(steps.length);
    expect(totalsEqual(ledgerTotals(ledger), snapshotTotals(snapshot))).toBe(true);
  });
});

const ITEMS: Record<string, Item> = {
  'item.club': {
    id: 'item.club',
    name_key: 'item.club.name',
    type: 'weapon',
    slot: 'right_hand',
    grade: 'none',
    rarity: 'common',
    icon: 'cudgel',
    classes: ['class.test_fighter'],
    req_level: 1,
    stats: { patk: 4, atk_speed_pct: 10 },
    price: 1,
    stackable: false,
    enchantable: false,
  },
  'item.cap': {
    id: 'item.cap',
    name_key: 'item.cap.name',
    type: 'armor',
    slot: 'head',
    grade: 'none',
    rarity: 'common',
    icon: 'helmet',
    req_level: 1,
    stats: { pdef: 2, max_hp: 10 },
    price: 1,
    stackable: false,
    enchantable: false,
  },
  'item.draught': {
    id: 'item.draught',
    name_key: 'item.draught.name',
    type: 'consumable',
    grade: 'none',
    rarity: 'common',
    icon: 'potion_red',
    req_level: 1,
    use: { kind: 'restore_hp', amount: 10 },
    price: 1,
    stackable: true,
    enchantable: false,
  },
};

describe('gear bonuses', () => {
  it('sums equipped items only', () => {
    const bonus = gearBonusOf(
      [
        { slot: 'equip:right_hand', itemId: 'item.club' },
        { slot: 'equip:head', itemId: 'item.cap' },
        { slot: 'bag:0', itemId: 'item.cap' },
        { slot: 'equip:feet', itemId: 'item.unknown' },
      ],
      ITEMS,
      undefined,
      undefined,
    );
    expect(bonus).toEqual({ ...ZERO_GEAR, patk: 4, pdef: 2, atkSpeedPct: 10, maxHp: 10 });
  });

  it('adds the bonus after the attribute factors in derivePlayerStats', () => {
    const cls = {
      attributes: { str: 10, dex: 10, con: 10, int: 10, wis: 10, will: 10 },
      base_hp: 100,
      base_mp: 50,
      hp_per_level: 0,
      mp_per_level: 0,
      combat: { patk: 15, pdef: 10, matk: 5, mdef: 5, atk_speed: 1, attack_range: 2 },
      growth: { patk: 0, pdef: 0, matk: 0, mdef: 0 },
    };
    const rules = {
      stats: {
        attribute_base: 10,
        hp_per_con: 0,
        mp_per_will: 0,
        patk_per_str: 0,
        pdef_per_con: 0,
        matk_per_int: 0,
        mdef_per_will: 0,
        atk_speed_per_dex: 0,
        min_atk_speed: 0.1,
        crit_per_dex: 0,
        crit_max: 0.35,
      },
      combat: { crit_chance: 0.08 },
    };
    const plain = derivePlayerStats(cls, 1, rules);
    const geared = derivePlayerStats(cls, 1, rules, {
      ...ZERO_GEAR,
      patk: 4,
      maxHp: 10,
      atkSpeedPct: 10,
    });
    expect(geared).toEqual({ ...plain, patk: plain.patk + 4, maxHp: 110, atkSpeed: 1.1 });
  });
});

describe('planStarterKit', () => {
  it('equips wearable pieces, stacks stackables and skips unknown ids', () => {
    const ops = planStarterKit(
      ['item.club', 'item.cap', 'item.draught', 'item.unknown', 'item.draught', 'item.cap'],
      ITEMS,
      'class.test_fighter',
      { bagSlots: 4, maxStack: 5 },
    );
    expect(ops).toEqual([
      { op: 'create', itemId: 'item.club', qty: 1, slot: 'equip:right_hand' },
      { op: 'create', itemId: 'item.cap', qty: 1, slot: 'equip:head' },
      { op: 'create', itemId: 'item.draught', qty: 2, slot: 'bag:0' },
      { op: 'create', itemId: 'item.cap', qty: 1, slot: 'bag:1' },
    ]);
  });

  it('puts class-bound pieces of another class into the bag', () => {
    const ops = planStarterKit(['item.club'], ITEMS, 'class.other', { bagSlots: 4, maxStack: 5 });
    expect(ops).toEqual([{ op: 'create', itemId: 'item.club', qty: 1, slot: 'bag:0' }]);
  });
});

describe('recorded ledger entries (review security-1)', () => {
  const move = (fromSlot: string, toSlot: string) => ({ op: 'move' as const, fromSlot, toSlot });
  it('drops pure in-bag rearrangements, keeps equipment moves and every quantity change', () => {
    expect(isLedgerRecorded(move('bag:0', 'bag:7'))).toBe(false);
    expect(isLedgerRecorded(move('bag:1', 'equip:right_hand'))).toBe(true);
    expect(isLedgerRecorded(move('equip:head', 'bag:3'))).toBe(true);
    for (const op of ['create', 'qty', 'delete', 'currency'] as const) {
      expect(isLedgerRecorded({ op, fromSlot: 'bag:0', toSlot: 'bag:1' })).toBe(true);
    }
    const entry = { instanceId: 'i', itemId: 'x', qtyDelta: 0, currencyDelta: 0 };
    expect(
      recordedLedgerEntries([
        { ...entry, ...move('bag:0', 'bag:1') },
        { ...entry, op: 'qty', qtyDelta: 2, fromSlot: null, toSlot: null },
      ]).map((e) => e.op),
    ).toEqual(['qty']);
  });
});
