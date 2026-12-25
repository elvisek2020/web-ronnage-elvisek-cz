/**
 * M4.20 step R1: the trace of the zone room, part 4: how it ends. Maintenance, SIGTERM, and the writes that are
 * under way at that moment (see zone-trace.test.ts). The stored level and `xpApplied` are at the end of
 * every file.
 */
import { type Link, scene, type Trace } from './support-trace';
import {
  AT_DUMMY,
  AT_PREY,
  AT_STONE,
  BETWEEN,
  DRILL,
  DUMMY,
  FAR_STONE,
  KEEPER,
  PREY,
  TRADER,
} from './support-trace-world';

const TALK = 'quest.test_talk';
const HUNT = 'quest.test_hunt';

/** One who talks, one who left a fight, one whose network is gone, and an invasion. */
async function crowd(t: Trace): Promise<Record<'talking' | 'dropped', Link>> {
  const alfa = t.character('Alfa', BETWEEN);
  const cyril = t.character('Cyril', AT_STONE);
  await t.discoveries.add(cyril.id, cyril.zoneId, [{ kind: 'waystone', refId: 'far' }]);
  const chief = t.character('Spravce', { x: 48, z: 40 });
  t.moderation.setRole(chief.accountId, 'admin');
  const talking = await t.join(alfa);
  const fighter = await t.join(t.character('Beta', AT_DUMMY));
  const dropped = await t.join(cyril);
  const staff = await t.join(chief);
  await t.step(3);
  t.say(staff, 'gm_command', { cmd: 'event_start', eventId: DRILL });
  await t.step(14);
  t.say(talking, 'npc_interact', { npcId: TRADER, seq: 1 });
  t.say(fighter, 'attack', { entityId: t.mob(DUMMY.id), seq: 1 });
  t.say(dropped, 'waystone_travel', { to: 'far', seq: 1 });
  await t.step(3);
  await t.leave(fighter);
  await t.drop(dropped);
  await t.step(2);
  return { talking, dropped };
}

/** The hand-in of TALK (new level) waits in the database. */
async function handInUnderWay(t: Trace) {
  const alfa = t.character('Alfa', { ...BETWEEN, xp: 70 });
  await t.does(alfa, TALK);
  const link = await t.join(alfa);
  await t.step(3);
  for (const npcId of [KEEPER, TRADER]) {
    t.say(link, 'npc_interact', { npcId, seq: 1 });
    await t.step(4);
  }
  const slow = t.hold('inventory.apply');
  t.say(link, 'quest_turn_in', { npcId: TRADER, questId: TALK });
  await t.step(2);
  return { alfa, link, slow };
}

scene(
  'maintenance',
  'the zone closes: with an invasion, a talk, a lingering and a dropped character; then it opens',
  async (t) => {
    const { talking, dropped } = await crowd(t);
    t.announce(1000);
    await t.step(3);
    await t.join(t.character('Dana', BETWEEN));
    await t.step(8);
    await t.joining(talking.character);
    await t.reconnect(dropped);
    await t.step(3);
    t.note('maintenance is over');
    t.maintenance.set(null);
    await t.step(2);
    await t.join(talking.character);
    await t.step(3);
  },
);

scene(
  'maintenance-hand-in',
  'the zone closes while a hand-in is under way: the goods are paid now, the XP at the next join',
  async (t) => {
    const { alfa, slow } = await handInUnderWay(t);
    t.announce(200);
    await t.step(6);
    await slow.release();
    await t.step(3);
    t.stored();
    t.maintenance.set(null);
    await t.step(2);
    await t.join(alfa);
    await t.step(4);
  },
);

scene(
  'maintenance-too-slow',
  'the zone closes on time although the database does not answer',
  async (t) => {
    const { slow } = await handInUnderWay(t);
    t.announce(200);
    await t.step(60);
    await slow.release();
    await t.step(2);
  },
);

scene(
  'shutdown',
  'SIGTERM with an invasion, a talk, a lingering and a dropped character',
  async (t) => {
    await crowd(t);
    const server = await t.shutdown();
    for (let i = 0; i < 100 && !server.done; i++) await t.step();
  },
);

scene(
  'shutdown-hand-in',
  'SIGTERM while a hand-in is under way: the goods are paid, the XP stays marked as unpaid',
  async (t) => {
    const { slow } = await handInUnderWay(t);
    const server = await t.shutdown();
    await t.step(3);
    await slow.release();
    for (let i = 0; i < 100 && !server.done; i++) await t.step();
  },
);

/** Whatever the room writes beside the characters: each held alone, so each has to be waited for by itself. */
const WRITES: ReadonlyArray<{
  readonly name: string;
  readonly call: Parameters<Trace['hold']>[0];
  /** What starts the write; the room is closed right after it. */
  readonly start: (t: Trace, link: Link) => Promise<void> | void;
}> = [
  {
    name: 'quests',
    call: 'quests.saveActive',
    start: async (t, link) => {
      t.say(link, 'npc_interact', { npcId: KEEPER, seq: 1 });
      await t.step(3);
      t.say(link, 'quest_accept', { npcId: KEEPER, questId: HUNT });
    },
  },
  {
    // A bare count is written past the transactions of the character, five seconds after the kill.
    name: 'counters',
    call: 'quests.saveActive',
    start: async (t) => {
      const beta = t.character('Beta', { ...AT_PREY, level: 5 });
      await t.does(beta, HUNT);
      const hunter = await t.join(beta);
      await t.step(3);
      t.say(hunter, 'attack', { entityId: t.mob(PREY.id), seq: 1 });
      await t.until(hunter, 'xp_gain');
      await t.step(50);
    },
  },
  {
    name: 'bar',
    call: 'hotbars.save',
    start: (t, link) => t.say(link, 'hotbar_set', { slot: 0, entry: null }),
  },
  {
    name: 'places',
    call: 'discoveries.add',
    start: async (t) => {
      await t.join(t.character('Beta', FAR_STONE));
      await t.step(5);
    },
  },
  {
    name: 'audit',
    call: 'moderation.appendAudit',
    // The audit of turning it off is written when the character leaves.
    start: () => undefined,
  },
  {
    name: 'runs',
    call: 'events.endRun',
    start: async (t, link) => {
      t.say(link, 'gm_command', { cmd: 'event_start', eventId: DRILL });
      await t.step(14);
    },
  },
];

for (const { name, call, start } of WRITES) {
  const play = async (t: Trace, close: () => Promise<{ readonly done: boolean } | null>) => {
    const alfa = t.character('Alfa', { ...BETWEEN, level: 5 });
    t.moderation.setRole(alfa.accountId, 'admin');
    const link = await t.join(alfa);
    await t.step(3);
    if (name === 'audit') t.say(link, 'gm_command', { cmd: 'super_mode', speed: true });
    await t.step(6);
    const held = t.hold(call);
    await start(t, link);
    await t.step(2);
    const server = await close();
    await t.step(5);
    await held.release();
    if (server) for (let i = 0; i < 100 && !server.done; i++) await t.step();
    else await t.step(2);
  };
  scene(`shutdown-waits-${name}`, `SIGTERM while ${call} is under way`, (t) =>
    play(t, () => t.shutdown()),
  );
  scene(`maintenance-waits-${name}`, `the zone closes while ${call} is under way`, (t) =>
    play(t, () => {
      t.announce(100);
      return Promise.resolve(null);
    }),
  );
}

scene(
  'shutdown-tries-again',
  'SIGTERM writes once more what the database had refused',
  async (t) => {
    const a = await t.join(t.character('Alfa', { ...BETWEEN, level: 5 }));
    await t.step(3);
    t.say(a, 'npc_interact', { npcId: KEEPER, seq: 1 });
    await t.step(3);
    t.spoil('quests.saveActive', { error: 'database unavailable' });
    t.say(a, 'quest_accept', { npcId: KEEPER, questId: HUNT });
    await t.step(2);
    await t.leave(a);
    t.spoil('quests.saveActive', { error: 'database unavailable' });
    await t.step(2);
    const server = await t.shutdown();
    for (let i = 0; i < 100 && !server.done; i++) await t.step();
  },
);

scene(
  'shutdown-last-click',
  'SIGTERM right after a click: the transaction starts in the last step and the server waits for it',
  async (t) => {
    const a = await t.join(t.character('Alfa', BETWEEN));
    await t.step(3);
    const bag = t.hold('inventory.apply');
    t.say(a, 'item_unequip', { slot: 'left_hand' });
    const server = await t.shutdown();
    await t.step(3);
    t.note(`stopped: ${server.done}`);
    await bag.release();
    for (let i = 0; i < 100 && !server.done; i++) await t.step();
  },
);
