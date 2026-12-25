/**
 * M6.5: whoever cheats, whoever clicks without looking and a database that answers badly, all at once (docs/modules/chest.md). Payloads
 * go straight to the commands, past the schemas of the wire. Whatever comes: nothing is made or lost, nothing worn moves, nobody
 * below the level puts into the shared chest, a stranger reaches nothing, and after the storm everybody sees what is stored.
 */
import { snapshotTotals, totalsEqual, ledgerTotals, type InventorySnapshot } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { createRng, type EntityId } from '../../core';
import { runTicks, TEST_KEEPER_ID, TEST_TRADER_ID } from '../../testing';
import { eventsOf } from '../../testing/inventory-fixture';
import { tradeWorld } from '../../testing/trade-fixture';
import { INVENTORY_COMMANDS, inventorySnapshotOf } from '../inventory';
import { NPC_COMMANDS } from '../npc';
import { Position } from '../spatial';
import { CHEST_COMMANDS, chestViewOf } from './index';

const AT = { x: 57, z: 50 };
const npcId = TEST_TRADER_ID;
const WORN = ['equip:head', 'item.trade_cap'] as const;
/** `c` is of another account, `b` is below the level of the shared chest. */
const LEVELS = { 'char-a': 6, 'char-b': 2, 'char-c': 9 } as const;
type Name = keyof typeof LEVELS;
const NAMES = Object.keys(LEVELS) as Name[];

function stuff(name: string): InventorySnapshot {
  const rows: Array<readonly [string, string, number]> = [
    [...WORN, 1],
    ['bag:0', 'item.trade_mace', 1],
    ['bag:1', 'item.trade_pelt', 9],
    ['bag:2', 'item.trade_draught', 4],
    ['bag:3', 'item.trade_mace', 1],
    ['bag:4', 'item.trade_pelt', 30],
    ...[5, 6, 7].map((n) => [`bag:${n}`, 'item.trade_mace', 1] as const),
  ];
  return {
    revision: 1,
    currency: 100,
    items: rows.map(([slot, itemId, qty], n) => ({ slot, itemId, qty, instanceId: name + n })),
  };
}

describe.each([1, 2, 3, 4, 5, 6])('a storm over the chests (seed %i)', (seed) => {
  it('nothing is made, lost, taken off or reached by a stranger', () => {
    const rng = createRng(seed);
    const pick = <T>(list: readonly T[]): T => list[rng.int(0, list.length - 1)] as T;
    const maybe = (share: number) => rng.float(0, 1) < share;
    const world = tradeWorld({
      chests: { own_slots: 5, shared_slots: 5, ledger_burst: 5_000 },
      accountOf: (id) => (id === 'char-c' ? 'other' : 'account'),
      delayTicks: seed % 4,
      bagSlots: 8,
      seed,
    });
    const { sim, db } = world;
    const here = new Map<Name, EntityId>();
    const enter = (name: Name): void => {
      const inventory = db.snapshotOf(name) ?? stuff(name);
      here.set(name, world.spawn(name, AT, { inventory, level: LEVELS[name] }));
    };
    const open = (name: Name) =>
      world.run(NPC_COMMANDS.interact, here.get(name)!, { npcId, open: 'chest' });
    for (const name of NAMES) {
      enter(name);
      open(name);
    }
    /** Every id anybody has, in bags and chests, and one of nobody. */
    const ids = (): string[] => [
      ...NAMES.flatMap((name) => db.snapshotOf(name)!.items.map((item) => item.instanceId)),
      ...db.chests().flatMap(({ chest }) => chest.items.map((item) => item.instanceId)),
      'nobody',
    ];
    const number = () =>
      maybe(0.93)
        ? pick([1, 1, 2, 3, 5, 30])
        : pick([0, -1, -30, 0.5, 1e9, 2 ** 53, NaN, Infinity, '1', null]);
    const place = (side: 'bag' | 'chest') =>
      maybe(0.9)
        ? `${side}:${rng.int(0, 7)}`
        : pick(['equip:head', 'equip:right_hand', 'tmp:1', 'chest:-1', 'chest:01', '__proto__', 7]);
    const keeper = () => (maybe(0.97) ? npcId : pick([TEST_KEEPER_ID, '__proto__', '', 3]));
    const kind = () => (maybe(0.97) ? pick(['own', 'shared']) : pick(['constructor', '', null]));
    const transfer = (name: Name, action: 'put' | 'take') => {
      const chest = kind();
      const from =
        action === 'put'
          ? db.snapshotOf(name)!
          : db.chestOf(name, chest === 'own' ? 'own' : 'shared');
      const things = from.items.filter(({ slot }) => slot !== WORN[0] || maybe(0.1));
      const lines = Array.from(
        { length: maybe(0.97) ? pick([1, 1, 1, 2, 3]) : pick([0, 41]) },
        () => {
          const thing = maybe(0.9) && things.length > 0 ? pick(things) : null;
          return {
            instanceId: thing?.instanceId ?? pick(ids()),
            qty: thing && maybe(0.6) ? thing.qty : number(),
            ...(maybe(0.3) && { to: place(action === 'put' ? 'chest' : 'bag') }),
          };
        },
      );
      const more = { ...(maybe(0.2) && { gold: number() }), ...(maybe(0.02) && { mayPut: true }) };
      return { npcId: keeper(), chest, lines, ...more };
    };
    const ask = (name: Name): [string, unknown] => {
      const luck = rng.float(0, 1);
      if (luck < 0.4) return [CHEST_COMMANDS.put, transfer(name, 'put')];
      if (luck < 0.75) return [CHEST_COMMANDS.take, transfer(name, 'take')];
      if (luck < 0.85) {
        const what = {
          from: place('chest'),
          to: place('chest'),
          ...(maybe(0.5) && { qty: number() }),
        };
        return [CHEST_COMMANDS.move, { npcId: keeper(), chest: kind(), ...what }];
      }
      if (luck < 0.92) return [CHEST_COMMANDS.sort, { npcId: keeper(), chest: kind() }];
      if (luck < 0.98) return [INVENTORY_COMMANDS.move, { from: place('bag'), to: place('bag') }];
      // The answer of the room, forged by a player.
      return [CHEST_COMMANDS.loaded, { entity: 1, npcId, chests: null }];
    };

    const total = () =>
      snapshotTotals({
        items: [
          ...NAMES.flatMap((name) => db.snapshotOf(name)!.items),
          ...db.chests().flatMap(({ chest: { items } }) => items),
        ],
        currency:
          NAMES.reduce((sum, name) => sum + db.snapshotOf(name)!.currency, 0) +
          db.chests().reduce((sum, { chest: { currency } }) => sum + currency, 0),
      });
    const before = total();
    const foreign = new Set(stuff('char-c').items.map(({ instanceId }) => instanceId));

    for (let round = 0; round < 3000; round++) {
      const name = pick(NAMES);
      const luck = rng.float(0, 1);
      if (luck < 0.02) db.loseNextAnswer();
      else if (luck < 0.03) db.failNext(pick(['db_error', 'conflict', 'invalid_state'] as const));
      else if (luck < 0.04) db.failNextRead();
      else if (luck < 0.05) {
        world.leave(name);
        enter(name);
      } else if (luck < 0.06) world.run(NPC_COMMANDS.close, here.get(name)!, {});
      else if (luck < 0.07) sim.world.add(here.get(name)!, Position, { x: 40, z: 50, heading: 0 });
      else if (luck < 0.25) {
        sim.world.add(here.get(name)!, Position, { ...AT, heading: 0 });
        open(name);
      } else {
        // Several at once: both characters, or one that does not wait for its answer.
        for (let n = pick([1, 1, 2, 4]); n > 0; n--) {
          const who = maybe(0.5) ? name : pick(NAMES);
          const [type, payload] = ask(who);
          sim.enqueue({ type, actor: here.get(who)!, payload });
        }
        sim.step();
      }
      if (round % 100 === 0) expect(totalsEqual(total(), before), `round ${round}`).toBe(true);
    }

    // After the storm: one opening, and everybody sees what is stored. The first name may still meet a fault nobody has used up.
    runTicks(sim, 10);
    db.setDelayTicks(0);
    for (const name of [...NAMES, ...NAMES]) {
      sim.world.add(here.get(name)!, Position, { ...AT, heading: 0 });
      open(name);
      runTicks(sim, 8);
    }
    expect(totalsEqual(total(), before)).toBe(true);
    for (const name of NAMES) {
      const stored = db.snapshotOf(name)!;
      expect(totalsEqual(ledgerTotals(db.ledgerOf(name)), snapshotTotals(stored)), name).toBe(true);
      expect(inventorySnapshotOf(sim.world, here.get(name)!)).toEqual(stored);
      expect(stored.items.filter(({ slot }) => slot === WORN[0])).toMatchObject([
        { itemId: WORN[1], instanceId: `${name}0` },
      ]);
      for (const kind of ['own', 'shared'] as const) {
        expect(chestViewOf(sim.world, here.get(name)!)?.[kind]).toEqual(db.chestOf(name, kind));
      }
      const mine = [stored, db.chestOf(name, 'own'), db.chestOf(name, 'shared')];
      const strange = mine
        .flatMap(({ items }) => items)
        .filter(({ instanceId }) => foreign.has(instanceId));
      expect(strange.length > 0, name).toBe(name === 'char-c');
    }
    for (const { chest, ledger } of db.chests()) {
      expect(totalsEqual(ledgerTotals(ledger), snapshotTotals(chest)), chest.chestId).toBe(true);
      expect(chest.kind === 'shared' || chest.currency === 0).toBe(true);
    }
    // Below the level nothing goes into the shared chest, on no way round.
    for (const { mutation } of eventsOf(world.log, 'inventory.mutation_requested')) {
      const { chest, ops, characterId } = mutation;
      if (characterId !== 'char-b' || chest?.before.kind !== 'shared') continue;
      expect(chest.action).not.toBe('put');
      if (chest.action === 'take') expect(ops.map(({ op }) => op)).not.toContain('swap');
    }
    // It was a storm: enough went through, and every way to refuse was met.
    const committed = eventsOf(world.log, 'inventory.committed').filter(({ chest }) => chest);
    expect(committed.length).toBeGreaterThan(200);
    const refused = new Set(eventsOf(world.log, 'chest.rejected').map(({ reason }) => reason));
    for (const reason of [
      ...(['invalid', 'no_session', 'busy', 'level_too_low', 'not_found', 'equipped'] as const),
      ...(['not_enough_gold', 'bag_full', 'chest_full', 'changed', 'failed'] as const),
    ]) {
      expect(refused, reason).toContain(reason);
    }
  });
});
