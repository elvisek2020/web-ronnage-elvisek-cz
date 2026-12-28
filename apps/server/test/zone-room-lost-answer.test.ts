/**
 * A transaction of the bag reached the database, its answer did not (`db_error`): the page and the simulation must
 * learn what is stored, also when the first reading fails too, and the next drop must not pay for it.
 */
import type { InventoryMessage } from '@ronnage/protocol';
import { afterEach, expect, it } from 'vitest';
import { INV_ITEMS } from './support-room';
import { Trace } from './support-trace';
import { AT_PREY, BETWEEN, KEEPER, PREY, TRACE_CONTENT, TRADER } from './support-trace-world';

let trace: Trace | null = null;
afterEach(async () => {
  await trace?.close();
  trace = null;
});

const LOST = [{ value: { ok: false, reason: 'db_error' } }, { done: true }] as const;

it('the automatic pickup takes the next drop once the bag was read again', async () => {
  const table = TRACE_CONTENT.drop_tables['drop.trace_prey']!;
  const currency = { chance: 1, min: 7, max: 7 };
  const content = {
    ...TRACE_CONTENT,
    drop_tables: { [table.id]: { ...table, currency } },
  };
  const t = (trace = new Trace({ deps: { content } }));
  await t.open();
  const alfa = t.character('Alfa', { ...AT_PREY, level: 5 });
  const link = await t.join(alfa);
  await t.step(3);
  t.spoil('inventory.apply', ...LOST);
  t.say(link, 'attack', { entityId: t.mob(PREY.id), seq: 1 });
  await t.until(link, 'xp_gain');
  await t.step(250);
  const bag = t.inventory.snapshotOf(alfa.id)!;
  expect(bag.currency).toBe(7);
  const hides = bag.items.filter(({ itemId }) => itemId === INV_ITEMS.hide);
  expect(hides.reduce((sum, { qty }) => sum + qty, 0)).toBe(2);
  // One lost answer, one claim against the old revision, no storm.
  expect(t.lines.filter((line) => line.startsWith('db inventory.apply ->')).length).toBeLessThan(6);
});

it('a sale: the page gets the bag as it is stored', async () => {
  const t = (trace = new Trace({}));
  await t.open();
  const alfa = t.character('Alfa', BETWEEN);
  await t.owns(alfa, [{ op: 'create', itemId: 'item.trade_pelt', qty: 5, slot: 'bag:7' }]);
  const link = await t.join(alfa);
  await t.step(3);
  t.say(link, 'npc_interact', { npcId: TRADER });
  await t.step(4);
  t.say(link, 'npc_choose', { npcId: TRADER, node: 'first', option: 'news' });
  await t.step(3);
  t.say(link, 'npc_choose', { npcId: TRADER, node: 'news', option: 'shop' });
  await t.step(3);
  t.spoil('inventory.apply', ...LOST);
  const lines = [{ instanceId: t.item(link, 'item.trade_pelt'), qty: 5 }];
  t.say(link, 'shop_sell', { npcId: TRADER, lines, total: 30 });
  await t.step(10);
  const stored = t.inventory.snapshotOf(alfa.id)!;
  expect(stored.currency).toBe(30);
  expect(t.last<InventoryMessage>(link, 'inventory')).toMatchObject({
    revision: stored.revision,
    currency: 30,
  });
});

it('a hand-in whose first reading of the bag fails as well: the next autosave reads it', async () => {
  const t = (trace = new Trace({}));
  await t.open();
  const alfa = t.character('Alfa', BETWEEN);
  await t.does(alfa, 'quest.test_talk');
  const link = await t.join(alfa);
  await t.step(3);
  t.say(link, 'npc_interact', { npcId: KEEPER });
  await t.step(4);
  t.say(link, 'npc_interact', { npcId: TRADER });
  await t.step(4);
  t.spoil('inventory.apply', ...LOST);
  t.spoil('inventory.load', { error: 'down' });
  t.spoil('quests.load', { error: 'down' });
  t.say(link, 'quest_turn_in', { npcId: TRADER, questId: 'quest.test_talk' });
  await t.step(20);
  const stored = t.inventory.snapshotOf(alfa.id)!;
  expect(t.last<InventoryMessage>(link, 'inventory')?.revision).toBeLessThan(stored.revision);
  await t.autosave();
  await t.step(5);
  expect(t.last<InventoryMessage>(link, 'inventory')).toMatchObject({
    revision: stored.revision,
    currency: stored.currency,
  });
  // Read once, not again and again.
  const reads = () => t.lines.filter((line) => line.startsWith('db inventory.load ->')).length;
  const before = reads();
  await t.autosave();
  await t.step(5);
  expect(reads()).toBe(before);
});
