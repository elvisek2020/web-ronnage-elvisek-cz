/**
 * M4.20 step R1: the trace of the zone room, part 3: talks, trades, quests and what the stores may answer
 * (see zone-trace.test.ts).
 */
import { contractsOfDay } from '@ronnage/shared';
import { type Link, scene, type Trace } from './support-trace';
import {
  AT_HERBS,
  AT_PREY,
  AT_STONE,
  BETWEEN,
  DRILL,
  FAR_STONE,
  KEEPER,
  PREY,
  RAIDER,
  TRACE_CONTENT,
  TRADER,
} from './support-trace-world';

const PELT = 'item.trade_pelt';
const DRAUGHT = 'item.trade_draught';
const TALK = 'quest.test_talk';
const HUNT = 'quest.test_hunt';
const FETCH = 'quest.test_fetch';
const HERBS = 'quest.test_herbs';

async function talk(t: Trace, link: Link, npcId: string): Promise<void> {
  t.say(link, 'npc_interact', { npcId, seq: 1 });
  await t.step(4);
}

/** TALK (40 XP) up to the open talk with the trader: only the hand-in is missing. */
async function readyTalk(t: Trace, link: Link): Promise<void> {
  await talk(t, link, KEEPER);
  await talk(t, link, TRADER);
}

const handIn = (t: Trace, link: Link) =>
  t.say(link, 'quest_turn_in', { npcId: TRADER, questId: TALK });

scene('shop', 'buying, selling, buying back, an old price and an empty purse', async (t) => {
  const alfa = t.character('Alfa', BETWEEN);
  await t.owns(alfa, [
    { op: 'currency', delta: 100 },
    { op: 'create', itemId: PELT, qty: 7, slot: 'bag:7' },
  ]);
  const a = await t.join(alfa);
  await t.step(3);
  await talk(t, a, TRADER);
  t.say(a, 'npc_choose', { npcId: TRADER, node: 'first', option: 'news' });
  await t.step(3);
  t.say(a, 'npc_choose', { npcId: TRADER, node: 'news', option: 'shop' });
  await t.step(3);
  t.say(a, 'shop_buy', { npcId: TRADER, itemId: DRAUGHT, qty: 2, total: 92 });
  await t.step(5);
  t.say(a, 'shop_buy', { npcId: TRADER, itemId: DRAUGHT, qty: 1, total: 45 });
  await t.step(5);
  t.say(a, 'shop_buy', { npcId: TRADER, itemId: DRAUGHT, qty: 1, total: 46 });
  await t.step(5);
  const slow = t.hold('inventory.apply');
  t.say(a, 'shop_sell', {
    npcId: TRADER,
    lines: [{ instanceId: t.item(a, PELT), qty: 5 }],
    total: 30,
  });
  await t.step(2);
  t.say(a, 'shop_buy', { npcId: TRADER, itemId: DRAUGHT, qty: 1, total: 46 });
  await t.step(2);
  await slow.release();
  await t.step(5);
  const { entries } = t.last<{ entries: Array<{ entryId: string }> }>(a, 'shop_buyback_list');
  t.say(a, 'shop_buyback', { npcId: TRADER, entryId: entries[0]!.entryId });
  await t.step(5);
  t.say(a, 'npc_close', {});
  await t.step(2);
});

scene(
  'hand-in',
  'the whole way of a quest: taken, talked about, handed in with a new level, the next one',
  async (t) => {
    const a = await t.join(t.character('Alfa', { ...BETWEEN, xp: 70 }));
    await t.step(3);
    await talk(t, a, TRADER);
    t.say(a, 'quest_accept', { npcId: TRADER, questId: TALK });
    await t.step(2);
    await readyTalk(t, a);
    handIn(t, a);
    await t.step(3);
    await talk(t, a, KEEPER);
    t.say(a, 'quest_accept', { npcId: KEEPER, questId: HUNT });
    await t.step(4);
    t.say(a, 'quest_accept', { npcId: KEEPER, questId: FETCH });
    await t.step(4);
    t.say(a, 'quest_turn_in', { npcId: KEEPER, questId: FETCH, choice: 'item.trade_cap' });
    await t.step(6);
    t.say(a, 'quest_abandon', { questId: FETCH });
    await t.step(4);
    // Taken and dropped in one step.
    t.say(a, 'quest_accept', { npcId: KEEPER, questId: HERBS });
    t.say(a, 'quest_abandon', { questId: HERBS });
    await t.step(3);
    await t.leave(a);
    await t.step(3);
  },
);

scene(
  'hand-in-and-leave',
  'the answer of a hand-in with a new level arrives in the step in which the character leaves',
  async (t) => {
    const alfa = t.character('Alfa', { ...BETWEEN, xp: 70 });
    await t.does(alfa, TALK);
    const a = await t.join(alfa);
    await t.step(3);
    await readyTalk(t, a);
    const slow = t.hold('inventory.apply');
    handIn(t, a);
    await t.step(2);
    await slow.release();
    // Commit and despawn run in the same step: the save of the leave has to carry the XP and its mark.
    await t.leave(a);
    await t.step(3);
    const b = await t.join(alfa);
    await t.step(4);
    await t.leave(b);
    await t.step(2);
  },
);

scene(
  'hand-in-after-leave',
  'the answer of a hand-in arrives when the character has already left and is back',
  async (t) => {
    const alfa = t.character('Alfa', { ...BETWEEN, xp: 70 });
    await t.does(alfa, TALK);
    const a = await t.join(alfa);
    await t.step(3);
    await readyTalk(t, a);
    const slow = t.hold('inventory.apply');
    handIn(t, a);
    await t.step(2);
    await t.leave(a);
    await t.step(2);
    const joining = t.joining(alfa);
    await t.step(2);
    await slow.release();
    await joining;
    await t.step(6);
  },
);

scene(
  'hand-in-while-dropped',
  'the answer of a hand-in arrives while the network of the player is gone',
  async (t) => {
    const alfa = t.character('Alfa', { ...BETWEEN, xp: 70 });
    await t.does(alfa, TALK);
    const a = await t.join(alfa);
    await t.step(3);
    await readyTalk(t, a);
    const slow = t.hold('inventory.apply');
    handIn(t, a);
    await t.step(2);
    await t.drop(a);
    await slow.release();
    await t.step(4);
    await t.back(a);
    await t.step(3);
  },
);

scene(
  'hand-in-db-error',
  'the store fails a hand-in: once before it did anything, once after it had paid',
  async (t) => {
    const alfa = t.character('Alfa', BETWEEN);
    const beta = t.character('Beta', { x: 56, z: 51 });
    await t.does(alfa, TALK);
    await t.does(beta, TALK);
    const a = await t.join(alfa);
    const b = await t.join(beta);
    await t.step(3);
    await readyTalk(t, a);
    await readyTalk(t, b);
    t.spoil('inventory.apply', { error: 'connection lost' });
    handIn(t, a);
    await t.step(5);
    await talk(t, a, TRADER);
    handIn(t, a);
    await t.step(5);
    t.spoil('inventory.apply', { value: { ok: false, reason: 'db_error' } }, { done: true });
    handIn(t, b);
    await t.step(6);
  },
);

scene('new-day', 'the contracts of yesterday stay, new ones come at 04:00 in Prague', async (t) => {
  const alfa = t.character('Alfa', BETWEEN);
  await t.owns(alfa, [{ op: 'create', itemId: PELT, qty: 2, slot: 'bag:9' }]);
  const a = await t.join(alfa);
  const b = await t.join(t.character('Beta', { x: 54, z: 53 }));
  await t.step(3);
  const board = TRACE_CONTENT.quests!.boards[0]!;
  await talk(t, a, TRADER);
  for (const { id } of contractsOfDay(board, '2026-12-23')) {
    t.say(a, 'quest_accept', { npcId: TRADER, questId: id });
    await t.step(4);
  }
  await t.drop(b);
  // 03:59:59,5: the change of day falls into the scene.
  t.setTime(Date.parse('2026-12-24T02:59:59.500Z'));
  await t.step(8);
  await t.back(b);
  await t.step(2);
  await talk(t, a, TRADER);
  for (const { id } of contractsOfDay(board, '2026-12-24')) {
    t.say(a, 'quest_accept', { npcId: TRADER, questId: id });
    await t.step(4);
  }
});

scene(
  'quick-return',
  'a gap of a second in the network: travelling and a quest object go on, a talk ends',
  async (t) => {
    const alfa = t.character('Alfa', AT_STONE);
    await t.discoveries.add(alfa.id, alfa.zoneId, [{ kind: 'waystone', refId: 'far' }]);
    const beta = t.character('Beta', AT_HERBS);
    await t.does(beta, HERBS);
    const a = await t.join(alfa);
    const b = await t.join(beta);
    const c = await t.join(t.character('Cyril', BETWEEN));
    await t.step(3);
    t.say(a, 'waystone_travel', { to: 'far', seq: 1 });
    await t.step(5);
    await t.drop(a);
    await t.step(8);
    await t.back(a);
    await t.step(12);
    t.say(b, 'quest_use', { objectId: 'test_herb' });
    await t.step(5);
    await t.drop(b);
    await t.step(8);
    const b2 = await t.back(b);
    await t.step(12);
    t.say(b2, 'quest_use', { objectId: 'test_herb' });
    await t.step(5);
    await t.join(beta);
    await t.step(4);
    await talk(t, c, KEEPER);
    await t.drop(c);
    await t.step(4);
    await t.back(c);
    await t.step(3);
  },
);

scene(
  'failed-loads',
  'nothing the stores refuse stops a join; the autosave reads and writes it again',
  async (t) => {
    const alfa = t.character('Alfa', { ...AT_PREY, level: 5 });
    await t.does(alfa, HUNT);
    await t.discoveries.add(alfa.id, alfa.zoneId, [{ kind: 'waystone', refId: 'far' }]);
    const error = 'database unavailable';
    t.spoil('quests.load', { error }, { times: 2 });
    t.spoil('discoveries.load', { error }, { times: 2 });
    t.spoil('hotbars.load', { error });
    const a = await t.join(alfa);
    await t.step(3);
    t.say(a, 'quest_abandon', { questId: HUNT });
    await t.step(2);
    await t.autosave();
    await t.step(2);
    await t.autosave();
    await t.step(2);
    t.say(a, 'attack', { entityId: t.mob(PREY.id), seq: 1 });
    await t.until(a, 'xp_gain');
    t.spoil('quests.saveActive', { error });
    t.spoil('characters.saveState', { error });
    // The bare count is due 5 s later.
    await t.step(52);
    await t.autosave();
    await t.step(2);
    await t.autosave();
    await t.step(2);
    t.spoil('characters.saveState', { error });
    await t.leave(a);
    await t.step(5);
    t.spoil('inventory.load', { error });
    await t.joining(alfa);
    await t.step();
  },
);

scene(
  'busy-step',
  'a hand-in, a discovery and a blow against raiders end in one and the same step',
  async (t) => {
    const alfa = t.character('Alfa', BETWEEN);
    await t.does(alfa, TALK);
    const chief = t.character('Spravce', { x: 60, z: 40 });
    t.moderation.setRole(chief.accountId, 'gm');
    const a = await t.join(alfa);
    const staff = await t.join(chief);
    await t.step(3);
    t.say(staff, 'gm_command', { cmd: 'event_start', eventId: DRILL });
    await t.step(14);
    await readyTalk(t, a);
    const slow = t.hold('inventory.apply');
    handIn(t, a);
    await t.step();
    // Places are looked for in every fifth step; Beta has to be there one step before.
    while (t.tick % 5 !== 3) await t.step();
    await t.join(t.character('Beta', FAR_STONE));
    await t.step();
    await slow.release();
    t.say(staff, 'attack', { entityId: t.mob(RAIDER.id), seq: 1 });
    await t.step(3);
  },
);
