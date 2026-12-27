/**
 * V3 (ADR 0097): the seven buckles in the trace of the zone room. The world of the other scenes, only that the trader tempers buckles for pelts. The scenes
 * without it show that nothing of this is ever said while the content keeps them asleep.
 */
import type { EquipSlotName } from '@ronnage/protocol';
import { withTestBuckles } from '@ronnage/sim/testing';
import { type Link, scene, type Trace } from './support-trace';
import { BETWEEN, TRACE_CONTENT, TRADER } from './support-trace-world';

const awake = { deps: { content: withTestBuckles(TRACE_CONTENT, { min_level: 5 }) } };
const asleep = {
  deps: { content: withTestBuckles(TRACE_CONTENT, { min_level: 5, enabled: false }) },
};
const PELT = 'item.trade_pelt';

const temper = (t: Trace, link: Link, slot: EquipSlotName, step: number, total: number) =>
  t.say(link, 'buckle_temper', { slot, step, total });
async function talk(t: Trace, link: Link): Promise<void> {
  t.say(link, 'npc_interact', { npcId: TRADER, seq: 1 });
  await t.step(2);
}
async function buyer(t: Trace) {
  const alfa = t.character('Alfa', { ...BETWEEN, level: 6 });
  await t.owns(alfa, [
    { op: 'create', itemId: PELT, qty: 6, slot: 'bag:4' },
    { op: 'currency', delta: 50 },
  ]);
  return alfa;
}

scene(
  'buckles',
  'refused without a talk, below the level and out of turn; two steps in a row, Beta sees them; after a dropped line, a second window and a new join',
  async (t) => {
    const alfa = await buyer(t);
    const beta = t.character('Beta', { x: 58, z: 51, level: 4 });
    const a = await t.join(alfa);
    const b = await t.join(beta);
    await t.step(3);
    temper(t, a, 'head', 1, 10);
    await talk(t, a);
    await talk(t, b);
    await t.step(8);
    temper(t, b, 'head', 1, 10);
    temper(t, a, 'head', 2, 20);
    await t.step(11);
    temper(t, a, 'head', 1, 10);
    await t.step(11);
    temper(t, a, 'head', 2, 20);
    await t.step(11);
    // Forty coins the third step costs, twenty are left.
    temper(t, a, 'head', 3, 40);
    await t.step(2);
    await t.drop(a);
    await t.step(3);
    await t.back(a);
    await t.step(3);
    const window = await t.join(alfa);
    await t.step(3);
    await t.leave(window);
    await t.step(3);
    await t.join(alfa);
    await t.step(3);
  },
  awake,
);

scene(
  'buckles-database',
  'an answer is lost: refused, then bag and buckles as the database has them; the same press is no second step; an error that wrote nothing',
  async (t) => {
    const alfa = await buyer(t);
    const a = await t.join(alfa);
    await t.step(3);
    await talk(t, a);
    t.spoil('inventory.apply', { value: { ok: false, reason: 'db_error' } }, { done: true });
    temper(t, a, 'chest', 1, 10);
    await t.step(11);
    temper(t, a, 'chest', 1, 10);
    await t.step(11);
    t.spoil('inventory.apply', { value: { ok: false, reason: 'db_error' } });
    temper(t, a, 'chest', 2, 20);
    await t.step(11);
    temper(t, a, 'chest', 2, 20);
    await t.step(3);
  },
  awake,
);

scene(
  'buckles-and-leave',
  'the character leaves with a step on its way and is back at once: the join waits for it and brings it',
  async (t) => {
    const alfa = await buyer(t);
    const a = await t.join(alfa);
    await t.step(3);
    await talk(t, a);
    const slow = t.hold('inventory.apply');
    temper(t, a, 'feet', 1, 10);
    await t.step(2);
    await t.leave(a);
    await t.step(2);
    const joining = t.joining(alfa);
    await t.step(2);
    await slow.release();
    await joining;
    await t.step(4);
  },
  awake,
);

scene(
  'buckles-asleep',
  'whoever asks all the same learns that nobody tempers buckles; nothing else is said',
  async (t) => {
    const a = await t.join(await buyer(t));
    await t.step(3);
    await talk(t, a);
    temper(t, a, 'head', 1, 10);
    await t.step(3);
  },
  asleep,
);
