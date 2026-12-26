/**
 * R2.3: the trace of the zone room, part 11: a chain of events (docs/modules/events.md, "Řetěz"). A step begins because somebody is
 * there, a fire is put out with the message of quest objects, the row of the chain is written before the reward, and a second
 * room goes on from that row.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  TEST_CHAIN_FIRE,
  TEST_CHAIN_ID,
  TEST_KEEPER_ID,
  testChainPlaces,
  withTestChain,
} from '@ronnage/sim/testing';
import { scene, WEDNESDAY_NOON } from './support-trace';
import { BETWEEN, TRACE_CONTENT, TRACE_ZONE_ID } from './support-trace-world';

const ORIGIN = { origin: { x: 50, z: 66 } };
const PLACES = testChainPlaces(ORIGIN);
const CONTRACT = 'contract.trace_fire';

/** One fire, nobody guards it for long: every line is about the chain and not about a fight. */
function withFire(content: ContentBundle): ContentBundle {
  const full = withTestChain(content, TRACE_ZONE_ID, ORIGIN);
  const zone = full.zones[TRACE_ZONE_ID]!;
  const [chain] = full.events!.chains!;
  const { smoke, trail, store } = chain!.steps;
  if (smoke?.kind !== 'douse') throw new Error('the chain begins with fires');
  const { relief: _relief, ...fires } = smoke;
  return {
    ...full,
    // Without the campers: they have no part in the scene.
    zones: { ...full.zones, [zone.id]: { ...zone, spawns: content.zones[zone.id]!.spawns } },
    quests: {
      ...full.quests!,
      boards: [
        {
          id: 'trace_fire',
          npc: TEST_KEEPER_ID,
          per_day: 1,
          max_level: 20,
          contracts: [
            {
              id: CONTRACT,
              min_level: 1,
              objective: { id: 'a', kind: 'event', event: TEST_CHAIN_ID, outcome: 'any' },
              rewards: { xp: 10, sp: 1, currency: 5 },
            },
          ],
        },
      ],
    },
    events: {
      ...full.events!,
      chains: [
        {
          ...chain!,
          steps: {
            smoke: {
              ...fires,
              object: { ...fires.object, points: fires.object.points.slice(0, 1) },
            },
            trail: trail!,
            store: store!,
          },
        },
      ],
    },
  };
}

const DEPS = { deps: { content: withFire(TRACE_CONTENT) } };

scene(
  'chain',
  'a contract, a fire by the road that goes out, the next step, and the staff ends it',
  async (t) => {
    const alfa = t.character('Alfa', { ...BETWEEN, level: 5 });
    t.moderation.setRole(alfa.accountId, 'gm');
    const a = await t.join(alfa);
    await t.step(3);
    t.say(a, 'npc_interact', { npcId: TEST_KEEPER_ID, seq: 1 });
    await t.step(4);
    t.say(a, 'quest_accept', { npcId: TEST_KEEPER_ID, questId: CONTRACT });
    await t.step(3);
    t.say(a, 'move_to', { ...PLACES.fires[0]!, seq: 2, run: true });
    // Three seconds in the area, two of announcement.
    await t.until(a, 'event_state', 120);
    await t.step(22);
    t.say(a, 'quest_use', { objectId: TEST_CHAIN_FIRE });
    await t.until(a, 'event_reward', 40);
    await t.step(25);
    t.say(a, 'gm_command', { cmd: 'event_stop', eventId: TEST_CHAIN_ID });
    await t.step(4);
    t.say(a, 'quest_use', { objectId: TEST_CHAIN_FIRE });
    await t.step(3);
    await t.leave(a);
    await t.step(3);
  },
  DEPS,
);

scene(
  'chain-restart',
  'the room begins with a step in the database: it waits for a player of the level, a beginner may only watch, then the zone closes',
  async (t) => {
    const b = await t.join(t.character('Beta', { ...PLACES.waiting, level: 5 }));
    await t.until(b, 'event_state', 30);
    // Below the level of the chain a fire says which one it takes.
    const c = await t.join(t.character('Gama', { ...PLACES.fires[0]!, level: 2 }));
    await t.step(40);
    t.say(c, 'quest_use', { objectId: TEST_CHAIN_FIRE });
    await t.step(3);
    t.announce(100);
    await t.step(12);
  },
  {
    ...DEPS,
    before: async (t) => {
      const row = { zoneId: TRACE_ZONE_ID, chainId: TEST_CHAIN_ID, aftermath: null, nextAt: null };
      await t.events.saveChain({ ...row, step: 'smoke' }, new Date(WEDNESDAY_NOON - 20_000));
    },
  },
);
