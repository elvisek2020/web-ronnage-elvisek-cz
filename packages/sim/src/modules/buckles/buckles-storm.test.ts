/**
 * V3 (ADR 0097), the property the owner pays for: in any order of tempering, with errors, lost answers, late answers, leaving in between, other changes of the
 * bag and forged messages, the gold and the grains that are gone are exactly the prices of the steps that are there. Not one step is paid twice, not one is free.
 */
import { BUCKLE_MAX_STEPS, EQUIP_SLOTS, type EquipSlot } from '@ronnage/content-schema';
import {
  buckleStepOf,
  ledgerTotals,
  snapshotTotals,
  totalsEqual,
  type InventorySnapshot,
} from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { createRng } from '../../core';
import { runTicks, TEST_TRADER_ID, WORLD_TEST_CLASS_ID } from '../../testing';
import { eventsOf } from '../../testing/inventory-fixture';
import { placeDrop, tradeWorld } from '../../testing/trade-fixture';
import { INVENTORY_COMMANDS, inventorySnapshotOf } from '../inventory';
import { NPC_COMMANDS } from '../npc';
import { BUCKLES_COMMANDS } from './index';

const AT = { x: 57, z: 50 };
const PELT = 'item.trade_pelt';
/** As many steps as the wire allows, so that the storm does not run out of them. */
const STEPS = Array.from({ length: BUCKLE_MAX_STEPS }, (_, i) => ({
  gold: 10 + 7 * i,
  grains: 1 + (i % 4),
}));
const ALL = STEPS.reduce(
  (sum, { gold, grains }) => ({ gold: sum.gold + gold, grains: sum.grains + grains }),
  { gold: 0, grains: 0 },
);

const added = STEPS.map(() => ({ patk: 1 }));
const places = Object.fromEntries(EQUIP_SLOTS.map((slot) => [slot, added])) as Record<
  EquipSlot,
  typeof added
>;

describe.each([1, 2, 3, 4, 5, 6, 7, 8])('any order of tempering (seed %i)', (seed) => {
  it('gold and grains paid = the steps that are there', () => {
    const rng = createRng(seed);
    const pick = <T>(list: readonly T[]): T => list[rng.int(0, list.length - 1)] as T;
    const maybe = (share: number) => rng.float(0, 1) < share;
    const world = tradeWorld({
      buckles: { min_level: 5, steps: STEPS, bonus: { [WORLD_TEST_CLASS_ID]: places } },
      delayTicks: seed % 4,
      seed,
    });
    const { sim, db } = world;
    const start: InventorySnapshot = {
      revision: 1,
      currency: 7 * ALL.gold + 30,
      items: [
        { slot: 'equip:head', itemId: 'item.trade_cap', qty: 1, instanceId: 'cap' },
        { slot: 'bag:3', itemId: PELT, qty: 90, instanceId: 'a' },
        { slot: 'bag:9', itemId: PELT, qty: 7 * ALL.grains - 80, instanceId: 'b' },
      ],
    };
    let hero = world.spawn('char-a', AT, { inventory: start, level: 5 });
    const talk = () => world.run(NPC_COMMANDS.interact, hero, { npcId: TEST_TRADER_ID });
    talk();
    let picked = 0;

    /** What the database holds, against what it was paid for. */
    const check = (when: string) => {
      const now = db.snapshotOf('char-a') ?? start;
      const steps = EQUIP_SLOTS.map((slot) => buckleStepOf(now.buckles, slot));
      const paid = (what: 'gold' | 'grains') =>
        steps.reduce((sum, n) => sum + STEPS.slice(0, n).reduce((s, p) => s + p[what], 0), 0);
      expect(start.currency - now.currency, when).toBe(paid('gold'));
      const pelts = snapshotTotals(now).items.get(PELT) ?? 0;
      const got = db
        .ledgerOf('char-a')
        .filter(({ reason }) => reason === 'loot')
        .reduce((sum, { qtyDelta }) => sum + qtyDelta, 0);
      expect(7 * ALL.grains + 10 + got - pelts, when).toBe(paid('grains'));
      expect(totalsEqual(ledgerTotals(db.ledgerOf('char-a')), snapshotTotals(now)), when).toBe(
        true,
      );
      return steps;
    };

    for (let round = 0; round < 400; round++) {
      const luck = rng.float(0, 1);
      if (luck < 0.06) db.loseNextAnswer();
      else if (luck < 0.1) db.failNext(pick(['db_error', 'conflict', 'invalid_state'] as const));
      else if (luck < 0.12) {
        // Somebody leaves with a step on its way and is back at once, with what the database has now.
        world.leave('char-a');
        hero = world.spawn('char-a', AT, { inventory: db.snapshotOf('char-a')!, level: 5 });
        talk();
      } else if (luck < 0.14) {
        placeDrop(world, AT);
        picked += 1;
      } else if (luck < 0.2) {
        const payload = { from: `bag:${rng.int(0, 12)}`, to: `bag:${rng.int(0, 12)}` };
        sim.enqueue({ type: INVENTORY_COMMANDS.move, actor: hero, payload });
      } else {
        const slot = pick(EQUIP_SLOTS);
        const has = buckleStepOf(db.snapshotOf('char-a')?.buckles, slot);
        const step = maybe(0.6) ? has + 1 : pick([0, 1, 2, 3, 10, -1, 2.5, NaN]);
        const total = maybe(0.8)
          ? (STEPS[step - 1]?.gold ?? 1)
          : pick([0, 1, 10, 23, 41, -10, Infinity]);
        // Pressed once, twice, and for another place before the answer is here.
        for (let n = pick([1, 1, 2, 3]); n > 0; n--) {
          const at = maybe(0.8) ? slot : pick(EQUIP_SLOTS);
          const payload = { slot: at, step, total };
          sim.enqueue({ type: BUCKLES_COMMANDS.temper, actor: hero, payload });
        }
      }
      sim.step();
      if (round % 50 === 0) check(`round ${round}`);
    }
    // After the storm: whatever fault was left over meets one last step, then the view says what is stored.
    db.setDelayTicks(0);
    for (const slot of [...STEPS, 'once more'].flatMap(() => EQUIP_SLOTS)) {
      runTicks(sim, 8);
      talk();
      const step = buckleStepOf(db.snapshotOf('char-a')?.buckles, slot) + 1;
      const total = STEPS[step - 1]?.gold ?? 1;
      world.run(BUCKLES_COMMANDS.temper, hero, { slot, step, total });
    }
    runTicks(sim, 8);
    expect(check('at the end')).toEqual(EQUIP_SLOTS.map(() => BUCKLE_MAX_STEPS));
    expect(db.snapshotOf('char-a')?.currency).toBe(30);
    // A lost answer about something else (a pelt from the ground) is nothing this module reads again.
    const { currency, buckles } = db.snapshotOf('char-a')!;
    expect(inventorySnapshotOf(sim.world, hero)).toMatchObject({ currency, buckles });
    expect(picked).toBeGreaterThan(0);
    // Every asking that reached the module got one answer at most, and it was a storm.
    const refused = new Set(eventsOf(world.log, 'buckles.rejected').map(({ reason }) => reason));
    for (const reason of ['invalid', 'busy', 'not_next', 'price_changed', 'failed'] as const)
      expect(refused, reason).toContain(reason);
  });
});
