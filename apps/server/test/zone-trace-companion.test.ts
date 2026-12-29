/**
 * D2 (ADR 0100): the companion in the trace of the zone room. Asleep nobody is told anything of its own accord; whoever whistles all the same learns that nobody comes. Awake
 * his friend hears of him, and Beta beside them of nothing.
 */
import { COMPANION_ORDERS } from '@ronnage/protocol';
import { TEST_COMPANION_QUEST_ID, TEST_FOOD_RULES } from '@ronnage/sim/testing';
import { scene } from './support-trace';
import { SKILL } from './support-skills';
import {
  AT_BRUTE,
  AT_DUMMY,
  AT_STONE,
  BETWEEN,
  BRUTE,
  DUMMY,
  PREY,
  TRACE_CONTENT,
  withBrute,
  withCompanion,
} from './support-trace-world';

scene(
  'companion-asleep',
  'every order is answered with „unavailable“ to who gave it; Beta beside him hears nothing',
  async (t) => {
    const a = await t.join(t.character('Alfa', BETWEEN));
    await t.join(t.character('Beta', { x: 58, z: 51 }));
    await t.step(3);
    for (const order of COMPANION_ORDERS) {
      t.say(a, 'companion', { do: order });
      // One a second.
      await t.step(11);
    }
  },
);

const AWAKE = { deps: { content: withCompanion(TRACE_CONTENT) } };

scene(
  'companion',
  'refused without the quest; whistled for he comes, runs along, waits, stays out of the hollow, goes home; one is out at a time',
  async (t) => {
    const alfa = t.character('Alfa', BETWEEN);
    const beta = t.character('Beta', { x: 58, z: 51 });
    const gamma = t.character('Gamma', { x: 56, z: 51 });
    t.did(alfa, TEST_COMPANION_QUEST_ID);
    t.did(beta, TEST_COMPANION_QUEST_ID);
    const a = await t.join(alfa);
    const b = await t.join(beta);
    const c = await t.join(gamma);
    await t.step(3);
    t.say(c, 'companion', { do: 'whistle' });
    t.say(a, 'companion', { do: 'wait' });
    await t.step(11);
    t.say(a, 'companion', { do: 'whistle' });
    await t.step(1);
    t.say(b, 'companion', { do: 'whistle' });
    await t.step(35);
    t.say(a, 'companion', { do: 'come' });
    t.say(a, 'move_to', { x: 47, z: 60, seq: 1 });
    await t.step(35);
    t.say(a, 'companion', { do: 'wait' });
    t.say(a, 'move_to', { x: 44, z: 66, seq: 2 });
    await t.step(20);
    t.say(a, 'companion', { do: 'come' });
    // Into the hollow and out again.
    t.say(a, 'move_to', { x: 34, z: 72, seq: 3 });
    await t.step(35);
    t.say(a, 'move_to', { x: 50, z: 66, seq: 4 });
    await t.step(45);
    t.say(a, 'companion', { do: 'home' });
    await t.step(2);
    t.say(b, 'companion', { do: 'whistle' });
    await t.step(2);
    await t.leave(b);
    await t.step(2);
  },
  AWAKE,
);

scene(
  'companion-pebble',
  'one pebble at the brute when his friend is in trouble: Beta, who watches the brute, learns nothing',
  async (t) => {
    const alfa = t.character('Alfa', { x: AT_BRUTE.x, z: AT_BRUTE.z + 6, hp: 30 });
    t.did(alfa, TEST_COMPANION_QUEST_ID);
    const a = await t.join(alfa);
    const b = await t.join(t.character('Beta', { x: 27, z: 50 }));
    await t.step(3);
    t.say(a, 'companion', { do: 'whistle' });
    await t.step(30);
    const brute = t.mob(BRUTE.id);
    t.say(a, 'target', { entityId: brute });
    t.say(b, 'target', { entityId: brute });
    t.say(a, 'move_to', { x: AT_BRUTE.x, z: AT_BRUTE.z + 1, seq: 1 });
    await t.until(a, 'companion_pebble', 60);
    await t.step(20);
  },
  { deps: { content: withCompanion(withBrute(TRACE_CONTENT)) } },
);

scene(
  'companion-food',
  'K1: a friend in trouble who strikes back gets a loaf, then a bun: only he hears of it, Beta, who watches both, sees his health go up',
  async (t) => {
    const alfa = t.character('Alfa', { x: AT_BRUTE.x, z: AT_BRUTE.z + 6, hp: 30 });
    t.did(alfa, TEST_COMPANION_QUEST_ID);
    const a = await t.join(alfa);
    const b = await t.join(t.character('Beta', { x: 27, z: 50 }));
    await t.step(3);
    t.say(a, 'companion', { do: 'whistle' });
    await t.step(30);
    const brute = t.mob(BRUTE.id);
    t.say(b, 'target', { entityId: brute });
    t.say(a, 'attack', { entityId: brute, seq: 1 });
    await t.until(a, 'companion_food', 60);
    await t.step(105);
  },
  { deps: { content: withCompanion(withBrute(TRACE_CONTENT), { food: TEST_FOOD_RULES }) } },
);

scene(
  'companion-away',
  'a lost connection: he stands still and is told anew; another page takes over; gone with his friend, at home for the next join; lost in the step of the whistle he waits too',
  async (t) => {
    const alfa = t.character('Alfa', AT_STONE);
    t.did(alfa, TEST_COMPANION_QUEST_ID);
    const a = await t.join(alfa);
    await t.step(3);
    t.say(a, 'companion', { do: 'whistle' });
    await t.step(25);
    t.say(a, 'move_to', { x: 60, z: 34, seq: 1 });
    await t.step(3);
    await t.drop(a);
    await t.step(15);
    await t.back(a);
    await t.step(15);
    const second = await t.join(alfa);
    await t.step(3);
    t.say(second, 'companion', { do: 'come' });
    await t.step(2);
    await t.leave(second);
    await t.step(3);
    const third = await t.join(alfa);
    await t.step(3);
    t.say(third, 'companion', { do: 'home' });
    await t.step(11);
    // Nobody is there any more when he hears it.
    t.say(third, 'companion', { do: 'whistle' });
    await t.drop(third);
    await t.step(12);
    await t.back(third);
    await t.step(4);
  },
  AWAKE,
);

scene(
  'companion-brings',
  'prey falls eight metres away: he fetches what is too far for his friend, straight into the bag of the friend; Beta sees the drop go',
  async (t) => {
    const alfa = t.character('Alfa', { x: 50, z: 72 });
    t.did(alfa, TEST_COMPANION_QUEST_ID);
    const a = await t.join(alfa);
    await t.join(t.character('Beta', { x: 60, z: 78 }));
    await t.step(3);
    t.say(a, 'companion', { do: 'whistle' });
    await t.step(40);
    t.say(a, 'skill_use', { skillId: SKILL.bolt, targetId: t.mob(PREY.id), seq: 1 });
    await t.step(12);
    await t.step(25);
  },
  // One bolt is enough, or the prey would come to him.
  {
    deps: {
      content: withCompanion({
        ...TRACE_CONTENT,
        mobs: { ...TRACE_CONTENT.mobs, [PREY.id]: { ...PREY, stats: { ...PREY.stats, hp: 15 } } },
      }),
    },
  },
);

scene(
  'companion-ends',
  'a stone into the hollow: he stays out and is not to be seen; his friend leaves in a fight and lingers: gone at once; the zone closes: gone before anybody else',
  async (t) => {
    const alfa = t.character('Alfa', AT_STONE);
    const beta = t.character('Beta', { x: AT_DUMMY.x, z: AT_DUMMY.z });
    t.did(alfa, TEST_COMPANION_QUEST_ID);
    t.did(beta, TEST_COMPANION_QUEST_ID);
    await t.discoveries.add(alfa.id, alfa.zoneId, [{ kind: 'waystone', refId: 'far' }]);
    const b = await t.join(beta);
    await t.step(3);
    t.say(b, 'companion', { do: 'whistle' });
    await t.step(12);
    t.say(b, 'attack', { entityId: t.mob(DUMMY.id), seq: 1 });
    await t.step(8);
    await t.leave(b);
    await t.step(2);
    const a = await t.join(alfa);
    await t.step(3);
    t.say(a, 'companion', { do: 'whistle' });
    await t.step(12);
    t.say(a, 'waystone_travel', { to: 'far', seq: 1 });
    await t.step(35);
    t.announce(200);
    await t.step(6);
  },
  AWAKE,
);
