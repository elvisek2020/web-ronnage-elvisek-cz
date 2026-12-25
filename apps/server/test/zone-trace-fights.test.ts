/**
 * M4.20: the trace of the zone room, part 6: what the release 20261224.1900 added under the rebuild (see
 * zone-trace.test.ts). When a fight is over, for whoever stays and for whoever leaves, and what the lobby learns
 * about the character played last.
 */
import { type Link, scene, type Trace } from './support-trace';
import {
  AT_BRUTE,
  AT_DUMMY,
  AT_PREY,
  BETWEEN,
  BRUTE,
  CHANTER,
  DUEL_SKILLS,
  DUMMY,
  PREY,
  RAIDER,
  TRACE_CONTENT,
  withBrute,
  withChanter,
  withPreyAt,
  withQuickEnd,
} from './support-trace-world';
import { SKILL } from './support-skills';

const QUICK = { deps: { content: withQuickEnd(TRACE_CONTENT) } };
/** A prey one step from the dummy: both are in reach. */
const BESIDE_DUMMY = {
  deps: { content: withQuickEnd(withPreyAt(TRACE_CONTENT, { x: 80, z: 61 })) },
};

async function kill(t: Trace, link: Link, nth = 0): Promise<void> {
  t.say(link, 'attack', { entityId: t.mob(PREY.id, nth), seq: 90 });
  await t.until(link, 'xp_gain');
}

scene(
  'fight-over-kill',
  'after a kill the character may sit and run 1.5 s later, and whoever leaves is gone as soon',
  async (t) => {
    const a = await t.join(t.character('Alfa', { ...AT_PREY, level: 5 }));
    const b = await t.join(t.character('Beta', { x: 46, z: 80, level: 5 }));
    await t.step(3);
    t.say(a, 'set_run', { run: true });
    await kill(t, a);
    t.say(a, 'sit', { sit: true });
    await t.step(12);
    t.say(a, 'sit', { sit: true });
    await t.step(4);
    t.say(a, 'sit', { sit: true });
    await t.step(3);
    // The next prey, and this time the player leaves right after the blow; the other one waits first.
    await t.step(30);
    t.say(a, 'sit', { sit: false });
    await t.step(2);
    await t.leave(b);
    await t.step(2);
    await kill(t, a);
    await t.leave(a);
    await t.step(20);
  },
  { deps: { content: withQuickEnd(withPreyAt(TRACE_CONTENT, { x: 50, z: 76 })) } },
);

scene(
  'fight-over-later',
  'whoever leaves two seconds after the kill does not linger at all',
  async (t) => {
    const a = await t.join(t.character('Alfa', { ...AT_PREY, level: 5 }));
    await t.step(3);
    await kill(t, a);
    await t.step(20);
    await t.leave(a);
    await t.step(3);
  },
  QUICK,
);

scene(
  'fight-goes-on',
  'one creature is dead, another one still attacks: no sitting and no running, and whoever leaves stays',
  async (t) => {
    const a = await t.join(t.character('Alfa', { ...AT_DUMMY, level: 5 }));
    await t.step(3);
    t.say(a, 'set_run', { run: true });
    t.say(a, 'attack', { entityId: t.mob(DUMMY.id), seq: 1 });
    await t.until(a, 'combat_events');
    await kill(t, a, 1);
    await t.step(20);
    t.say(a, 'sit', { sit: true });
    await t.step(25);
    t.say(a, 'sit', { sit: true });
    await t.step(2);
    await t.leave(a);
    await t.step(40);
  },
  BESIDE_DUMMY,
);

scene(
  'fight-attacked',
  'a creature nobody has hurt strikes every two seconds: between its blows the fight is not over either',
  async (t) => {
    const a = await t.join(t.character('Alfa', { ...AT_PREY, level: 5 }));
    await t.until(a, 'combat_events');
    for (let i = 0; i < 9; i++) {
      t.say(a, 'sit', { sit: true });
      await t.step(5);
    }
    await t.leave(a);
    await t.step(25);
  },
  { deps: { content: withQuickEnd(withPreyAt(TRACE_CONTENT, { x: 53, z: 78 }, RAIDER.id)) } },
);

scene(
  'fight-wounded',
  'away from a wounded creature the old times count: a skill, a walk, sitting only after eight seconds, leaving before',
  async (t) => {
    const alfa = t.character('Alfa', { ...AT_DUMMY, level: 5 });
    const beta = t.character('Beta', { x: 80, z: 58, level: 5 });
    const a = await t.join(alfa);
    const b = await t.join(beta);
    await t.step(3);
    for (const link of [a, b]) {
      t.say(link, 'skill_use', { skillId: SKILL.bolt, targetId: t.mob(DUMMY.id), seq: 1 });
    }
    await t.step(14);
    t.say(a, 'move_to', { x: 50, z: 60, seq: 2 });
    t.say(b, 'move_to', { x: 50, z: 58, seq: 2 });
    await t.step(45);
    t.say(a, 'sit', { sit: true });
    await t.step(5);
    await t.leave(b);
    await t.step(45);
    t.say(a, 'sit', { sit: true });
    await t.step(3);
  },
  QUICK,
);

scene(
  'played-last',
  'the lobby: since when the zone has a character, through a drop, a takeover and a fight, then its last save',
  async (t) => {
    const alfa = t.character('Alfa', BETWEEN);
    const beta = t.character('Beta', { ...AT_PREY, level: 5, accountId: alfa.accountId });
    await t.lobby(alfa);
    const a = await t.join(alfa);
    await t.lobby(alfa);
    await t.step(12);
    await t.autosave();
    await t.lobby(alfa);
    await t.drop(a);
    await t.step(5);
    await t.lobby(alfa);
    const back = await t.back(a);
    await t.step(5);
    await t.lobby(alfa);
    // Another window takes it over: from now on its time counts.
    const again = await t.join(alfa);
    await t.step(3);
    await t.lobby(alfa);
    await t.leave(again);
    await t.step(3);
    await t.lobby(alfa);
    if (back.socket.readyState === 1) throw new Error('the first window is still here');
    // Beta leaves in the middle of a fight: it still stands there, nobody plays it.
    const b = await t.join(beta);
    await t.step(3);
    await t.lobby(alfa);
    await kill(t, b);
    await t.leave(b);
    await t.step(3);
    await t.lobby(alfa);
    await t.step(20);
    await t.lobby(alfa);
  },
  QUICK,
);

const ARENA = { deps: { content: withBrute(TRACE_CONTENT) } };

scene(
  'marks',
  'a blow announced on the ground: seen by whoever is there or comes, left by one, taken by the other, then its place burns; the next one ends with its creature',
  async (t) => {
    const a = await t.join(t.character('Alfa', AT_BRUTE));
    const beta = t.character('Beta', { x: 20, z: 47 });
    t.moderation.setRole(beta.accountId, 'gm');
    const b = await t.join(beta);
    // Out of sight for the whole scene.
    await t.join(t.character('Dana', AT_DUMMY));
    await t.step(2);
    // Whoever has moved a step is no arrival any more.
    t.say(a, 'move_to', { x: 20.8, z: 52, seq: 1 });
    t.say(b, 'move_to', { x: 20, z: 48, seq: 1 });
    await t.until(a, 'ground_mark');
    await t.step(8);
    t.say(b, 'move_to', { x: 16.5, z: 48.5, seq: 2 });
    await t.join(t.character('Cyril', { x: 24, z: 60 }));
    await t.until(a, 'ground_mark_end', 12);
    t.say(a, 'move_to', { x: 18, z: 52.5, seq: 2 });
    await t.step(12);
    await t.until(a, 'ground_mark', 60);
    await t.step(3);
    // One blow of a tester breaks the cast.
    t.say(b, 'gm_command', { cmd: 'super_mode', oneHit: true });
    t.say(b, 'attack', { entityId: t.mob(BRUTE.id), seq: 3 });
    await t.until(b, 'ground_mark_end', 12);
    await t.step(2);
  },
  ARENA,
);

scene(
  'marks-connection',
  'a dropped client is not hit and hears of the mark again when it is back, so does another window',
  async (t) => {
    const alfa = t.character('Alfa', AT_BRUTE);
    const a = await t.join(alfa);
    await t.step(2);
    t.say(a, 'move_to', { x: 20.8, z: 52, seq: 1 });
    await t.until(a, 'ground_mark');
    await t.step(3);
    await t.drop(a);
    await t.step(4);
    await t.back(a);
    await t.step(3);
    await t.join(alfa);
    await t.step(12);
  },
  ARENA,
);

scene(
  'fight-skills',
  'a spell broken by a blow and its creature staggered, a shield that takes blows over a dropped connection, a trap that holds and one nobody entered',
  async (t) => {
    const a = await t.join(t.character('Alfa', AT_BRUTE));
    // Sees the marks, the spell and the blows, never the shield.
    await t.join(t.character('Beta', { x: 20, z: 60 }));
    await t.until(a, 'combat_events');
    const chanter = t.mob(CHANTER.id);
    t.say(a, 'target', { entityId: chanter });
    await t.step(6);
    t.say(a, 'skill_use', { skillId: DUEL_SKILLS.slam, targetId: chanter, seq: 1 });
    await t.step(12);
    t.say(a, 'skill_use', { skillId: DUEL_SKILLS.stance });
    await t.until(a, 'shield_state');
    await t.step(12);
    await t.drop(a);
    await t.step(3);
    const back = await t.back(a);
    await t.step(12);
    t.say(back, 'skill_use', { skillId: DUEL_SKILLS.snare });
    await t.until(back, 'ground_mark_end', 12);
    await t.step(3);
    t.say(back, 'move_to', { x: 40, z: 60, seq: 2 });
    await t.step(30);
    t.say(back, 'skill_use', { skillId: DUEL_SKILLS.snare });
    await t.step(20);
  },
  { deps: { content: withChanter(TRACE_CONTENT) } },
);
