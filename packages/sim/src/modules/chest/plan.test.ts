/**
 * Plans of `chest` (docs/modules/chest.md), each one run through `applyChestOps`, which is what the database does with it: what lies
 * where afterwards, which things kept their id, what is missing.
 */
import type { Item } from '@ronnage/content-schema';
import {
  applyChestOps,
  compareSlotKeys,
  snapshotTotals,
  type ChestOp,
  type ChestSideState,
} from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { createRng } from '../../core';
import { planMoveInside, planSort, planTransfer, type ChestPlanRules } from './plan';

const RULES: ChestPlanRules = {
  bagSlots: 4,
  chestSlots: 4,
  maxStackOf: (itemId) => (itemId.startsWith('item.s_') ? 10 : 1),
};
const HERB = 'item.s_herb';
const ORE = 'item.s_ore';
const SWORD = 'item.sword';

/** `['bag:0', HERB, 5]`; the instance id is the first word of the id and the place: `herb0`. */
type Row = readonly [slot: string, itemId: string, qty?: number, id?: string];
const side = (rows: readonly Row[], currency = 0): ChestSideState => ({
  revision: 3,
  currency,
  items: rows.map(([slot, itemId, qty = 1, id]) => ({
    slot,
    itemId,
    qty,
    instanceId: id ?? `${itemId.replace(/^item\.(s_)?/, '')}-${slot}`,
  })),
});
const rowsOf = (state: ChestSideState) =>
  [...state.items]
    .sort((a, b) => compareSlotKeys(a.slot, b.slot))
    .map(({ slot, instanceId, qty }) => `${slot} ${instanceId} ${qty}`);

function run(bag: ChestSideState, chest: ChestSideState, ops: readonly ChestOp[]) {
  const result = applyChestOps(bag, chest, ops, {
    ...RULES,
    newInstanceId: (opIndex) => `new${opIndex}`,
  });
  if (!result.ok) throw new Error(`${result.reason} at ${result.opIndex}: ${result.detail}`);
  return result;
}

type Lines = Parameters<typeof planTransfer>[3]['lines'];
function transfer(
  action: 'put' | 'take',
  bag: ChestSideState,
  chest: ChestSideState,
  lines: Lines,
  options: { gold?: number; mayPut?: boolean } = {},
) {
  const { gold, mayPut = true } = options;
  const plan = planTransfer(
    action,
    bag,
    chest,
    { lines, ...(gold !== undefined && { gold }) },
    RULES,
    mayPut,
  );
  if (!plan.ok) return plan.missing === undefined ? plan.reason : `${plan.reason} ${plan.missing}`;
  const after = run(bag, chest, plan.ops);
  return { bag: rowsOf(after.bag), chest: rowsOf(after.chest), steps: plan.ops.length };
}

describe('put and take', () => {
  it('a whole thing that finds no partner moves and keeps its id', () => {
    const bag = side([
      ['bag:0', SWORD],
      ['bag:1', HERB, 7],
    ]);
    const lines = [
      { instanceId: 'sword-bag:0', qty: 1 },
      { instanceId: 'herb-bag:1', qty: 7 },
    ];
    expect(transfer('put', bag, side([['chest:0', ORE, 2]]), lines)).toEqual({
      bag: [],
      chest: ['chest:0 ore-chest:0 2', 'chest:1 sword-bag:0 1', 'chest:2 herb-bag:1 7'],
      steps: 2,
    });
  });

  it('fills stacks by place; what is left of a whole stack moves, a part becomes a new one', () => {
    const chest = side([
      ['chest:1', HERB, 9],
      ['chest:3', HERB, 8],
    ]);
    const bag = side([['bag:2', HERB, 7]]);
    expect(transfer('put', bag, chest, [{ instanceId: 'herb-bag:2', qty: 7 }])).toMatchObject({
      bag: [],
      chest: ['chest:0 herb-bag:2 4', 'chest:1 herb-chest:1 10', 'chest:3 herb-chest:3 10'],
    });
    expect(transfer('put', bag, chest, [{ instanceId: 'herb-bag:2', qty: 5 }])).toMatchObject({
      bag: ['bag:2 herb-bag:2 2'],
      chest: ['chest:0 new2 2', 'chest:1 herb-chest:1 10', 'chest:3 herb-chest:3 10'],
    });
    expect(transfer('put', bag, chest, [{ instanceId: 'herb-bag:2', qty: 3 }])).toMatchObject({
      bag: ['bag:2 herb-bag:2 4'],
      chest: ['chest:1 herb-chest:1 10', 'chest:3 herb-chest:3 10'],
    });
  });

  it('parts of two stacks of one thing end in one new stack, a moved one is a partner, too', () => {
    const chest = side([
      ['chest:0', HERB, 4, 'a'],
      ['chest:1', HERB, 6, 'b'],
    ]);
    const parts = [
      { instanceId: 'a', qty: 3 },
      { instanceId: 'b', qty: 3 },
    ];
    expect(transfer('take', side([]), chest, parts)).toMatchObject({
      bag: ['bag:0 new0 6'],
      chest: ['chest:0 a 1', 'chest:1 b 3'],
    });
    const whole = [
      { instanceId: 'b', qty: 6 },
      { instanceId: 'a', qty: 4 },
    ];
    expect(transfer('take', side([]), chest, whole)).toMatchObject({
      bag: ['bag:0 b 10'],
      chest: [],
    });
  });

  it('fits whole or not at all, and says how many places are missing', () => {
    const chest = side([
      ['chest:0', SWORD],
      ['chest:1', SWORD],
      ['chest:2', HERB, 9],
    ]);
    const bag = side([
      ['bag:0', SWORD],
      ['bag:1', SWORD],
      ['bag:2', HERB, 5],
      ['bag:3', HERB, 5],
    ]);
    const all = bag.items.map(({ instanceId, qty }) => ({ instanceId, qty }));
    // One place is free; the herbs need one (9 + 10 = 19), the swords two.
    expect(transfer('put', bag, chest, all)).toBe('chest_full 2');
    expect(transfer('take', bag, chest, [{ instanceId: 'sword-chest:0', qty: 1 }])).toBe(
      'bag_full 1',
    );
    expect(transfer('take', bag, chest, [{ instanceId: 'herb-chest:2', qty: 9 }])).toMatchObject({
      bag: expect.arrayContaining(['bag:2 herb-bag:2 10', 'bag:3 herb-bag:3 9']) as unknown,
    });
  });

  it('to a place: free, the same thing, another thing, a full stack', () => {
    const bag = side([
      ['bag:0', HERB, 7],
      ['bag:1', SWORD],
    ]);
    const chest = side([
      ['chest:0', HERB, 8],
      ['chest:1', ORE, 10],
      ['chest:2', HERB, 10],
    ]);
    const put = (instanceId: string, qty: number, to: string) =>
      transfer('put', bag, chest, [{ instanceId, qty, to }]);
    expect(put('herb-bag:0', 7, 'chest:3')).toMatchObject({ bag: ['bag:1 sword-bag:1 1'] });
    expect(put('herb-bag:0', 3, 'chest:3')).toMatchObject({
      chest: expect.arrayContaining(['chest:3 new0 3']) as unknown,
    });
    // As much as it has room for, the rest stays.
    expect(put('herb-bag:0', 7, 'chest:0')).toMatchObject({
      bag: ['bag:0 herb-bag:0 5', 'bag:1 sword-bag:1 1'],
    });
    expect(put('herb-bag:0', 7, 'chest:2')).toBe('chest_full 1');
    expect(put('herb-bag:0', 7, 'chest:1')).toMatchObject({
      bag: ['bag:0 ore-chest:1 10', 'bag:1 sword-bag:1 1'],
    });
    expect(put('herb-bag:0', 6, 'chest:1')).toBe('invalid');
    expect(put('herb-bag:0', 7, 'chest:4')).toBe('invalid');
    expect(put('herb-bag:0', 7, 'bag:3')).toBe('invalid');
  });

  it('whoever may not put takes only onto a free place or the same thing', () => {
    const bag = side([
      ['bag:0', SWORD],
      ['bag:1', ORE, 1],
    ]);
    const chest = side([['chest:0', ORE, 3]]);
    const take = (to: string) =>
      transfer('take', bag, chest, [{ instanceId: 'ore-chest:0', qty: 3, to }], { mayPut: false });
    expect(take('bag:0')).toBe('level_too_low');
    expect(take('bag:1')).toMatchObject({ bag: ['bag:0 sword-bag:0 1', 'bag:1 ore-bag:1 4'] });
    expect(take('bag:2')).toMatchObject({ chest: [] });
  });

  it('refuses what is not there, then what is worn, then the money, then the room', () => {
    const bag = side(
      [
        ['equip:right_hand', SWORD],
        ['bag:0', HERB, 2],
      ],
      30,
    );
    const full = side(
      Array.from({ length: 4 }, (_, i): Row => [`chest:${i}`, SWORD]),
      5,
    );
    const put = (lines: Lines, gold?: number) =>
      transfer('put', bag, full, lines, gold === undefined ? {} : { gold });
    const herbs = { instanceId: 'herb-bag:0', qty: 2 };
    expect(put([{ instanceId: 'nothing', qty: 1 }], 31)).toBe('not_found');
    expect(put([{ ...herbs, qty: 3 }], 31)).toBe('not_found');
    expect(put([{ instanceId: 'sword-equip:right_hand', qty: 1 }], 31)).toBe('equipped');
    expect(put([herbs], 31)).toBe('not_enough_gold 1');
    expect(put([herbs], 30)).toBe('chest_full 1');
    expect(transfer('take', bag, full, [], { gold: 6 })).toBe('not_enough_gold 1');
    const plan = planTransfer('take', bag, full, { lines: [], gold: 5 }, RULES, false);
    expect(plan.ok && run(bag, full, plan.ops)).toMatchObject({
      bag: { currency: 35 },
      chest: { currency: 0 },
    });
  });

  it('things above the size only come out', () => {
    const chest = side([
      ['chest:0', SWORD],
      ['chest:9', HERB, 3],
    ]);
    const bag = side([
      ['bag:0', HERB, 2],
      ['bag:1', SWORD],
    ]);
    // No partner for the herbs up there: they get their own place.
    expect(transfer('put', bag, chest, [{ instanceId: 'herb-bag:0', qty: 2 }])).toMatchObject({
      chest: ['chest:0 sword-chest:0 1', 'chest:1 herb-bag:0 2', 'chest:9 herb-chest:9 3'],
    });
    const take = (to?: string) =>
      transfer('take', bag, chest, [{ instanceId: 'herb-chest:9', qty: 3, ...(to && { to }) }]);
    expect(take('bag:1')).toBe('chest_full 1');
    expect(take()).toMatchObject({ bag: ['bag:0 herb-bag:0 5', 'bag:1 sword-bag:1 1'] });
  });
});

describe('inside one chest', () => {
  const chest = side([
    ['chest:0', HERB, 8],
    ['chest:1', HERB, 5],
    ['chest:2', SWORD],
    ['chest:8', ORE, 1],
  ]);
  const move = (from: string, to: string, qty?: number) => {
    const plan = planMoveInside(chest, { from, to, ...(qty !== undefined && { qty }) }, RULES);
    if (!plan.ok) return plan.reason;
    return rowsOf(run(side([]), chest, plan.ops).chest).slice(0, -1);
  };

  it('moves, joins, splits and trades places', () => {
    const [herbs, five, sword] = rowsOf(chest);
    expect(move('chest:2', 'chest:3')).toEqual([herbs, five, 'chest:3 sword-chest:2 1']);
    expect(move('chest:1', 'chest:0')).toEqual([
      'chest:0 herb-chest:0 10',
      'chest:1 herb-chest:1 3',
      sword,
    ]);
    expect(move('chest:1', 'chest:3', 2)).toEqual([
      herbs,
      'chest:1 herb-chest:1 3',
      sword,
      'chest:3 new0 2',
    ]);
    expect(move('chest:2', 'chest:0')).toEqual([
      'chest:0 sword-chest:2 1',
      five,
      'chest:2 herb-chest:0 8',
    ]);
  });

  it('refuses an empty place, too many pieces, a place outside, and half of an exchange', () => {
    expect([
      move('chest:3', 'chest:0'),
      move('chest:1', 'chest:3', 6),
      move('chest:0', 'chest:4'),
      move('chest:0', 'chest:0'),
      move('chest:0', 'chest:2', 1),
      move('chest:8', 'chest:2'),
    ]).toEqual(['not_found', 'not_found', 'invalid', 'invalid', 'invalid', 'chest_full']);
  });
});

describe('sort', () => {
  const item = (id: string, rest: Partial<Item>): Item => ({
    id: id as Item['id'],
    name_key: `${id}.name`,
    type: 'material',
    grade: 'none',
    rarity: 'common',
    icon: 'junk',
    req_level: 1,
    price: 1,
    stackable: false,
    enchantable: false,
    ...rest,
  });
  const ITEMS = Object.fromEntries(
    [
      item('item.axe', { type: 'weapon', slot: 'right_hand', req_level: 8 }),
      item('item.blade', { type: 'weapon', slot: 'right_hand', rarity: 'rare' }),
      item('item.cap', { type: 'armor', slot: 'head', rarity: 'epic' }),
      item('item.round', { type: 'armor', slot: 'left_hand' }),
      item('item.s_draught', { type: 'consumable' }),
      item(HERB, {}),
      item(ORE, { rarity: 'uncommon' }),
    ].map((i) => [i.id, i]),
  );
  const sorted = (chest: ChestSideState, chestSlots = 48) => {
    const rules = { ...RULES, chestSlots };
    const ops = planSort(chest, ITEMS, rules);
    if (ops.length === 0) return chest;
    const options = { ...rules, newInstanceId: () => '' };
    const result = applyChestOps(side([]), chest, ops, options);
    if (!result.ok) throw new Error(result.detail);
    return result.chest;
  };

  it('weapons, armour by place, draughts, materials; the better first; stacks are joined', () => {
    const chest = side([
      ['chest:0', HERB, 4],
      ['chest:3', 'item.unknown'],
      ['chest:5', 'item.cap'],
      ['chest:6', ORE, 9],
      ['chest:7', 'item.s_draught', 3],
      ['chest:11', 'item.round'],
      ['chest:12', 'item.axe'],
      ['chest:20', HERB, 9],
      ['chest:21', 'item.blade'],
      ['chest:47', HERB, 10],
    ]);
    expect(sorted(chest).items.map(({ slot, itemId, qty }) => `${slot} ${itemId} ${qty}`)).toEqual([
      'chest:0 item.blade 1',
      'chest:1 item.axe 1',
      'chest:2 item.round 1',
      'chest:3 item.cap 1',
      'chest:4 item.s_draught 3',
      'chest:5 item.s_ore 9',
      'chest:6 item.s_herb 10',
      'chest:7 item.s_herb 10',
      'chest:8 item.s_herb 3',
      'chest:9 item.unknown 1',
    ]);
  });

  it('brings in what lies above the size while there is room', () => {
    const chest = side([
      ['chest:1', HERB, 8],
      ['chest:2', ORE, 5],
      ['chest:3', 'item.cap'],
      ['chest:9', HERB, 3],
      ['chest:10', 'item.axe'],
    ]);
    expect(rowsOf(sorted(chest, 4))).toEqual([
      'chest:0 axe-chest:10 1',
      'chest:1 cap-chest:3 1',
      'chest:2 ore-chest:2 5',
      'chest:3 herb-chest:1 10',
      'chest:9 herb-chest:9 1',
    ]);
  });

  it('random chests: nothing is lost, and the second time there is nothing to do', () => {
    const rng = createRng(7);
    const ids = [...Object.keys(ITEMS), 'item.unknown'];
    for (let round = 0; round < 300; round++) {
      const size = rng.int(1, 12);
      const rows: Row[] = [];
      for (let place = 0; place < 14; place++) {
        const itemId = ids[rng.int(0, ids.length - 1)] as string;
        if (rng.float(0, 1) < 0.6)
          rows.push([`chest:${place}`, itemId, rng.int(1, RULES.maxStackOf(itemId))]);
      }
      const chest = side(rows);
      const once = sorted(chest, size);
      expect(snapshotTotals(once)).toEqual(snapshotTotals(chest));
      expect(planSort(once, ITEMS, { ...RULES, chestSlots: size })).toEqual([]);
    }
  });
});

it('random moves: every plan is accepted, and a refused one names a reason', () => {
  const rng = createRng(42);
  let bag = side(
    [
      ['bag:0', HERB, 8],
      ['bag:1', ORE, 10],
      ['bag:2', SWORD],
    ],
    50,
  );
  let chest = side([['chest:9', HERB, 6]], 20);
  const totals = snapshotTotals({
    items: [...bag.items, ...chest.items],
    currency: bag.currency + chest.currency,
  });
  const seen = new Map<string, number>();
  for (let round = 0; round < 3000; round++) {
    const kind = rng.int(0, 3);
    const from = kind === 0 ? bag : chest;
    const picked = from.items.filter(() => rng.float(0, 1) < 0.5);
    let plan;
    if (kind < 2) {
      const places = Array.from({ length: 5 }, (_, i) => (kind === 0 ? `chest:${i}` : `bag:${i}`));
      const lines = picked.map(({ instanceId, qty }) => ({ instanceId, qty: rng.int(1, qty) }));
      const to = places[rng.int(0, 4)] as string;
      const one = lines.length === 1 && rng.float(0, 1) < 0.7;
      const gold = rng.float(0, 1) < 0.2 ? { gold: rng.int(1, 40) } : {};
      if (lines.length === 0 && !('gold' in gold)) continue;
      const payload = { lines: one ? lines.map((line) => ({ ...line, to })) : lines, ...gold };
      plan = planTransfer(kind === 0 ? 'put' : 'take', bag, chest, payload, RULES, true);
    } else if (kind === 2) {
      const [item] = picked;
      if (!item) continue;
      const qty = rng.int(1, item.qty);
      plan = planMoveInside(chest, { from: item.slot, to: `chest:${rng.int(0, 5)}`, qty }, RULES);
    } else {
      if (rng.float(0, 1) < 0.9) continue;
      plan = { ok: true, ops: planSort(chest, {}, RULES) } as const;
      if (plan.ops.length === 0) continue;
    }
    const outcome = plan.ok ? `ok ${kind}` : plan.reason;
    seen.set(outcome, (seen.get(outcome) ?? 0) + 1);
    if (!plan.ok) continue;
    const after = applyChestOps(bag, chest, plan.ops, {
      ...RULES,
      newInstanceId: (opIndex) => `r${round}-${opIndex}`,
    });
    if (!after.ok) throw new Error(`round ${round}: ${after.detail} ${JSON.stringify(plan.ops)}`);
    ({ bag, chest } = after);
  }
  expect(
    snapshotTotals({
      items: [...bag.items, ...chest.items],
      currency: bag.currency + chest.currency,
    }),
  ).toEqual(totals);
  expect([...seen.keys()].sort()).toEqual([
    'bag_full',
    'chest_full',
    'invalid',
    'not_enough_gold',
    'ok 0',
    'ok 1',
    'ok 2',
    'ok 3',
  ]);
});
