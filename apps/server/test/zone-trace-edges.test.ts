/**
 * M4.20 step R1: the trace of the zone room, part 5: what the planted faults of the second pair of eyes found
 * missing (see zone-trace.test.ts). Messages at the wrong moment, too many or wrong ones, owners who are
 * dropped, replaced or lingering while something of theirs is under way, XP marks between two lives of one
 * character, bots that trade, rare hunts, telemetry, a part of the room that throws, and joins that lose a race.
 */
import { CLIENT_MESSAGE_TYPES } from '@ronnage/protocol';
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { type Link, scene, type Trace, WEDNESDAY_NOON } from './support-trace';
import {
  AT_DUMMY,
  AT_PREY,
  AT_STONE,
  BETWEEN,
  DRILL,
  DUMMY,
  FAR_STONE,
  HERD_ID,
  KEEPER,
  PREY,
  RAIDER,
  RARE,
  RARE_HUNT,
  TRACE_CONTENT,
  TRADER,
  withLongWays,
  withPreyAt,
  withRareHunt,
} from './support-trace-world';
import { INV_ITEMS } from './support-room';
import { SKILL } from './support-skills';

const TALK = 'quest.test_talk';
const HUNT = 'quest.test_hunt';
const PELT = 'item.trade_pelt';
const ERROR = 'database unavailable';

async function talk(t: Trace, link: Link, npcId: string): Promise<void> {
  t.say(link, 'npc_interact', { npcId, seq: 1 });
  await t.step(4);
}

/** The hand-in of TALK waits in the database. */
async function handInUnderWay(t: Trace, link: Link) {
  await talk(t, link, KEEPER);
  await talk(t, link, TRADER);
  const slow = t.hold('inventory.apply');
  t.say(link, 'quest_turn_in', { npcId: TRADER, questId: TALK });
  await t.step(2);
  return slow;
}

scene(
  'too-early-too-late',
  'messages before the character stands in the world and from a window that was replaced',
  async (t) => {
    const alfa = t.character('Alfa', BETWEEN);
    const everything = (link: Link) => {
      t.say(link, 'npc_interact', { npcId: KEEPER, seq: 1 });
      t.say(link, 'quest_abandon', { questId: HUNT });
      t.say(link, 'waystone_travel', { to: 'home', seq: 2 });
      t.say(link, 'item_equip', { instanceId: '00000009-0000-4000-8000-000000000000' });
      t.say(link, 'chat', { channel: 'say', text: 'slyšíš' });
      t.say(link, 'gm_command', { cmd: 'who' });
      t.say(link, 'move_to', { x: 50, z: 50, seq: 3 });
    };
    const a = await t.join(alfa);
    everything(a);
    await t.step(3);
    const again = await t.join(alfa);
    everything(a);
    await t.step(3);
    everything(again);
    await t.step(3);
  },
);

scene(
  'limits',
  'too many messages: every window has its own limits, and bag, shop and hand-in share one',
  async (t) => {
    const a = await t.join(t.character('Alfa', BETWEEN));
    const b = await t.join(t.character('Beta', { x: 54, z: 53 }));
    await t.step(3);
    for (let i = 0; i < 3; i++) t.say(a, 'item_move', { from: 'bag:0', to: 'bag:4' });
    t.say(a, 'shop_buy', { npcId: TRADER, itemId: PELT, qty: 1, total: 1 });
    t.say(a, 'shop_sell', { npcId: TRADER, lines: [], total: 0 });
    t.say(a, 'quest_turn_in', { npcId: TRADER, questId: TALK });
    // The seventh change of the bag within the burst, although each kind alone would have some left.
    t.say(a, 'item_unequip', { slot: 'left_hand' });
    t.say(a, 'quest_turn_in', { npcId: TRADER, questId: TALK });
    t.say(b, 'item_unequip', { slot: 'left_hand' });
    for (let i = 0; i < 4; i++)
      t.say(a, 'npc_choose', { npcId: TRADER, node: 'first', option: 'x' });
    for (let i = 0; i < 4; i++) t.say(a, 'quest_accept', { npcId: TRADER, questId: TALK });
    for (let i = 0; i < 3; i++) t.say(a, 'quest_use', { objectId: 'test_herb' });
    t.say(b, 'quest_use', { objectId: 'test_herb' });
    await t.step(12);
    t.say(a, 'item_unequip', { slot: 'left_hand' });
    await t.step(3);
  },
);

scene(
  'other-messages',
  'a walk with its pace, a stop, blocks and a report, and messages that are not valid',
  async (t) => {
    const a = await t.join(t.character('Alfa', BETWEEN));
    const b = await t.join(t.character('Beta', { x: 54, z: 53 }));
    await t.step(3);
    t.say(a, 'move_to', { x: 47, z: 51, seq: 1, run: true });
    await t.step(3);
    t.say(a, 'stop', { seq: 2 });
    await t.step(2);
    t.say(b, 'chat', { channel: 'say', text: 'stůj' });
    await t.step();
    t.say(a, 'report_player', { name: 'Beta', category: 'spam' });
    t.say(a, 'block', { name: 'Beta' });
    await t.step();
    t.say(b, 'chat', { channel: 'say', text: 'slyšíš' });
    t.say(b, 'chat', { channel: 'whisper', to: 'Alfa', text: 'haló' });
    t.say(a, 'chat', { channel: 'whisper', to: 'Beta', text: 'ne' });
    await t.step();
    t.say(a, 'unblock', { name: 'Beta' });
    await t.step();
    t.raw(a, 'npc_interact', { npcId: 5 });
    t.raw(a, 'quest_accept', { npcId: KEEPER, questId: TALK, xp: 1000 });
    t.raw(a, 'waystone_travel', null);
    t.raw(a, 'shop_buy', { npcId: TRADER, itemId: PELT, qty: -1, total: 1 });
    await t.step(2);
  },
);

scene(
  'long-ways',
  'a walk in legs with a change of pace, cut short by a hit; skills walk into range first',
  async (t) => {
    const a = await t.join(t.character('Alfa', { x: 50, z: 78, level: 5 }));
    const beta = t.character('Beta', { x: 60, z: 60 });
    const b = await t.join(beta);
    await t.step(3);
    t.say(a, 'move_to', { x: 50, z: 22, seq: 1 });
    t.say(b, 'skill_use', { skillId: SKILL.strike, targetId: t.mob(DUMMY.id), seq: 1 });
    await t.step(10);
    t.say(a, 'set_run', { run: true });
    await t.drop(b);
    await t.step(3);
    const b2 = await t.back(b);
    await t.step(40);
    // Another skill, another walk, given up because its time is over or somebody else plays now.
    t.say(b2, 'move_to', { x: 50, z: 60, seq: 2 });
    await t.step(50);
    t.say(b2, 'skill_use', { skillId: SKILL.strike, targetId: t.mob(DUMMY.id), seq: 3 });
    await t.step(10);
    const b3 = await t.join(beta);
    await t.step(3);
    t.say(b3, 'move_to', { x: 30, z: 60, seq: 1 });
    await t.step(30);
    t.say(b3, 'skill_use', { skillId: SKILL.strike, targetId: t.mob(DUMMY.id), seq: 2 });
    await t.step(60);
    // Hit by the prey on the way.
    t.say(a, 'move_to', { x: 50, z: 79.5, seq: 2 });
    await t.step(80);
    t.say(a, 'attack', { entityId: t.mob(PREY.id), seq: 3 });
    await t.step();
    t.say(a, 'move_to', { x: 50, z: 22, seq: 4 });
    await t.until(a, 'route_ended', 60);
    await t.step(10);
  },
  { deps: { content: withLongWays(TRACE_CONTENT) } },
);

scene(
  'dropped-meanwhile',
  'what happens to a player whose network is gone: a talk begins, a journey ends, places are found',
  async (t) => {
    const alfa = t.character('Alfa', { x: 44, z: 45 });
    const beta = t.character('Beta', AT_STONE);
    await t.discoveries.add(beta.id, beta.zoneId, [{ kind: 'waystone', refId: 'far' }]);
    const a = await t.join(alfa);
    const b = await t.join(beta);
    const c = await t.join(t.character('Cyril', { x: 31, z: 72 }));
    await t.step(3);
    // Alfa has to walk to the trader first.
    t.say(a, 'npc_interact', { npcId: TRADER, seq: 1 });
    t.say(b, 'waystone_travel', { to: 'far', seq: 1 });
    t.say(c, 'move_to', { x: 24, z: 76, seq: 1 });
    await t.step();
    await t.drop(a);
    await t.drop(c);
    await t.step(5);
    await t.drop(b);
    await t.step(20);
    await t.back(a);
    await t.back(b);
    await t.back(c);
    await t.step(3);
  },
);

scene(
  'takeover-meanwhile',
  'a second window comes while the store works for the first, and everything answers to the second',
  async (t) => {
    const alfa = t.character('Alfa', { ...BETWEEN, xp: 70 });
    await t.does(alfa, TALK);
    const a = await t.join(alfa);
    await t.step(3);
    const slow = await handInUnderWay(t, a);
    // The join waits for the transaction; its answer is applied when the second window is already here.
    const joining = t.joining(alfa);
    await t.step(2);
    await slow.release();
    const b = await joining;
    if (!b) throw new Error('refused');
    await t.step(3);
    t.say(b, 'item_equip', { instanceId: t.item(b, INV_ITEMS.axe) });
    await t.step(3);
    await talk(t, b, KEEPER);
    t.say(b, 'quest_accept', { npcId: KEEPER, questId: HUNT });
    t.say(b, 'quest_accept', { npcId: KEEPER, questId: 'quest.test_later' });
    await t.step(2);
    t.say(b, 'item_use', { instanceId: '00000009-0000-4000-8000-000000000000' });
    await t.step(2);
  },
);

scene(
  'told-again',
  'whoever comes back is told again of a cast, of the death and of the powers of staff',
  async (t) => {
    const chief = t.character('Spravce', { x: 78, z: 60 });
    t.moderation.setRole(chief.accountId, 'gm');
    const a = await t.join(t.character('Alfa', AT_DUMMY));
    const b = await t.join(t.character('Beta', { x: 78, z: 15, hp: 10 }));
    const staff = await t.join(chief);
    await t.step(3);
    t.say(staff, 'gm_command', { cmd: 'super_mode', speed: true, health: true });
    t.say(b, 'move_to', { x: 84, z: 15, seq: 1 });
    await t.until(b, 'died');
    await t.drop(b);
    t.say(a, 'skill_use', { skillId: SKILL.bolt, targetId: t.mob(DUMMY.id), seq: 1 });
    await t.step(3);
    await t.drop(a);
    await t.drop(staff);
    await t.step(2);
    await t.back(a);
    await t.back(b);
    const staff2 = await t.back(staff);
    await t.step(3);
    // Left in a fight: the powers end with the connection, not with the character.
    t.say(staff2, 'attack', { entityId: t.mob(DUMMY.id), seq: 1 });
    await t.step(3);
    await t.leave(staff2);
    await t.step(5);
  },
);

scene(
  'staff-watches',
  'who watches the map and the bots: not while it is dropped, not for the next window',
  async (t) => {
    const chief = t.character('Spravce', { x: 50, z: 44 });
    t.moderation.setRole(chief.accountId, 'admin');
    await t.join(t.character('Alfa', BETWEEN));
    const staff = await t.join(chief);
    await t.step(3);
    const watch = async (link: Link) => {
      t.say(link, 'gm_command', { cmd: 'bots_watch', on: true });
      t.say(link, 'gm_command', { cmd: 'map_watch', on: true });
      await t.step(25);
    };
    await watch(staff);
    await t.drop(staff);
    await t.step(22);
    const back = await t.back(staff);
    await t.step(22);
    await watch(back);
    const window = await t.join(chief);
    await t.step(25);
    await watch(window);
  },
);

scene(
  'bag-behind',
  'a join reads the bag, and only then the last change of the previous window is made',
  async (t) => {
    const alfa = t.character('Alfa', BETWEEN);
    const beta = t.character('Beta', { x: 54, z: 53 });
    const a = await t.join(alfa);
    const b = await t.join(beta);
    await t.step(3);
    // Alfa's change is stored before the new entity stands there.
    t.say(a, 'item_equip', { instanceId: t.item(a, INV_ITEMS.axe) });
    t.leaveNow(a);
    await t.join(alfa);
    await t.step(4);
    // Beta's after it.
    const slow = t.hold('inventory.apply');
    t.say(b, 'item_equip', { instanceId: t.item(b, INV_ITEMS.axe) });
    t.leaveNow(b);
    await t.join(beta);
    await t.step(4);
    await slow.release();
    await t.step(4);
  },
);

scene(
  'seen-from-outside',
  'when a character may be deleted and when the list of characters waits for its save',
  async (t) => {
    const alfa = t.character('Alfa', BETWEEN);
    const beta = t.character('Beta', AT_DUMMY);
    const both = () => {
      t.outside(alfa);
      t.outside(beta);
    };
    const saves = t.hold('characters.saveState');
    both();
    const a = await t.join(alfa);
    both();
    const b = await t.join(beta);
    await t.step(3);
    t.say(b, 'attack', { entityId: t.mob(DUMMY.id), seq: 1 });
    await t.step(2);
    await t.drop(a);
    both();
    // Beta stays until the fight is over, the start of it is saved at once.
    await t.leave(b);
    both();
    await t.back(a);
    await t.leave(await t.join(alfa));
    // Still in the zone until the next step.
    both();
    await t.step();
    both();
    await t.step(25);
    both();
    await saves.release();
    both();
    const slow = t.hold('characters.saveState');
    await t.join(alfa);
    await t.step(3);
    const server = await t.shutdown();
    await t.step(15);
    both();
    await slow.release();
    for (let i = 0; i < 100 && !server.done; i++) await t.step();
    both();
  },
);

scene(
  'second-start',
  'after a hard stop: the open invasion is closed, XP times two goes on, the XP of a hand-in is paid once',
  async (t) => {
    const alfa = [...t.characters.records.values()][0]!;
    const a = await t.join(alfa);
    await t.step(6);
    await t.leave(a);
    await t.step(3);
    await t.join(alfa);
    await t.step(4);
  },
  {
    before: async (t) => {
      const { id, zoneId } = t.character('Alfa', { ...BETWEEN, xp: 70 });
      // One after the other: runs of the same moment would come back in the order of their random ids.
      const ago = (s: number) => new Date(WEDNESDAY_NOON - s * 1000);
      const by = { zoneId, startedBy: 'gm:Spravce' };
      await t.events.startRun({ eventId: DRILL, kind: 'invasion', ...by }, ago(60));
      const endsAt = new Date(WEDNESDAY_NOON + 3_600_000);
      const boost = { eventId: 'xp_boost', kind: 'xp_boost', xpFactor: 2, endsAt, ...by } as const;
      await t.events.startRun(boost, ago(30));
      const quest = { questId: TALK, period: '', xp: 40, sp: 3 };
      await t.inventory.apply({
        characterId: id,
        reason: 'quest_reward',
        expectedRevision: 0,
        ops: [{ op: 'currency', delta: 5 }],
        quest,
      });
    },
  },
);

scene(
  'hand-in-while-lingering',
  'the answer of a hand-in arrives when its player has left an invasion and only the character is there',
  async (t) => {
    const chief = t.character('Spravce', { x: 48, z: 40 });
    t.moderation.setRole(chief.accountId, 'gm');
    const alfa = t.character('Alfa', { ...BETWEEN, xp: 70 });
    await t.does(alfa, TALK);
    const staff = await t.join(chief);
    const a = await t.join(alfa);
    await t.step(3);
    t.say(staff, 'gm_command', { cmd: 'event_start', eventId: DRILL });
    await t.step(12);
    const slow = await handInUnderWay(t, a);
    t.say(a, 'attack', { entityId: t.mob(RAIDER.id), seq: 1 });
    // The invasion is not over: one raider is left for the staff.
    await t.until(a, 'combat_events', 80);
    await t.leave(a);
    // The share of Alfa falls: nobody is there to be told.
    t.say(staff, 'attack', { entityId: t.mob(RAIDER.id, 1), seq: 1 });
    await t.step(2);
    await slow.release();
    await t.step(12);
    const b = await t.join(alfa);
    await t.step(4);
    await t.leave(b);
    await t.step(30);
  },
);

scene(
  'linger-meanwhile',
  'a character without a player still counts a kill and still finds a place, and both are stored',
  async (t) => {
    const alfa = t.character('Alfa', { ...FAR_STONE, level: 5 });
    await t.does(alfa, HUNT);
    // Places are looked for only after the autosave has read them.
    t.spoil('discoveries.load', { error: ERROR });
    const a = await t.join(alfa);
    const b = await t.join(t.character('Beta', { x: 22, z: 80, level: 5 }));
    await t.step(3);
    t.say(a, 'attack', { entityId: t.mob(PREY.id, 1), seq: 1 });
    await t.step(2);
    await t.leave(a);
    await t.autosave();
    t.say(b, 'attack', { entityId: t.mob(PREY.id, 1), seq: 1 });
    await t.until(b, 'xp_gain');
    await t.step(30);
    await t.join(alfa);
    await t.step(3);
  },
  // Beside the stone nobody knows yet: a fight in a place that is found meanwhile.
  { deps: { content: withPreyAt(TRACE_CONTENT, { x: 20, z: 82 }) } },
);

scene(
  'hand-in-as-linger-ends',
  'the answer of a hand-in arrives in the step in which the character finally leaves the world',
  async (t) => {
    const alfa = t.character('Alfa', { ...BETWEEN, xp: 70 });
    await t.does(alfa, TALK);
    const a = await t.join(alfa);
    await t.step(3);
    const slow = await handInUnderWay(t, a);
    t.say(a, 'attack', { entityId: t.mob(PREY.id, 1), seq: 1 });
    await t.until(a, 'xp_gain');
    await t.leave(a);
    // The fight is over 2 s after the last blow.
    await t.step(19);
    await slow.release();
    await t.step(4);
    await t.join(alfa);
    await t.step(4);
  },
  { deps: { content: withPreyAt(TRACE_CONTENT, { x: 57, z: 53 }) } },
);

scene(
  'hand-in-error-and-leave',
  'the store fails a hand-in in the very step in which the character leaves',
  async (t) => {
    const alfa = t.character('Alfa', { ...BETWEEN, xp: 70 });
    await t.does(alfa, TALK);
    const a = await t.join(alfa);
    await t.step(3);
    await talk(t, a, KEEPER);
    await talk(t, a, TRADER);
    // It did pay, only its answer is lost.
    t.spoil('inventory.apply', { value: { ok: false, reason: 'db_error' } }, { done: true });
    t.say(a, 'quest_turn_in', { npcId: TRADER, questId: TALK });
    await t.step();
    await t.leave(a);
    await t.step(3);
    await t.join(alfa);
    await t.step(4);
  },
);

scene(
  'new-day-for-all',
  'the logs of a new day go out one after another',
  async (t) => {
    for (const [i, name] of ['Alfa', 'Beta', 'Cyril'].entries()) {
      await t.join(t.character(name, { x: 50 + 2 * i, z: 50 }));
    }
    await t.step(8);
  },
  { startMs: Date.parse('2026-12-24T02:59:59.500Z') },
);

scene('one-by-one', 'the slow store of one player never holds up another one', async (t) => {
  const a = await t.join(t.character('Alfa', FAR_STONE));
  const b = await t.join(t.character('Beta', { x: 22, z: 80 }));
  const places = t.hold('discoveries.add', 'call', 1);
  await t.step(6);
  const bags = t.hold('inventory.apply', 'call', 1);
  const bars = t.hold('hotbars.save', 'call', 1);
  for (const link of [a, b]) {
    t.say(link, 'item_equip', { instanceId: t.item(link, INV_ITEMS.axe) });
    t.say(link, 'hotbar_set', { slot: 0, entry: null });
  }
  await t.step(3);
  await places.release();
  await bags.release();
  await bars.release();
  await t.step(3);
});

scene(
  'hand-in-quick-return',
  'the XP of a hand-in is in the level, its save is still under way: a quick return never pays it again',
  async (t) => {
    const alfa = t.character('Alfa', { ...BETWEEN, xp: 70 });
    await t.does(alfa, TALK);
    const a = await t.join(alfa);
    await t.step(3);
    const slow = await handInUnderWay(t, a);
    const saves = t.hold('characters.saveState');
    await slow.release();
    await t.step(3);
    await t.leave(a);
    await t.step(2);
    const b = await t.join(alfa);
    await t.step(4);
    await saves.release();
    await t.step(3);
    await t.autosave();
    await t.leave(b);
    await t.step(2);
  },
);

scene(
  'hand-in-save-fails',
  'the save with the XP of a hand-in fails: the next one still says that this XP is inside',
  async (t) => {
    const alfa = t.character('Alfa', { ...BETWEEN, xp: 70 });
    await t.does(alfa, TALK);
    const a = await t.join(alfa);
    await t.step(3);
    const slow = await handInUnderWay(t, a);
    // The save and its only retry.
    t.spoil('characters.saveState', { error: ERROR }, { times: 2 });
    await slow.release();
    await t.step(6);
    await t.autosave();
    await t.step(2);
    await t.autosave();
    await t.step(2);
  },
);

scene(
  'hand-in-at-the-end',
  'the XP of a hand-in arrives in the very step in which the zone closes',
  async (t) => {
    const alfa = t.character('Alfa', { ...BETWEEN, xp: 70 });
    await t.does(alfa, TALK);
    const a = await t.join(alfa);
    await t.step(3);
    const slow = await handInUnderWay(t, a);
    await slow.release();
    t.announce(0);
    await t.step(6);
  },
);

scene(
  'bots-at-work',
  'a bot trades, kills and hands in, and it is gone before the store answers: no statistics of players',
  async (t) => {
    const bot = t.character('Bot', { ...BETWEEN, xp: 70 });
    t.moderation.setBot(bot.accountId);
    t.bots.roster.push(bot.id);
    await t.does(bot, TALK);
    await t.owns(bot, [{ op: 'create', itemId: PELT, qty: 7, slot: 'bag:7' }]);
    t.bots.want({ mode: 'life', count: 1, regions: [] });
    const link = await t.join(bot, { bot: true });
    await t.step(3);
    await talk(t, link, TRADER);
    t.say(link, 'npc_choose', { npcId: TRADER, node: 'first', option: 'shop' });
    await t.step(2);
    const lines = [{ instanceId: t.item(link, PELT), qty: 5 }];
    t.say(link, 'shop_sell', { npcId: TRADER, lines, total: 30 });
    await t.step(3);
    await talk(t, link, KEEPER);
    t.say(link, 'quest_abandon', { questId: HUNT });
    const slow = await handInUnderWay(t, link);
    t.bots.want({ mode: 'off', count: 0 });
    await t.step(2);
    await slow.release();
    await t.step(3);
  },
);

scene(
  'rare-hunt',
  'the count of a hunt, the rare mob is announced to its hunters, told again and gone',
  async (t) => {
    const alfa = t.character('Alfa', { x: 68, z: 40, level: 5 });
    const beta = t.character('Beta', { x: 66, z: 42 });
    await t.does(alfa, RARE_HUNT);
    await t.does(beta, RARE_HUNT);
    const a = await t.join(alfa);
    const b = await t.join(beta);
    await t.join(t.character('Cyril', { x: 66, z: 38 }));
    await t.step(3);
    for (let i = 0; i < 2; i++) {
      t.say(a, 'attack', { entityId: t.mob(HERD_ID), seq: 1 + i });
      await t.until(a, 'xp_gain');
    }
    await t.until(a, 'rare_sighting', 60);
    // Every new page hears it again: a second window, a reconnection.
    const a2 = await t.join(alfa);
    await t.step(2);
    await t.drop(b);
    await t.step(2);
    await t.back(b);
    await t.step(2);
    t.say(a2, 'attack', { entityId: t.mob(RARE.id), seq: 1 });
    await t.until(a2, 'xp_gain');
    await t.step(3);
  },
  { deps: { content: withRareHunt(TRACE_CONTENT) } },
);

scene(
  'telemetry',
  'sessions, first steps of a newcomer, players by area and the heat map, written once more at the end',
  async (t) => {
    const a = await t.join(t.character('Alfa', { ...AT_PREY, xp: 0 }));
    const bot = t.character('Bot', AT_STONE);
    t.moderation.setBot(bot.accountId);
    t.bots.roster.push(bot.id);
    t.bots.want({ mode: 'life', count: 1, regions: [] });
    await t.join(bot, { bot: true });
    const b = await t.join(t.character('Beta', { x: 78, z: 15, xp: 95, hp: 20 }));
    await t.step(3);
    t.say(a, 'attack', { entityId: t.mob(PREY.id), seq: 1 });
    await t.until(a, 'xp_gain');
    t.say(b, 'move_to', { x: 84, z: 15, seq: 1 });
    await t.until(b, 'died');
    await t.leave(b);
    await t.step(45);
    await t.counters();
    const server = await t.shutdown();
    for (let i = 0; i < 100 && !server.done; i++) await t.step();
  },
  { telemetry: true },
);

scene(
  'broken-part',
  'a part of the room throws while it answers: the step and the other parts go on',
  async (t) => {
    const alfa = t.character('Alfa', AT_STONE);
    await t.discoveries.add(alfa.id, alfa.zoneId, [{ kind: 'waystone', refId: 'far' }]);
    const beta = t.character('Beta', BETWEEN);
    const cyril = t.character('Cyril', { x: 43, z: 52 });
    await t.does(cyril, 'quest.test_herbs');
    const a = await t.join(alfa);
    const b = await t.join(beta);
    const c = await t.join(cyril);
    const d = await t.join(t.character('Dana', AT_DUMMY));
    await t.step(3);
    t.breakSending('travel_state');
    t.breakSending('npc_dialogue');
    t.breakSending('quest_use_state');
    t.say(a, 'waystone_travel', { to: 'far', seq: 1 });
    t.say(b, 'npc_interact', { npcId: KEEPER, seq: 1 });
    t.say(c, 'quest_use', { objectId: 'test_herb' });
    await t.step(2);
    t.breakSending('inventory_delta');
    t.say(b, 'item_equip', { instanceId: t.item(b, INV_ITEMS.axe) });
    await t.step(3);
    t.breakSending('cast');
    t.say(b, 'npc_close', {});
    t.say(b, 'skill_use', { skillId: SKILL.guard, seq: 2 });
    t.say(d, 'skill_use', { skillId: SKILL.bolt, targetId: t.mob(DUMMY.id), seq: 1 });
    await t.step(20);
  },
);

scene(
  'closed-zone',
  'a closed zone and one that is shutting down start no invasion',
  async (t) => {
    await t.join(t.character('Alfa', BETWEEN));
    await t.step(3);
    t.announce(0);
    await t.step(4);
    const ask = () =>
      t.events.enqueueRequest(
        { action: 'start', eventId: DRILL, requestedBy: 'operator' },
        new Date(),
      );
    t.note('the command line: an invasion');
    await ask();
    await t.step(12);
    t.maintenance.set(null);
    await t.step(2);
    t.note('the command line: an invasion');
    await ask();
    await t.step(12);
  },
  { deps: { eventsPollIntervalS: 1 } },
);

scene(
  'lost-races',
  'closed, banned, deleted, a bot nobody wants and a quicker window, all while the join was reading',
  async (t) => {
    const names = ['Alfa', 'Beta', 'Cyril', 'Bot'];
    const [alfa, beta, cyril, bot] = names.map((name, i) =>
      t.character(name, { x: 50 + 2 * i, z: 40 }),
    ) as [Link['character'], Link['character'], Link['character'], Link['character']];
    const chief = t.character('Spravce', { x: 50, z: 44 });
    t.moderation.setRole(chief.accountId, 'admin');
    t.moderation.setBot(bot.accountId);
    t.bots.roster.push(bot.id);
    t.bots.want({ mode: 'life', count: 1, regions: [] });
    const staff = await t.join(chief);
    await t.step(3);
    const race = async (
      character: Link['character'],
      options: { bot?: boolean; resume?: boolean },
      meanwhile: () => Promise<unknown> | void,
    ) => {
      // The last read of a join.
      const slow = t.hold('quests.load', 'answer', 1);
      const joining = t.joining(character, options);
      await t.step();
      await meanwhile();
      await slow.release();
      await joining;
      await t.step(2);
    };
    await race(alfa, {}, async () => {
      t.say(staff, 'gm_command', { cmd: 'ban', target: 'Alfa', days: 1, reason: 'zkouška' });
      await t.step(6);
    });
    await race(beta, {}, () => {
      t.note('Beta is deleted');
      t.gate.tryBeginDelete(beta.id)!(true);
    });
    await race(bot, { bot: true }, () => {
      t.note('nobody wants bots any more');
      t.bots.want({ mode: 'off', count: 0 });
    });
    await race(cyril, { resume: true }, async () => {
      await t.join(cyril);
      await t.step();
    });
    await race(cyril, {}, async () => {
      t.announce(0);
      await t.step(2);
    });
  },
);

scene(
  'stale-rows',
  'the retry of a failed write is stored while the join reads: the log is read again',
  async (t) => {
    const alfa = t.character('Alfa', { ...BETWEEN, level: 5 });
    const a = await t.join(alfa);
    await t.step(3);
    await talk(t, a, KEEPER);
    // Taking the quest, and once more when the character leaves.
    t.spoil('quests.saveActive', { error: ERROR }, { times: 2 });
    t.say(a, 'quest_accept', { npcId: KEEPER, questId: HUNT });
    await t.step(2);
    await t.leave(a);
    // The leave is stored and forgotten after 30 s.
    await t.step(310);
    const slow = t.hold('quests.load', 'answer');
    const joining = t.joining(alfa);
    await t.step();
    await t.autosave();
    await t.step();
    await slow.release();
    await joining;
    await t.step(4);
  },
);

scene(
  'shutdown-too-slow',
  'SIGTERM with a database that never answers: the bag gets 5 s, everything together 7 s',
  async (t) => {
    const alfa = t.character('Alfa', { ...BETWEEN, xp: 70 });
    await t.does(alfa, TALK);
    const a = await t.join(alfa);
    await t.step(3);
    const bag = await handInUnderWay(t, a);
    const saves = t.hold('characters.saveState');
    const server = await t.shutdown();
    await t.step(3);
    // Its despawn waits for the bag: nobody may delete the character.
    t.outside(alfa);
    for (let i = 0; i < 200 && !server.done; i++) await t.step();
    t.note(`stopped: ${server.done}`);
    await bag.release();
    await saves.release();
  },
  { deps: { maintenanceDrainTimeoutS: 7 } },
);

scene(
  'calendar',
  'the weekend begins: XP times two and the raid of midnight come by themselves',
  async (t) => {
    await t.join(t.character('Alfa', BETWEEN));
    await t.step(35);
  },
  {
    // Friday, two seconds before midnight in Prague.
    startMs: Date.parse('2026-12-25T22:59:58Z'),
    deps: {
      eventsPollIntervalS: 1,
      eventsScheduleEnabled: true,
      content: {
        ...TRACE_CONTENT,
        events: {
          ...TRACE_CONTENT.events!,
          schedule: { invasions: [{ event: DRILL, days: ['sat'], at: '00:00' }] },
        },
      },
    },
  },
);

scene(
  'answers-in-one-step',
  'a jump of staff ends in the same step in which the bag, the stone, a person and a quest refuse',
  async (t) => {
    const chief = t.character('Spravce', AT_STONE);
    t.moderation.setRole(chief.accountId, 'gm');
    const staff = await t.join(chief);
    await t.step(3);
    t.say(staff, 'gm_command', { cmd: 'travel', zoneId: 'zone.test_meadow', waystone: 'far' });
    t.say(staff, 'item_unequip', { slot: 'head' });
    t.say(staff, 'waystone_travel', { to: 'nowhere', seq: 1 });
    t.say(staff, 'npc_choose', { npcId: TRADER, node: 'start', option: 'none' });
    t.say(staff, 'quest_abandon', { questId: HUNT });
    await t.step(3);
  },
);

scene(
  'rejoin-at-once',
  'back before the room could step: the places read at the join wait with the spawn, one read that failed too',
  async (t) => {
    const crowd = ['Alfa', 'Beta'].map((name, i) => t.character(name, { x: 50 + 4 * i, z: 50 }));
    const links: Link[] = [];
    for (const character of crowd) {
      await t.discoveries.add(character.id, character.zoneId, [{ kind: 'waystone', refId: 'far' }]);
      await t.does(character, HUNT);
      links.push(await t.join(character));
    }
    await t.step(3);
    for (const link of links) t.leaveNow(link);
    await t.join(crowd[0]!);
    t.spoil('discoveries.load', { error: ERROR });
    t.spoil('quests.load', { error: ERROR });
    await t.join(crowd[1]!);
    await t.step(4);
    await t.autosave();
    await t.step(4);
  },
);

scene(
  'gone-before-the-spawn',
  'a character leaves before it stands in the world, once new and once back at once; then it comes for good',
  async (t) => {
    const alfa = t.character('Alfa', { x: 50, z: 50 });
    t.leaveNow(await t.join(alfa));
    await t.step(3);
    // Read by the join above and never used: the next one brings its own rows.
    await t.discoveries.add(alfa.id, alfa.zoneId, [{ kind: 'waystone', refId: 'far' }]);
    await t.does(alfa, HUNT);
    const a = await t.join(alfa);
    await t.step(3);
    t.leaveNow(a);
    t.leaveNow(await t.join(alfa));
    await t.step(3);
    await t.join(alfa);
    await t.step(4);
  },
);

it('every message a client can send is in some scene', () => {
  const directory = new URL('./__traces__/', import.meta.url);
  const text = readdirSync(directory)
    .map((file) => readFileSync(new URL(file, directory), 'utf8'))
    .join('\n');
  const missing = CLIENT_MESSAGE_TYPES.filter(
    (type) => !new RegExp(`^=== \\S+ > ${type} `, 'm').test(text),
  );
  expect(missing).toEqual([]);
});
