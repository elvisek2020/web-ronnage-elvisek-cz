/**
 * M4.18 ground that hurts over a real connection (docs/milestones/M4.18.md §2.3): what the owner and the others hear, who
 * does not burn (joining, dropped, returned), and a death without a killer.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import type {
  CombatEventsMessage,
  DiedMessage,
  HazardStateMessage,
  SelfMessage,
} from '@ronnage/protocol';
import { Health, isInCombat, type Simulation } from '@ronnage/sim';
import { contextOf, createTestMap } from '@ronnage/sim/testing';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { TEST_ZONE, testContent, testDeps } from './fixtures';
import { eventually, joinAs, type Player, type RoomHarness, startRoomServer } from './support-room';
import type { ZoneRoom } from '../src/rooms/ZoneRoom';

/** 50 × 50 m, x 20–24 m glows. */
const map = createTestMap(
  'map.test_ember',
  Array.from({ length: 100 }, () => `${'.'.repeat(40)}${'~'.repeat(8)}${'.'.repeat(52)}`),
);
const base = testContent();
const CONTENT: ContentBundle = {
  ...base,
  maps: { [map.id]: map },
  zones: {
    [TEST_ZONE.id]: {
      ...TEST_ZONE,
      size: { width: 50, depth: 50 },
      spawn_point: { x: 10, z: 25 },
      map: map.id,
    },
  },
  balance: {
    ...base.balance,
    hazards: {
      interval_ms: 300,
      release_ms: 400,
      regen_pause_s: 3,
      grace_s: 30,
      grounds: { ember: { hp_pct_per_s: 0.5, path_cost_m: 6 } },
    },
  },
};

let harness: RoomHarness;
beforeAll(async () => {
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({ content: CONTENT, tokens, characters, reconnectWindowS: 5 }),
  );
});
afterEach(async () => {
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const simOf = (player: Player): Simulation =>
  (
    harness.colyseus.getRoomById<ZoneRoom>(player.room.roomId) as unknown as {
      sim: Simulation;
    }
  ).sim;
const states = (player: Player) =>
  player.log.all<HazardStateMessage>('hazard_state').map(({ hazard }) => hazard);
const burns = (player: Player) =>
  player.log
    .all<CombatEventsMessage>('combat_events')
    .flatMap(({ events }) => events)
    .filter(({ hazard }) => hazard === 'ember');

it('a character that enters on the ground is safe until it moves; then everybody sees it burn, and it dies of it', async () => {
  const a = harness.characters.add({ name: 'Alfa', x: 22, z: 25 });
  const b = harness.characters.add({ name: 'Beta', x: 10, z: 25 });
  const watcher = await joinAs(harness, b);
  const player = await joinAs(harness, a);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await player.log.next('hazard_state');
  await sleep(700);
  expect(burns(player)).toEqual([]);
  expect(states(player)).toEqual([null]);

  player.room.send('move_to', { x: 22, z: 30, seq: 1 });
  await eventually(() => expect(burns(player).length).toBeGreaterThanOrEqual(2));
  await eventually(() => expect(burns(watcher).length).toBeGreaterThanOrEqual(1));
  expect(states(player).at(-1)).toBe('ember');
  const [first] = burns(player);
  expect(first).toMatchObject({ src: 0, dst: entityId, miss: false, crit: false, killed: false });
  const sim = simOf(player);
  const { maxHp } = sim.world.require(entityId, Health);
  expect(first?.dmg).toBe(Math.round(maxHp * 0.5 * 0.3));
  expect(isInCombat(contextOf(sim), entityId)).toBe(false);

  const died = await player.log.next<DiedMessage>('died', 1, 6000);
  expect(died).toEqual({ killerId: null, hazard: 'ember' });
  player.room.send('respawn', {});
  await eventually(() => expect(sim.world.require(entityId, Health).hp).toBe(maxHp));
  await eventually(() => expect(states(player).at(-1)).toBeNull());
}, 20_000);

it('nobody burns while the connection is down, and after the return it is safe until it moves', async () => {
  const a = harness.characters.add({ name: 'Gama', x: 18, z: 25 });
  const player = await joinAs(harness, a);
  const { entityId } = await player.log.next<SelfMessage>('self');
  player.room.send('move_to', { x: 22, z: 25, seq: 1 });
  await eventually(() => expect(burns(player).length).toBeGreaterThanOrEqual(1));
  const sim = simOf(player);
  const hp = () => sim.world.require(entityId, Health).hp;

  player.room.reconnection.enabled = true;
  player.room.reconnection.minUptime = 0;
  player.room.reconnection.minDelay = 600;
  const back = new Promise<void>((resolve) => player.room.onReconnect(() => resolve()));
  void player.room.leave(false);
  await sleep(200);
  const left = hp();
  await back;
  await player.log.next('self', 2);
  await sleep(500);
  expect(hp()).toBeGreaterThanOrEqual(left);
  player.room.send('move_to', { x: 22, z: 28, seq: 2 });
  await eventually(() => expect(hp()).toBeLessThan(left));
}, 20_000);
