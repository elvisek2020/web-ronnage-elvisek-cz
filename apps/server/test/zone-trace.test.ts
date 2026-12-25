/**
 * M4.20 step R1: the trace of the zone room, part 1: who comes, who goes and whose connection it is. How a
 * trace reads and what it catches: support-trace.ts. The other parts: zone-trace-world.test.ts,
 * zone-trace-quests.test.ts, zone-trace-closing.test.ts, zone-trace-edges.test.ts.
 *
 * A changed file in `__traces__` is a changed behaviour: `vitest run --project server zone-trace -u` writes
 * them again, and the commit has to say why every changed line is right.
 */
import { type Link, scene, type Trace } from './support-trace';
import {
  AT_DUMMY,
  AT_PREY,
  BETWEEN,
  DRILL,
  DUMMY,
  KEEPER,
  PREY,
  TRACE_CONTENT,
  TRADER,
  withNewSkills,
  withQuickEnd,
} from './support-trace-world';
import { INV_ITEMS } from './support-room';
import { SKILL } from './support-skills';

const HUNT = 'quest.test_hunt';

async function kill(t: Trace, link: Link): Promise<void> {
  t.say(link, 'attack', { entityId: t.mob(PREY.id), seq: 90 });
  await t.until(link, 'xp_gain');
}

scene(
  'first-spawn',
  'two characters enter, see each other, change gear and talk; both leave',
  async (t) => {
    const a = await t.join(t.character('Alfa', BETWEEN));
    await t.step(3);
    const b = await t.join(t.character('Beta', { x: 54, z: 53 }));
    await t.step(3);
    t.say(a, 'set_run', { run: true });
    t.say(a, 'set_auto_loot', { on: true });
    t.say(a, 'move_to', { x: 54, z: 51, seq: 1 });
    await t.step(5);
    t.say(a, 'item_equip', { instanceId: t.item(a, INV_ITEMS.axe) });
    await t.step(3);
    t.say(b, 'chat', { channel: 'say', text: 'ahoj' });
    t.say(b, 'hotbar_set', { slot: 4, entry: null });
    t.say(b, 'sit', { sit: true });
    await t.step(2);
    t.say(b, 'npc_interact', { npcId: 'npc.nobody', seq: 1 });
    t.say(b, 'move_to', { x: 50, z: 50, seq: 2 });
    await t.step(2);
    await t.leave(b);
    await t.step(2);
    await t.leave(a);
    await t.step(2);
  },
);

scene(
  'reconnection',
  'a dropped client loses what is sent meanwhile, comes back, and the second time too late',
  async (t) => {
    const a = await t.join(t.character('Alfa', { ...BETWEEN, level: 5 }));
    const b = await t.join(t.character('Beta', { x: 54, z: 53 }));
    await t.step(3);
    t.say(a, 'npc_interact', { npcId: KEEPER, seq: 1 });
    await t.step();
    t.say(a, 'quest_accept', { npcId: KEEPER, questId: HUNT });
    await t.step(2);
    t.say(a, 'move_to', { x: 47, z: 51, seq: 2 });
    await t.step(2);
    const held = t.hold('inventory.apply');
    t.say(a, 'item_equip', { instanceId: t.item(a, INV_ITEMS.axe) });
    await t.step();
    await t.drop(a);
    t.say(b, 'chat', { channel: 'say', text: 'kde jsi' });
    await t.step(3);
    // The inventory adapter also sends to a dropped client; all others keep it for the next `self`.
    await held.release();
    await t.step(3);
    const back = await t.back(a);
    await t.step(3);
    await t.drop(back);
    await t.step(35);
    await t.reconnect(back);
    await t.step(2);
  },
);

scene(
  'takeover',
  'a second window takes a character over while it talks, while it casts and while it is dropped',
  async (t) => {
    const alfa = t.character('Alfa', BETWEEN);
    const beta = t.character('Beta', AT_DUMMY);
    const a = await t.join(alfa);
    const b = await t.join(beta);
    await t.step(3);
    t.say(a, 'npc_interact', { npcId: TRADER, seq: 1 });
    await t.step();
    t.say(a, 'npc_choose', { npcId: TRADER, node: 'first', option: 'shop' });
    await t.step();
    const a2 = await t.join(alfa);
    await t.step(3);
    t.say(b, 'skill_use', { skillId: SKILL.bolt, targetId: t.mob(DUMMY.id), seq: 1 });
    await t.step(4);
    const b2 = await t.join(beta);
    await t.step(12);
    // A page that reconnects by itself never takes a played character.
    await t.joining(alfa, { resume: true });
    await t.step();
    await t.drop(a2);
    await t.step(2);
    await t.join(alfa, { resume: true });
    await t.step(3);
    // Twice before the first spawn even ran.
    const cyril = t.character('Cyril', AT_PREY);
    await t.join(cyril);
    await t.join(cyril);
    await t.step(3);
    await t.leave(b2);
    await t.step(2);
  },
);

scene(
  'linger',
  'whoever leaves a fight stays until it is over; a second one comes back meanwhile',
  async (t) => {
    const alfa = t.character('Alfa', { ...AT_PREY, level: 5 });
    await t.does(alfa, HUNT);
    const a = await t.join(alfa);
    const beta = t.character('Beta', AT_DUMMY);
    const b = await t.join(beta);
    await t.step(3);
    await kill(t, a);
    // The count of the hunt is not due yet: only the linger writes it.
    await t.leave(a);
    await t.step(25);
    t.say(b, 'attack', { entityId: t.mob(DUMMY.id), seq: 1 });
    await t.step(3);
    await t.leave(b);
    await t.step(3);
    await t.join(beta);
    await t.step(4);
  },
);

scene(
  'recent-leave',
  'a quick return before the leave is stored continues where the character stood',
  async (t) => {
    const alfa = t.character('Alfa', { ...AT_PREY, level: 5 });
    await t.discoveries.add(alfa.id, alfa.zoneId, [{ kind: 'waystone', refId: 'far' }]);
    const a = await t.join(alfa);
    await t.step(3);
    t.say(a, 'skill_use', { skillId: SKILL.guard, seq: 1 });
    await t.step(2);
    const saves = t.hold('characters.saveState');
    t.say(a, 'move_to', { x: 50, z: 74, seq: 1 });
    await t.step(4);
    await t.leave(a);
    await t.step(2);
    const back = await t.join(alfa);
    await t.step(3);
    await saves.release();
    await t.step(3);
    await t.leave(back);
    await t.step(2);
    // The save is long done and forgotten after 30 s: this one spawns from the record.
    await t.step(310);
    await t.join(alfa);
    await t.step(3);
  },
);

scene(
  'spawn-after-leave',
  'a join while the despawn of the same character is still queued',
  async (t) => {
    const alfa = t.character('Alfa', BETWEEN);
    const a = await t.join(alfa);
    await t.step(3);
    t.say(a, 'move_to', { x: 54, z: 51, seq: 1 });
    await t.step(2);
    t.leaveNow(a);
    const again = await t.join(alfa);
    await t.step(4);
    // And gone again before the waiting spawn was even queued.
    t.leaveNow(again);
    const third = await t.join(alfa);
    await t.leave(third);
    await t.step(3);
    await t.join(alfa);
    await t.step(3);
  },
);

scene('failed-spawn', 'a character the simulation refuses is turned away', async (t) => {
  const a = await t.join(t.character('Alfa', BETWEEN));
  await t.step(2);
  await t.join(t.character('Beta', { ...BETWEEN, classId: 'class.gone' }));
  await t.step(3);
  t.say(a, 'chat', { channel: 'zone', text: 'nikdo' });
  await t.step();
});

scene('hotbar', 'the bar is stored during a takeover, and a failed save says so', async (t) => {
  const alfa = t.character('Alfa', BETWEEN);
  const a = await t.join(alfa);
  await t.step(3);
  const saves = t.hold('hotbars.save');
  t.say(a, 'hotbar_set', { slot: 0, entry: null });
  t.say(a, 'hotbar_set', { slot: 1, entry: { type: 'item', id: INV_ITEMS.draught } });
  await t.step();
  // The new window reads the bar only after what the old one is still storing.
  const joining = t.joining(alfa);
  await t.step(2);
  await saves.release();
  const b = await joining;
  if (!b) throw new Error('refused');
  // Stored for the old window, answered to the new one.
  const late = t.hold('hotbars.save', 'answer');
  t.say(a, 'hotbar_set', { slot: 3, entry: null });
  t.say(b, 'hotbar_set', { slot: 2, entry: null });
  await t.step(2);
  await late.release();
  await t.step(2);
  t.spoil('hotbars.save', { error: 'database unavailable' });
  t.say(b, 'hotbar_set', { slot: 0, entry: { type: 'skill', id: SKILL.bolt } });
  await t.step();
  t.say(b, 'hotbar_set', { slot: 11, entry: null });
  await t.step();
  await t.leave(b);
  await t.step(2);
  await t.join(alfa);
  await t.step(2);
});

scene(
  'new-skills',
  'come to a bar stored before them, at the join and with a level; one taken off stays off',
  async (t) => {
    const alfa = t.character('Alfa', { ...AT_PREY, xp: 99 });
    // As the server before R2.1 left it.
    const [strike, guard] = [SKILL.strike, SKILL.guard].map(
      (id) => ({ type: 'skill', id }) as const,
    );
    await t.hotbars.save(alfa.id, [strike!, null, guard!, null, null], 5);
    const saves = t.hold('hotbars.save');
    const a = await t.join(alfa);
    await t.step(3);
    await saves.release();
    await kill(t, a);
    await t.step(3);
    t.say(a, 'hotbar_set', { slot: 1, entry: null });
    // The fight is over: he really leaves and the bar is read again.
    await t.step(20);
    await t.leave(a);
    await t.step(2);
    await t.join(alfa);
    await t.step(3);
  },
  { deps: { content: withNewSkills(withQuickEnd(TRACE_CONTENT)) } },
);

scene(
  'moderation',
  'kick and ban, of a connected and of a dropped client; staff powers end with the role',
  async (t) => {
    const names = ['Alfa', 'Beta', 'Cyril', 'Dana'];
    const all = names.map((name, i) => t.character(name, { x: 50 + 2 * i, z: 40 }));
    const chief = t.character('Spravce', { x: 50, z: 44 });
    t.moderation.setRole(chief.accountId, 'admin');
    const staff = await t.join(chief);
    const links: Link[] = [];
    for (const character of all) links.push(await t.join(character));
    await t.step(3);
    const gm = async (payload: Parameters<typeof t.say<'gm_command'>>[2]) => {
      t.say(staff, 'gm_command', payload);
      await t.step(6);
    };
    await gm({ cmd: 'kick', target: 'Alfa' });
    await t.drop(links[1]!);
    await gm({ cmd: 'kick', target: 'Beta' });
    await t.reconnect(links[1]!);
    await gm({ cmd: 'ban', target: 'Cyril', days: 3, reason: 'zkouška' });
    await t.joining(all[2]!);
    await t.drop(links[3]!);
    await gm({ cmd: 'ban', target: 'Dana', days: null, reason: 'zkouška' });
    await t.reconnect(links[3]!);
    // Banned after the join and before the first step: the spawn itself has to notice.
    const eva = await t.join(t.character('Eva', { x: 60, z: 40 }));
    await gm({ cmd: 'ban', target: 'Eva', days: 1, reason: 'zkouška' });
    if (eva.socket.readyState === 1) throw new Error('Eva is still here');
    await gm({ cmd: 'super_mode', speed: true, health: true });
    await gm({ cmd: 'give', target: 'Spravce', itemId: INV_ITEMS.hide, qty: 3 });
    await gm({ cmd: 'teleport_to', target: 'Alfa' });
    await t.leave(staff);
    await t.step(2);
  },
);

scene(
  'bots',
  'the server sends its bots away: a connected, a dropped and a lingering one',
  async (t) => {
    const bots = ['Bot', 'Druhy', 'Treti'].map((name, i) =>
      t.character(name, i === 2 ? AT_DUMMY : { x: 50 + 2 * i, z: 40 }),
    );
    for (const bot of bots) {
      t.moderation.setBot(bot.accountId);
      t.bots.roster.push(bot.id);
    }
    const a = await t.join(t.character('Alfa', { x: 48, z: 40 }));
    await t.joining(bots[0]!, { bot: true });
    t.bots.want({ mode: 'life', count: 3, regions: [] });
    const links: Link[] = [];
    for (const bot of bots) links.push(await t.join(bot, { bot: true }));
    await t.step(3);
    t.say(a, 'move_to', { x: 46, z: 40, seq: 1 });
    t.say(links[2]!, 'attack', { entityId: t.mob(DUMMY.id), seq: 1 });
    await t.step(3);
    await t.leave(links[2]!);
    await t.drop(links[1]!);
    await t.step();
    t.note('nobody wants bots any more');
    t.bots.want({ mode: 'off', count: 0 });
    await t.step(12);
  },
);

scene(
  'refusals',
  'one step refuses something of every part of the room: their answers keep their order',
  async (t) => {
    const chief = t.character('Alfa', BETWEEN);
    t.moderation.setRole(chief.accountId, 'gm');
    const a = await t.join(chief);
    await t.step(3);
    const nothing = '00000009-0000-4000-8000-000000000000';
    // Backwards on purpose: the order of the answers has to be the room's, not the player's.
    t.say(a, 'quest_abandon', { questId: HUNT });
    t.say(a, 'npc_interact', { npcId: 'npc.nobody', seq: 1 });
    t.say(a, 'waystone_travel', { to: 'nowhere', seq: 2 });
    t.say(a, 'gm_command', { cmd: 'event_start', eventId: DRILL });
    t.say(a, 'loot_pickup', { lootId: 999, seq: 3 });
    t.say(a, 'item_use', { instanceId: nothing });
    t.say(a, 'skill_use', { skillId: SKILL.late, seq: 4 });
    t.say(a, 'attack', { entityId: 999, seq: 5 });
    t.say(a, 'move_to', { x: 99_999, z: 0, seq: 6 });
    await t.step(3);
    t.say(a, 'sit', { sit: true });
    await t.step();
    t.say(a, 'sit', { sit: true });
    t.say(a, 'move_to', { x: 50, z: 50, seq: 7 });
    t.say(a, 'nonsense' as 'stop', {});
    await t.step(3);
  },
);

scene(
  'polls',
  'autosave, sanctions and requests from the command line come by their own timers',
  async (t) => {
    const alfa = t.character('Alfa', BETWEEN);
    const chief = t.character('Spravce', { x: 50, z: 44 });
    t.moderation.setRole(chief.accountId, 'gm');
    const a = await t.join(alfa);
    await t.join(chief);
    await t.step(4);
    t.note('the command line: an invasion, one GM less, a ban');
    await t.events.enqueueRequest(
      { action: 'start', eventId: DRILL, requestedBy: 'operator' },
      new Date(),
    );
    t.moderation.setRole(chief.accountId, 'player');
    await t.step(12);
    await t.drop(a);
    t.moderation.setBannedUntil(alfa.accountId, new Date(Date.now() + 86_400_000));
    await t.step(12);
  },
  { deps: { autosaveIntervalS: 2, moderationPollIntervalS: 1, eventsPollIntervalS: 1 } },
);
