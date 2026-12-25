/**
 * M6.5 (ADR 0083): the chests in the trace of the zone room (docs/milestones/M4.20.md, „The trace of the server“). The world of the
 * other scenes, only that the trader keeps the chests; Alfa and Beta are characters of one account.
 */
import { withTestChests } from '@ronnage/sim/testing';
import { INV_ITEMS } from './support-room';
import { type Link, scene, type Trace } from './support-trace';
import { BETWEEN, TRACE_CONTENT, TRADER } from './support-trace-world';

const deps = { content: withTestChests(TRACE_CONTENT) };
const npcId = TRADER;

/** Alfa (level 6) and its sibling Beta (level 1, too low to put things into the shared chest). */
function siblings(t: Trace) {
  const alfa = t.character('Alfa', { ...BETWEEN, level: 6 });
  const beta = t.character('Beta', { x: 58, z: 51, accountId: alfa.accountId });
  return { alfa, beta };
}
/** Straight at the chest. */
async function open(t: Trace, link: Link): Promise<void> {
  t.say(link, 'npc_interact', { npcId, seq: 1, open: 'chest' });
  await t.until(link, 'chest_open');
}
const one = (instanceId: string, qty = 1) => [{ instanceId, qty }];

scene(
  'chests',
  'opened by the row and straight away; put, take, split, sort, money; what Alfa does Beta sees at once',
  async (t) => {
    const { alfa, beta } = siblings(t);
    await t.owns(alfa, [
      { op: 'create', itemId: INV_ITEMS.hide, qty: 5, slot: 'bag:4' },
      { op: 'currency', delta: 30 },
    ]);
    const a = await t.join(alfa);
    const b = await t.join(beta);
    await t.step(3);
    t.say(a, 'npc_interact', { npcId, seq: 1 });
    await t.step(2);
    t.say(a, 'npc_choose', { npcId, node: 'first', option: 'chest' });
    await t.step(2);
    await open(t, b);
    const hides = t.item(a, INV_ITEMS.hide);
    const axe = t.item(a, INV_ITEMS.axe);
    t.say(a, 'chest_put', {
      npcId,
      chest: 'shared',
      lines: [
        { instanceId: hides, qty: 3 },
        { instanceId: axe, qty: 1 },
      ],
      gold: 20,
    });
    await t.step(3);
    t.say(b, 'chest_take', { npcId, chest: 'shared', lines: one(axe), gold: 5 });
    await t.step(3);
    t.say(a, 'chest_put', { npcId, chest: 'own', lines: one(hides, 2) });
    await t.step(3);
    t.say(a, 'chest_move', { npcId, chest: 'own', from: 'chest:0', to: 'chest:7', qty: 1 });
    await t.step(3);
    t.say(a, 'chest_sort', { npcId, chest: 'own' });
    await t.step(11);
    // Nothing to do any more: the picture as it is.
    t.say(a, 'chest_sort', { npcId, chest: 'own' });
    await t.step(2);
    t.say(b, 'npc_close', {});
    await t.step(2);
  },
  { deps },
);

scene(
  'chests-refused',
  'too low, not there, worn, too much, both hands on one thing, after the window closed',
  async (t) => {
    const { alfa, beta } = siblings(t);
    const a = await t.join(alfa);
    const b = await t.join(beta);
    await t.step(3);
    const lines = one(t.item(b, INV_ITEMS.axe));
    // Nobody has opened anything yet.
    t.say(b, 'chest_put', { npcId, chest: 'own', lines });
    await t.step(2);
    await open(t, a);
    await open(t, b);
    t.say(b, 'chest_put', { npcId, chest: 'shared', lines });
    t.say(b, 'chest_take', { npcId, chest: 'own', lines });
    t.say(b, 'chest_put', { npcId, chest: 'own', lines: one(t.item(b, INV_ITEMS.club)) });
    await t.step(2);
    t.say(a, 'chest_put', { npcId, chest: 'shared', lines: [], gold: 7 });
    await t.step(2);
    const axe = one(t.item(a, INV_ITEMS.axe));
    t.say(a, 'chest_put', { npcId, chest: 'shared', lines: axe });
    await t.step(3);
    t.say(b, 'chest_take', { npcId, chest: 'shared', lines: axe });
    t.say(a, 'chest_take', { npcId, chest: 'shared', lines: axe });
    await t.step(4);
    t.say(a, 'npc_close', {});
    t.say(a, 'chest_sort', { npcId, chest: 'shared' });
    await t.step(2);
  },
  { deps },
);

scene(
  'chests-database',
  'the chests cannot be read; an answer is lost and bag and chests are read again, for Beta too',
  async (t) => {
    const { alfa, beta } = siblings(t);
    const a = await t.join(alfa);
    const b = await t.join(beta);
    await t.step(3);
    t.spoil('inventory.openChests', { error: 'connection terminated' });
    t.say(a, 'npc_interact', { npcId, seq: 1, open: 'chest' });
    await t.step(3);
    await open(t, a);
    await open(t, b);
    t.spoil('inventory.apply', { value: { ok: false, reason: 'db_error' } }, { done: true });
    const lines = one(t.item(a, INV_ITEMS.axe));
    t.say(a, 'chest_put', { npcId, chest: 'shared', lines });
    await t.step(4);
    t.say(a, 'chest_take', { npcId, chest: 'shared', lines });
    await t.step(3);
  },
  { deps },
);

scene(
  'chests-connection',
  'the connection drops during a move and comes back, another page takes over, maintenance during a move',
  async (t) => {
    const { alfa } = siblings(t);
    const a = await t.join(alfa);
    await t.step(3);
    await open(t, a);
    const lines = one(t.item(a, INV_ITEMS.axe));
    const slow = t.hold('inventory.apply', 'answer');
    t.say(a, 'chest_put', { npcId, chest: 'own', lines });
    await t.step(2);
    await t.drop(a);
    await slow.release();
    await t.step(2);
    const again = await t.back(a);
    await t.step(2);
    await open(t, again);
    const other = await t.join(alfa);
    await t.step(2);
    // The window went with the other page.
    t.say(other, 'chest_take', { npcId, chest: 'own', lines });
    await t.step(2);
    await open(t, other);
    const late = t.hold('inventory.apply', 'answer');
    t.say(other, 'chest_take', { npcId, chest: 'own', lines });
    await t.step(2);
    t.maintenance.open(Date.now());
    await t.step(2);
    await late.release();
    await t.step(3);
  },
  { deps },
);
