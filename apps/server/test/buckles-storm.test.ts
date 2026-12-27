/**
 * V3 (ADR 0097) through the real room: any order of tempering, pressing twice, leaving in the middle, a second window, a lost connection, a database that says no
 * and one that did it and whose answer is lost. After every step of the way the gold and the grains that are gone are exactly the prices of the steps
 * that are there, and at rest the room and its owner agree with the database.
 */
import { EQUIP_SLOTS } from '@ronnage/content-schema';
import type { BucklesMessage } from '@ronnage/protocol';
import {
  type BuckleSteps,
  buckleStepOf,
  ledgerTotals,
  snapshotTotals,
  totalsEqual,
} from '@ronnage/shared';
import { createRng, findPlayerEntity, INVENTORY_COMMANDS, inventorySnapshotOf } from '@ronnage/sim';
import { testBuckleRules, withTestBuckles } from '@ronnage/sim/testing';
import { describe, expect, it } from 'vitest';
import { type Link, Trace } from './support-trace';
import { BETWEEN, TRACE_CONTENT, TRADER } from './support-trace-world';

const PELT = 'item.trade_pelt';
const GOLD = 7 * 70 + 5;
const GRAINS = 7 * 7 + 2;
const OPERATIONS = 45;
const { steps: PRICES } = testBuckleRules([]);
const lost = { value: { ok: false, reason: 'db_error' } };

const paidFor = (steps: BuckleSteps | undefined, what: 'gold' | 'grains'): number =>
  EQUIP_SLOTS.reduce(
    (sum, slot) =>
      sum + PRICES.slice(0, buckleStepOf(steps, slot)).reduce((all, price) => all + price[what], 0),
    0,
  );

async function storm(seed: number): Promise<{ steps: number; lostAnswers: number }> {
  const t = new Trace({ deps: { content: withTestBuckles(TRACE_CONTENT, { min_level: 5 }) } });
  const rng = createRng(seed);
  try {
    await t.open();
    const alfa = t.character('Alfa', { ...BETWEEN, level: 6 });
    await t.owns(alfa, [
      { op: 'create', itemId: PELT, qty: 20, slot: 'bag:5' },
      { op: 'create', itemId: PELT, qty: GRAINS - 20, slot: 'bag:7' },
      { op: 'currency', delta: GOLD },
    ]);
    let link: Link = await t.join(alfa);
    await t.step(3);
    let lostAnswers = 0;
    const talk = async () => {
      t.say(link, 'npc_interact', { npcId: TRADER, seq: 1 });
      await t.step(2);
    };
    const check = (after: string) => {
      const where = `seed ${seed} after ${after}`;
      const stored = t.inventory.snapshotOf(alfa.id)!;
      expect(GOLD - stored.currency, where).toBe(paidFor(stored.buckles, 'gold'));
      const pelts = snapshotTotals(stored).items.get(PELT) ?? 0;
      expect(GRAINS - pelts, where).toBe(paidFor(stored.buckles, 'grains'));
      const rows = t.inventory.ledger.filter((row) => row.characterId === alfa.id);
      expect(totalsEqual(ledgerTotals(rows), snapshotTotals(stored)), where).toBe(true);
      const entity = findPlayerEntity(t.sim.world, alfa.id)!;
      expect(inventorySnapshotOf(t.sim.world, entity), where).toEqual(stored);
      const told = link.got.findLast(({ type }) => type === 'buckles')?.message as BucklesMessage;
      expect(told.steps, where).toEqual(stored.buckles ?? {});
    };
    const bagHas = (slot: string) =>
      t.inventory.snapshotOf(alfa.id)!.items.some((item) => item.slot === slot);
    const stepsNow = () => t.inventory.snapshotOf(alfa.id)!.buckles;
    /** The next step of a random place that has one, at its price; with `careless` sometimes nonsense. */
    const press = (careless = false) => {
      const open = EQUIP_SLOTS.filter((slot) => buckleStepOf(stepsNow(), slot) < PRICES.length);
      const slot = open[rng.int(0, open.length - 1)]!;
      const isSane = !careless || rng.next() < 0.8;
      const step = isSane ? buckleStepOf(stepsNow(), slot) + 1 : rng.int(1, 4);
      const total = isSane ? PRICES[step - 1]!.gold : rng.int(1, 50);
      t.say(link, 'buckle_temper', { slot, step, total });
      return `${slot} ${step}`;
    };
    await talk();
    for (let i = 0; i < OPERATIONS; i++) {
      if (EQUIP_SLOTS.every((slot) => buckleStepOf(stepsNow(), slot) === PRICES.length)) break;
      const luck = rng.next();
      let what = '';
      if (luck < 0.35) {
        what = press(true);
      } else if (luck < 0.55) {
        t.spoil('inventory.apply', lost, { done: true });
        what = `${press()}, answer lost`;
        lostAnswers += 1;
        if (rng.next() < 0.5) {
          // The bag changes in the step that learns of it.
          await t.step(1);
          const free = ['bag:9', 'bag:10'].map((slot) => ({ slot, isFree: !bagHas(slot) }));
          const from = free.find(({ isFree }) => !isFree)?.slot ?? 'bag:5';
          const to = free.find(({ isFree }) => isFree)!.slot;
          t.say(link, 'item_move', { from, to });
          what += `, ${from} to ${to}`;
        }
      } else if (luck < 0.7) {
        t.spoil('inventory.apply', lost);
        what = `${press()}, refused`;
      } else if (luck < 0.85) {
        // Gone with a step on its way, back before or after it went through.
        const slow = t.hold('inventory.apply', rng.next() < 0.5 ? 'answer' : 'call', 1);
        what = `${press()} and gone`;
        await t.step(1);
        t.leaveNow(link);
        await t.step(1);
        const joining = t.joining(alfa);
        await t.step(1);
        await slow.release();
        link = (await joining)!;
        await t.step(3);
        await talk();
      } else if (luck < 0.93) {
        const slow = t.hold('inventory.apply', 'answer', 1);
        what = `${press()} and a second window`;
        await t.step(1);
        const joining = t.joining(alfa);
        await t.step(1);
        await slow.release();
        link = (await joining)!;
        await t.step(3);
        await talk();
      } else {
        what = `${press()} and a lost connection`;
        await t.drop(link);
        await t.step(2);
        link = await t.back(link);
        await t.step(3);
        await talk();
      }
      // The message counts in seconds, and whatever was lost has been read again by then.
      await t.step(11);
      check(`${i}: ${what}`);
    }
    const { buckles } = t.inventory.snapshotOf(alfa.id)!;
    return {
      steps: EQUIP_SLOTS.reduce((sum, slot) => sum + buckleStepOf(buckles, slot), 0),
      lostAnswers,
    };
  } finally {
    await t.close();
  }
}

describe('a step whose answer is lost', () => {
  /** Both leave the bag the owner sees behind the database, and nothing else ever asks for it again. */
  const others: [string, (t: Trace, link: Link, entity: number) => void][] = [
    ['the owner', (t, link) => t.say(link, 'item_move', { from: 'bag:5', to: 'bag:9' })],
    [
      'somebody else',
      (t, _link, entity) =>
        t.sim.enqueue({
          type: INVENTORY_COMMANDS.grant,
          actor: null,
          payload: { entity, itemId: PELT, qty: 1 },
        }),
    ],
  ];
  it.each(others)(
    'is seen all the same when %s changes the bag in that very step',
    async (_, change) => {
      const t = new Trace({ deps: { content: withTestBuckles(TRACE_CONTENT, { min_level: 5 }) } });
      try {
        await t.open();
        const alfa = t.character('Alfa', { ...BETWEEN, level: 6 });
        await t.owns(alfa, [
          { op: 'create', itemId: PELT, qty: 5, slot: 'bag:5' },
          { op: 'currency', delta: GOLD },
        ]);
        const link = await t.join(alfa);
        await t.step(3);
        t.say(link, 'npc_interact', { npcId: TRADER, seq: 1 });
        await t.step(2);
        const entity = findPlayerEntity(t.sim.world, alfa.id)!;
        t.spoil('inventory.apply', lost, { done: true });
        t.say(link, 'buckle_temper', { slot: 'head', step: 1, total: PRICES[0]!.gold });
        await t.step(1);
        // The lost answer waits for the next step, and so does this: the reload comes back while it is on its way.
        change(t, link, entity);
        await t.step(6);
        const stored = t.inventory.snapshotOf(alfa.id)!;
        expect(stored.buckles).toEqual({ head: 1 });
        expect(inventorySnapshotOf(t.sim.world, entity)).toEqual(stored);
        const told = link.got.findLast(({ type }) => type === 'buckles')?.message as BucklesMessage;
        expect(told.steps).toEqual({ head: 1 });
        // Once is enough: nobody goes on reading a bag that is right.
        const { length } = link.got;
        await t.step(20);
        expect(link.got.slice(length).filter(({ type }) => type === 'inventory')).toEqual([]);
      } finally {
        await t.close();
      }
    },
  );
});

describe('buckles in a storm', () => {
  it('no coin, no grain and no step is ever lost or found', async () => {
    const all = [];
    for (let seed = 1; seed <= 10; seed++) all.push(await storm(seed));
    expect(Math.min(...all.map(({ steps }) => steps))).toBeGreaterThan(8);
    expect(Math.max(...all.map(({ lostAnswers }) => lostAnswers))).toBeGreaterThan(4);
  });
});
