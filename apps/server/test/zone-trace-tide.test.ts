/**
 * P1 (ADR 0095): the trace of the zone room, part 12: the sea that comes and goes (see zone-trace.test.ts). A gully 10 m wide runs through the
 * middle of the test world, its current begins 52 seconds after the water did.
 */
import { questDay } from '../src/characters/quest-day';
import { scene, WEDNESDAY_NOON } from './support-trace';
import {
  AT_HERBS,
  AT_LAMPS,
  BETWEEN,
  FINDS_AT,
  KEEPER,
  TRACE_CONTENT,
  withSea,
  withVisitors,
} from './support-trace-world';

const content = withSea(TRACE_CONTENT);
const { daily } = content.quests!.rules;
const { ebb, falling, flood, rising } = Object.values(content.zones)[0]!.tide!.phases_s;
const TIDE_MS = (ebb + rising + flood + falling) * 1000;
/** `s` seconds after the beginning of an ebb, around noon of the real day. */
const seaTime = (s: number): number => Math.ceil(WEDNESDAY_NOON / TIDE_MS) * TIDE_MS + s * 1000;
/** In the middle of the gully, two metres from its edge with the next step. */
const IN_THE_GULLY = { x: 50, z: 60 };

scene(
  'tide-water',
  'somebody stands in a gully when its current begins and steps out in time, comes back, is taken along and stops it by an own step; a friend on the shoal sees it',
  async (t) => {
    const a = await t.join(t.character('Alfa', IN_THE_GULLY));
    await t.join(t.character('Beta', { x: 58, z: 60 }));
    await t.step(25);
    t.say(a, 'move_to', { x: 57, z: 60, seq: 1 });
    await t.step(25);
    t.say(a, 'move_to', { ...IN_THE_GULLY, seq: 2 });
    await t.step(80);
    t.say(a, 'move_to', { x: 57, z: 50, seq: 3 });
    await t.step(15);
  },
  { startMs: seaTime(ebb + 51), deps: { content } },
);

scene(
  'tide-find',
  'the find of the day over the change of the day: dug out, stored and told; refused after that; the next one at four in the morning, and a page that comes later knows both',
  async (t) => {
    const alfa = t.character('Alfa', FINDS_AT);
    const a = await t.join(alfa);
    await t.step(3);
    t.say(a, 'quest_use', { objectId: 'tide_find' });
    await t.step(35);
    t.say(a, 'quest_use', { objectId: 'tide_find' });
    // Six seconds to four.
    await t.step(40);
    t.say(a, 'quest_use', { objectId: 'tide_find' });
    await t.step(35);
    await t.leave(a);
    await t.step(2);
    await t.join(alfa);
    await t.step(3);
  },
  { startMs: questDay(WEDNESDAY_NOON, daily).endsAtMs - 6_000, deps: { content } },
);

const visitors = withVisitors(content);

scene(
  'tide-visitor',
  'the flood begins and somebody big stands there; a helper without a quest lights both lamps beside him and they burn out again; a page that comes in between knows which one burns',
  async (t) => {
    const a = await t.join(t.character('Alfa', AT_LAMPS));
    await t.step(20);
    t.say(a, 'quest_use', { objectId: 'trace_lamps' });
    await t.step(12);
    t.say(a, 'quest_use', { objectId: 'trace_lamps' });
    await t.step(12);
    await t.join(t.character('Beta', { x: 72, z: 72 }));
    await t.step(45);
  },
  { startMs: seaTime(ebb + rising - 1), deps: { content: visitors } },
);

scene(
  'tide-visitor-leaves',
  'the zone starts in the middle of his time and he is there at once; with the ebb he is gone',
  async (t) => {
    await t.join(t.character('Alfa', AT_LAMPS));
    await t.step(30);
  },
  { startMs: seaTime(ebb + rising + flood + falling - 1), deps: { content: visitors } },
);

scene(
  'tide-oyster',
  'what opens only under water: refused on the sand, open as soon as the water stands over it, shut under the hands when it goes',
  async (t) => {
    const a = await t.join(t.character('Alfa', BETWEEN));
    await t.step(3);
    t.say(a, 'npc_interact', { npcId: KEEPER, seq: 1 });
    await t.step(4);
    t.say(a, 'quest_accept', { npcId: KEEPER, questId: 'quest.test_herbs' });
    await t.step(2);
    t.say(a, 'npc_close', {});
    t.say(a, 'move_to', { ...AT_HERBS, seq: 2 });
    await t.step(32);
    t.say(a, 'quest_use', { objectId: 'test_herb' });
    await t.step(70);
    t.say(a, 'quest_use', { objectId: 'test_herb' });
    await t.step(25);
  },
  { startMs: seaTime(ebb + 90), deps: { content: visitors } },
);

scene(
  'tide-oyster-shuts',
  'the water leaves the place somebody works at: the channel ends without a piece',
  async (t) => {
    const a = await t.join(t.character('Alfa', BETWEEN));
    await t.step(3);
    t.say(a, 'npc_interact', { npcId: KEEPER, seq: 1 });
    await t.step(4);
    t.say(a, 'quest_accept', { npcId: KEEPER, questId: 'quest.test_herbs' });
    await t.step(2);
    t.say(a, 'move_to', { ...AT_HERBS, seq: 2 });
    await t.step(32);
    t.say(a, 'quest_use', { objectId: 'test_herb' });
    await t.step(30);
  },
  // The water stands over the herbs until 80 s into the falling sea.
  { startMs: seaTime(ebb + rising + flood + 75.5), deps: { content: visitors } },
);
