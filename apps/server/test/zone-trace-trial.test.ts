/**
 * HN, PV1 (ADR 0103, docs/milestones/HN-PV1.md): the trace of the zone room, a fight that sleeps with a skin, a silence, ropes, marks out of the walls and
 * counted draughts (see zone-trace.test.ts). The neighbour hears that somebody fights and nothing else.
 */
import type { EncounterNews, EncounterStateMessage } from '@ronnage/protocol';
import { EncounterRun } from '@ronnage/sim';
import { TEST_LISTENER_ID, TEST_ROPES, TEST_TRIAL_ID } from '@ronnage/sim/testing';
import { expect, it } from 'vitest';
import { type Link, scene, Trace } from './support-trace';
import { FIRE, TRACE_CONTENT, withQuickEnd, withTrial } from './support-trace-world';

const TRIAL = { deps: { content: withTrial(withQuickEnd(TRACE_CONTENT)) } };
const AT_FIRE = { x: FIRE.x + 1, z: FIRE.z };
const ROPE = { x: FIRE.x + 6, z: FIRE.z + 4 };

/** Until the client hears this once more. */
async function untilNews(t: Trace, link: Link, news: EncounterNews): Promise<void> {
  const count = () =>
    link.got.filter(
      ({ type, message }) =>
        type === 'encounter_state' && (message as EncounterStateMessage).news === news,
    ).length;
  const before = count();
  for (let i = 0; i < 300; i++) {
    if (count() > before) return;
    await t.step();
  }
  throw new Error(`never heard ${news}`);
}

scene(
  'trial',
  'a fight with every rule of the trials: quiet and loud, a pull that a step breaks and one that lands, marks out of the walls, and he falls',
  async (t) => {
    const alfa = t.character('Alfa', AT_FIRE);
    t.moderation.setRole(alfa.accountId, 'gm');
    const a = await t.join(alfa);
    const b = await t.join(t.character('Beta', { x: FIRE.x + 3, z: FIRE.z + 1 }));
    await t.step(2);
    t.say(a, 'quest_use', { objectId: TEST_ROPES.east });
    t.say(b, 'encounter_start', { id: TEST_TRIAL_ID });
    t.say(a, 'encounter_start', { id: TEST_TRIAL_ID });
    await t.step(12);
    t.say(a, 'attack', { entityId: t.mob(TEST_LISTENER_ID), seq: 1 });
    // Quiet: the attack rests by itself.
    await untilNews(t, a, 'quiet');
    await t.step(5);
    // Loud: a click in the middle of it.
    await untilNews(t, a, 'fades');
    await t.step(16);
    t.say(a, 'move_to', { x: ROPE.x, z: ROPE.z, seq: 2 });
    await untilNews(t, a, 'wave');
    await t.step(8);
    // A step breaks the first pull, the second one lands.
    t.say(a, 'quest_use', { objectId: TEST_ROPES.east });
    await t.step(4);
    t.say(a, 'move_to', { x: ROPE.x - 0.5, z: ROPE.z, seq: 3 });
    await t.step(6);
    // The attack goes on under the number of the pull.
    t.say(a, 'quest_use', { objectId: TEST_ROPES.east, seq: 4 });
    await untilNews(t, a, 'pulled');
    await t.step(10);
    t.say(a, 'quest_use', { objectId: TEST_ROPES.east });
    for (let i = 0; a.got.every(({ message }) => !isOver(message)) && i < 400; i++) await t.step();
    await t.step(3);
    await t.leave(a);
    await t.leave(b);
    await t.step(2);
  },
  TRIAL,
);

const isOver = (message: unknown): boolean =>
  (message as EncounterStateMessage | null)?.result !== undefined;

scene(
  'trial-away',
  'a connection lost in the silence and another window: no silence waits, the state is told again with everything it has',
  async (t) => {
    const alfa = t.character('Alfa', AT_FIRE);
    t.moderation.setRole(alfa.accountId, 'admin');
    const a = await t.join(alfa);
    await t.step(2);
    t.say(a, 'encounter_start', { id: TEST_TRIAL_ID });
    await t.step(12);
    t.say(a, 'attack', { entityId: t.mob(TEST_LISTENER_ID), seq: 1 });
    await untilNews(t, a, 'fades');
    await t.step(14);
    await t.drop(a);
    await t.step(10);
    const back = await t.back(a);
    await untilNews(t, back, 'fades');
    await t.step(3);
    const second = await t.join(alfa);
    await t.step(30);
    await t.leave(second);
    await t.step(25);
  },
  TRIAL,
);

it('after a takeover the attack that goes on walks under a number of the new page, never of the old one', async () => {
  const t = new Trace(TRIAL);
  await t.open();
  try {
    const alfa = t.character('Alfa', AT_FIRE);
    t.moderation.setRole(alfa.accountId, 'gm');
    const old = await t.join(alfa);
    await t.step(2);
    t.say(old, 'encounter_start', { id: TEST_TRIAL_ID });
    await t.step(12);
    const { world } = t.sim;
    const mob = t.mob(TEST_LISTENER_ID);
    const calm = { specialAtMs: Infinity, moveAtMs: Infinity };
    world.add(mob, EncounterRun, { ...world.require(mob, EncounterRun), ...calm });
    t.say(old, 'attack', { entityId: mob, seq: 400 });
    await t.step(3);
    t.say(old, 'move_to', { ...ROPE, seq: 401 });
    await t.step(10);
    const page = await t.join(alfa);
    await t.step(5);
    t.say(page, 'attack', { entityId: mob, seq: 1 });
    await t.step(3);
    t.say(page, 'move_to', { ...ROPE, seq: 2 });
    await t.step(20);
    // Refused: its number is used up all the same.
    t.say(page, 'move_to', { x: -50, z: -50, seq: 3 });
    await t.step(2);
    const from = page.got.length;
    t.say(page, 'quest_use', { objectId: TEST_ROPES.east, seq: 4 });
    await t.step(25);
    const paths = page.got.slice(from).filter(({ type }) => type === 'path');
    expect(paths.length).toBeGreaterThan(0);
    for (const { message } of paths) expect(message).toMatchObject({ seq: 4 });
  } finally {
    await t.close();
  }
});
