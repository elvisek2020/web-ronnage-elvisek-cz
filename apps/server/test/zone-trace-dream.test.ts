/**
 * V1 (docs/milestones/V1.md §5): the trace of the zone room, a fight that sleeps, its crusts, clods and floods (see zone-trace.test.ts). The
 * neighbour hears that somebody fights, and nothing of what lies on the ground.
 */
import type { EncounterStateMessage, GroundMarkMessage } from '@ronnage/protocol';
import { TEST_DREAM_ID, TEST_DREAM_SKILLS, TEST_DREAMER_ID } from '@ronnage/sim/testing';
import { type Link, scene, type Trace } from './support-trace';
import { FIRE, TRACE_CONTENT, withDream, withQuickEnd } from './support-trace-world';

const DREAM = { deps: { content: withDream(withQuickEnd(TRACE_CONTENT)) } };
const AT_FIRE = { x: FIRE.x + 1, z: FIRE.z };
const { glow, glowLong, path, sweep } = TEST_DREAM_SKILLS;

/** The last warning, crust or glow of this skill the client heard of. */
const lastOf = (link: Link, is: (mark: GroundMarkMessage) => boolean): GroundMarkMessage | null =>
  link.got
    .filter(({ type }) => type === 'ground_mark')
    .map(({ message }) => message as GroundMarkMessage)
    .findLast(is) ?? null;

async function untilMark(
  t: Trace,
  link: Link,
  is: (mark: GroundMarkMessage) => boolean,
): Promise<GroundMarkMessage> {
  const before = lastOf(link, is)?.id;
  for (let i = 0; i < 300; i++) {
    const mark = lastOf(link, is);
    if (mark && mark.id !== before) return mark;
    await t.step();
  }
  throw new Error('no such mark');
}
/** The warning of this skill, not what stays of it. */
const warns = (skillId: string) => (mark: GroundMarkMessage) =>
  mark.skillId === skillId && !mark.crust && !mark.hazard;

scene(
  'dream',
  'a fight that sleeps: nobody but the staff wakes it; blows leave crusts, a flood spares whoever stands on one, he hops through the long one, and whoever leaves ends it',
  async (t) => {
    const alfa = t.character('Alfa', AT_FIRE);
    const a = await t.join(alfa);
    const b = await t.join(t.character('Beta', { x: FIRE.x + 3, z: FIRE.z + 1 }));
    await t.step(2);
    t.say(a, 'encounter_start', { id: TEST_DREAM_ID });
    await t.step(12);
    t.moderation.setRole(alfa.accountId, 'gm');
    t.say(a, 'encounter_start', { id: TEST_DREAM_ID });
    await t.step(12);
    const dreamer = t.mob(TEST_DREAMER_ID);
    t.say(b, 'attack', { entityId: dreamer, seq: 1 });
    t.say(a, 'move_to', { x: FIRE.x + 5, z: FIRE.z, seq: 1 });
    // The first blow lies behind him; from far away he runs back to its crust, though a clod has fallen, too.
    const crust = await untilMark(t, a, (mark) => mark.crust !== undefined);
    t.say(a, 'move_to', { x: FIRE.x + 6, z: FIRE.z + 8, seq: 2 });
    await untilMark(t, a, warns(glow));
    t.say(a, 'move_to', { x: crust.x, z: crust.z, seq: 3 });
    await t.until(a, 'ground_mark_end', 60);
    await t.step(25);
    t.say(a, 'attack', { entityId: dreamer, seq: 4 });
    const phaseOf = () =>
      (a.got.findLast(({ type }) => type === 'encounter_state')?.message as EncounterStateMessage)
        .phase;
    for (let i = 0; phaseOf() < 2 && i < 200; i++) await t.step();
    t.say(a, 'stop', { seq: 5 });
    // A cone and a line leave theirs where he stood; he lets both strike beside him.
    await untilMark(t, a, warns(sweep));
    t.say(a, 'move_to', { x: FIRE.x - 4, z: FIRE.z - 4, seq: 6 });
    await untilMark(t, a, warns(path));
    t.say(a, 'move_to', { x: FIRE.x - 2, z: FIRE.z + 1, seq: 7 });
    await untilMark(t, a, warns(glowLong));
    const crusts = a.got
      .filter(({ type }) => type === 'ground_mark')
      .map(({ message }) => message as GroundMarkMessage)
      .filter((mark) => mark.crust);
    // On the last one that was struck, and when it cracks to the clod beside it, in time.
    const own = crusts.findLast((mark) => mark.skillId === path)!;
    t.say(a, 'move_to', { x: own.x, z: own.z, seq: 8 });
    await t.until(a, 'ground_mark_end', 60);
    await t.step(12);
    const clod = crusts.findLast((mark) => mark.crust?.clod)!;
    t.say(a, 'move_to', { x: clod.x, z: clod.z, seq: 9 });
    await t.step(15);
    // Out of the arena in the middle of the glow: nothing of it is left.
    t.say(a, 'move_to', { x: FIRE.x + 16, z: FIRE.z, seq: 10 });
    await t.step(50);
    t.say(b, 'encounter_start', { id: TEST_DREAM_ID });
    await t.step(2);
    await t.leave(a);
    await t.leave(b);
    await t.step(2);
  },
  DREAM,
);

scene(
  'dream-away',
  'a connection lost on the crust, and another window: whatever lies there is told again, melting crusts with what is left of them',
  async (t) => {
    const alfa = t.character('Alfa', AT_FIRE);
    t.moderation.setRole(alfa.accountId, 'admin');
    const a = await t.join(alfa);
    await t.step(2);
    t.say(a, 'encounter_start', { id: TEST_DREAM_ID });
    await t.step(12);
    t.say(a, 'move_to', { x: FIRE.x + 3, z: FIRE.z + 1, seq: 1 });
    await untilMark(t, a, warns(glow));
    // The flood goes with the connection, the crust stays.
    await t.step(5);
    await t.drop(a);
    await t.step(10);
    const back = await t.back(a);
    await t.step(3);
    t.say(back, 'move_to', { x: FIRE.x + 3, z: FIRE.z, seq: 2 });
    await untilMark(t, back, warns(glow));
    await t.until(back, 'ground_mark_end', 60);
    await t.step(5);
    const second = await t.join(alfa);
    await t.step(25);
    await t.leave(second);
    await t.step(25);
  },
  DREAM,
);
