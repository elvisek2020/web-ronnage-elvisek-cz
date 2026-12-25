/**
 * M6.5 (ADR 0085): the trace of the zone room, part 6: somebody who walks (see zone-trace.test.ts). The carter of the
 * test content leaves (20, 80) ten seconds after midnight of the game day and is at (80, 80) half a minute later.
 */
import { TEST_WALK_PLAN, TEST_WALKER_ID as CARTER } from '@ronnage/sim/testing';
import { scene, WEDNESDAY_NOON } from './support-trace';
import { TRACE_CONTENT, withCarter } from './support-trace-world';

const { cycle_ms: DAY_MS } = TEST_WALK_PLAN;
/** `s` seconds after a midnight of the game, around noon of the real day. */
const gameTime = (s: number): number => Math.ceil(WEDNESDAY_NOON / DAY_MS) * DAY_MS + s * 1000;
const options = (s: number) => ({
  startMs: gameTime(s),
  deps: { content: withCarter(TRACE_CONTENT) },
});
/** Beside the road, a metre or two from where she is after a few steps. */
const BESIDE = { x: 40, z: 82 };

scene(
  'walkers',
  'a carter on the road: everybody hears that she stands, since when, and that she goes on; clicks in a row are told once a second',
  async (t) => {
    const a = await t.join(t.character('Alfa', BESIDE));
    const b = await t.join(t.character('Beta', { x: 20, z: 20 }));
    await t.step(3);
    t.say(a, 'npc_interact', { npcId: CARTER, seq: 1 });
    await t.step(2);
    t.say(a, 'npc_choose', { npcId: CARTER, node: 'road', option: 'shop' });
    await t.step(3);
    t.say(a, 'npc_close', {});
    await t.step(8);
    t.say(a, 'npc_interact', { npcId: CARTER, seq: 2 });
    await t.step(12);
    await t.leave(b);
    t.say(a, 'npc_close', {});
    await t.step(3);
  },
  options(19.7),
);

scene(
  'walkers-connection',
  'the talk of a dropped client holds her until it is back; a takeover and maintenance let her go; each new page is told',
  async (t) => {
    const alfa = t.character('Alfa', BESIDE);
    const a = await t.join(alfa);
    await t.step(3);
    t.say(a, 'npc_interact', { npcId: CARTER, seq: 1 });
    await t.step(2);
    await t.drop(a);
    await t.step(15);
    const back = await t.back(a);
    await t.step(2);
    t.say(back, 'npc_interact', { npcId: CARTER, seq: 2 });
    await t.step(12);
    await t.join(alfa);
    await t.step(3);
    t.announce(500);
    await t.step(10);
  },
  options(19.7),
);

scene(
  'walkers-clock',
  'the ticks fell behind the real time: within a second the clock is set again, it glides or jumps and everybody hears of it',
  async (t) => {
    await t.join(t.character('Alfa', { x: 20, z: 20 }));
    await t.step(3);
    // A step that took a second too long, one of ten.
    t.setTime(gameTime(400) + 1000);
    await t.step(620);
    t.setTime(gameTime(400) + 80_000);
    await t.step(610);
  },
  options(400),
);
