/**
 * R2.4 (docs/milestones/R2.md): the trace of the zone room, portals and private fights (see zone-trace.test.ts). What a second client gets
 * is the point of both scenes: hardly anything.
 */
import {
  TEST_ENCOUNTER_ID,
  TEST_ENCOUNTER_QUEST_ID,
  TEST_GUARDIAN_ID,
  TEST_PORTAL_DOWN,
  TEST_PORTAL_UP,
} from '@ronnage/sim/testing';
import { scene } from './support-trace';
import {
  FIRE,
  PORTAL_HIGH,
  PORTAL_LOW,
  TRACE_CONTENT,
  withQuickEnd,
  withSummit,
} from './support-trace-world';

const SUMMIT = { deps: { content: withSummit(withQuickEnd(TRACE_CONTENT)) } };
const AT_FIRE = { x: FIRE.x + 1, z: FIRE.z };

scene(
  'summit',
  'a locked portal, the way up, a fight nobody else sees, won in all its phases, and down again',
  async (t) => {
    const alfa = t.character('Alfa', PORTAL_LOW);
    const a = await t.join(alfa);
    await t.step(2);
    t.say(a, 'portal_use', { portalId: 'nowhere', seq: 1 });
    t.say(a, 'encounter_start', { id: 'encounter.nobody' });
    await t.step(11);
    t.say(a, 'portal_use', { portalId: TEST_PORTAL_UP, seq: 2 });
    t.say(a, 'encounter_start', { id: TEST_ENCOUNTER_ID });
    await t.step(11);
    t.say(a, 'portal_use', { portalId: 'Up' });
    await t.leave(a);
    await t.step(2);

    // With the quest the way is open.
    await t.does(alfa, TEST_ENCOUNTER_QUEST_ID);
    const b = await t.join(t.character('Beta', { x: FIRE.x + 3, z: FIRE.z + 1 }));
    const c = await t.join(alfa);
    await t.step(2);
    t.say(c, 'portal_use', { portalId: TEST_PORTAL_UP, seq: 3 });
    await t.step(12);
    t.say(c, 'move_to', { ...AT_FIRE, seq: 4 });
    await t.step(30);
    t.say(c, 'encounter_start', { id: TEST_ENCOUNTER_ID });
    await t.step(12);
    const guardian = t.mob(TEST_GUARDIAN_ID);
    t.say(b, 'attack', { entityId: guardian, seq: 1 });
    t.say(c, 'attack', { entityId: guardian, seq: 5 });
    await t.until(c, 'quest_update', 250);
    await t.step(3);
    t.say(c, 'encounter_start', { id: TEST_ENCOUNTER_ID });
    t.say(c, 'move_to', { x: PORTAL_HIGH.x + 1, z: PORTAL_HIGH.z - 1, seq: 6 });
    await t.step(50);
    t.say(c, 'portal_use', { portalId: TEST_PORTAL_DOWN, seq: 7 });
    await t.step(3);
    t.say(c, 'stop', { seq: 8 });
    await t.step(11);
    t.say(c, 'portal_use', { portalId: TEST_PORTAL_DOWN, seq: 9 });
    await t.step(12);
    await t.leave(c);
    await t.leave(b);
    await t.step(2);
  },
  SUMMIT,
);

scene(
  'summit-away',
  'a lost connection: he waits and goes on; another page takes the fight over; whoever leaves ends it',
  async (t) => {
    const alfa = t.character('Alfa', AT_FIRE);
    await t.does(alfa, TEST_ENCOUNTER_QUEST_ID);
    const beta = t.character('Beta', { x: FIRE.x + 3, z: FIRE.z + 1 });
    const a = await t.join(alfa);
    const b = await t.join(beta);
    await t.step(2);
    t.say(a, 'encounter_start', { id: TEST_ENCOUNTER_ID });
    await t.step(14);
    await t.drop(a);
    await t.step(15);
    await t.back(a);
    await t.step(5);
    const second = await t.join(alfa);
    await t.step(5);
    // The other one comes back in the middle of it and hears again who fights.
    await t.drop(b);
    await t.step(2);
    await t.back(b);
    await t.step(3);
    t.say(second, 'attack', { entityId: t.mob(TEST_GUARDIAN_ID), seq: 1 });
    await t.step(5);
    await t.leave(second);
    await t.step(25);
  },
  SUMMIT,
);
