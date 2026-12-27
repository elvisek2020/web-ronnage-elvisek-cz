/**
 * P1 (docs/milestones/T1.md §7.2): a ride through the whole room: what the rider and somebody beside him see, and what is left of it after everything that can
 * cut it short. The hours are shorter than the real ones, the rules are the real module.
 */
import type { ContentBundle, ZoneTide } from '@ronnage/content-schema';
import {
  playerKey,
  type PathMessage,
  type SelfMessage,
  type SitStateMessage,
  type SteerAckMessage,
  type TideCarryMessage,
} from '@ronnage/protocol';
import { steerAngleOfHeading } from '@ronnage/shared';
import { applyDamage, type Simulation } from '@ronnage/sim';
import { TEST_TIDE, withTestTide } from '@ronnage/sim/testing';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import { TEST_BALANCE, testDeps, WALLED_MAP, WALLED_ZONE, zoneContent } from './fixtures';
import {
  eventually,
  FakeMaintenanceMonitor,
  joinAs,
  leftWith,
  type JoinedRoom,
  type Player,
  type RoomHarness,
  startRoomServer,
  stateOf,
} from './support-room';

const ZONE_ID = WALLED_ZONE.id;
const MOMENT_S = 0.001;
/** High water for ever, the current runs north along x 50, from z 90 to z 10. */
const FLOOD: ZoneTide = {
  ...TEST_TIDE,
  warning_s: MOMENT_S / 2,
  phases_s: { ebb: MOMENT_S, rising: MOMENT_S, flood: 7200, falling: 228 },
};
const NORTH = Math.PI;

function shoals(): ContentBundle {
  const hazards = {
    ...{ grounds: {}, interval_ms: 1000, release_ms: 1200 },
    ...{ regen_pause_s: 3, grace_s: 10 },
  };
  const base = zoneContent(WALLED_ZONE, {
    maps: [WALLED_MAP],
    balance: { ...TEST_BALANCE, hazards },
  });
  const content = withTestTide(base, ZONE_ID, undefined, FLOOD);
  const { tide } = content.balance;
  // Half a second instead of four, and a slower current: time to do something on the way.
  return {
    ...content,
    balance: { ...content.balance, tide: { ...tide!, carry_after_s: 0.5, ride_mps: 10 } },
  };
}

let harness: RoomHarness;
let monitor: FakeMaintenanceMonitor;

beforeAll(async () => {
  monitor = new FakeMaintenanceMonitor();
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      ...{ tokens, characters, zoneId: ZONE_ID, content: shoals(), maintenance: monitor },
      ...{ maintenanceDrainTimeoutS: 3, reconnectWindowS: 10 },
    }),
  );
});
afterEach(async () => {
  monitor.set(null);
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

const simOf = ({ room }: Player): Simulation =>
  (harness.colyseus.getRoomById(room.roomId) as unknown as { sim: Simulation }).sim;
const seen = (room: JoinedRoom, id: number) => stateOf(room).players?.get(playerKey(id));

interface Rider extends Player {
  readonly id: number;
  readonly character: CharacterRecord;
}
async function comes(x: number, z: number): Promise<Rider> {
  const character = harness.characters.add({ zoneId: ZONE_ID, x, z });
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  return { ...player, id: entityId, character };
}
/** On a plank since a moment ago. */
async function rides(z = 85): Promise<Rider> {
  const rider = await comes(51, z);
  await eventually(() => expect(seen(rider.room, rider.id)?.ride).toBe(true));
  return rider;
}
const paths = ({ log }: Player) => log.all<PathMessage>('path').filter(({ ride }) => ride);
const stands = async (room: JoinedRoom, id: number) => {
  await eventually(() => {
    const player = seen(room, id);
    expect([player?.ride ?? false, player?.moving]).toEqual([false, false]);
  });
  const { x, z } = seen(room, id)!;
  return { x, z };
};

it('two clients see the same ride at the same place, from the ring to the end', async () => {
  const beside = await comes(70, 50);
  const rider = await comes(51, 88);
  const [ring] = [await rider.log.next<TideCarryMessage>('tide_carry')];
  expect(ring.carry!.dir).toBeCloseTo(NORTH);
  await eventually(() => expect(paths(rider)).toHaveLength(1));
  const [path] = paths(rider);
  expect(path).toMatchObject({ speed: 10, points: expect.arrayContaining([50, 10]) as unknown });
  expect(await rider.log.next<TideCarryMessage>('tide_carry', 2)).toEqual({ carry: null });
  const places: [number, number][] = [];
  while (places.length < 12) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const [own, other] = [seen(rider.room, rider.id), seen(beside.room, rider.id)];
    if (!own?.ride || !other?.ride) continue;
    places.push([own.z, other.z]);
  }
  // Both decode the same patches, they only come a moment apart: never more than two of them (50 ms at 10 m/s each).
  for (const [own, other] of places) expect(Math.abs(own - other)).toBeLessThan(1.1);
  expect(places[0]![0] - places.at(-1)![0]).toBeGreaterThan(12);
  await eventually(() => expect(seen(beside.room, rider.id)?.ride).toBe(false));
  expect(await stands(beside.room, rider.id)).toEqual(await stands(rider.room, rider.id));
  expect(seen(rider.room, rider.id)!.z).toBeCloseTo(10, 1);
  expect(beside.log.all('tide_carry')).toEqual([]);
  expect(paths(beside)).toEqual([]);
});

it('a stick along the current changes nothing and its owner hears so; turned away it leads', async () => {
  const rider = await rides();
  const steer = (heading: number, seq: number) =>
    rider.room.send('steer', { angle: steerAngleOfHeading(heading), seq, run: true });
  steer(NORTH + 0.3, 1);
  await eventually(() => {
    const [ack] = rider.log.all<SteerAckMessage>('steer_ack');
    expect(ack).toMatchObject({ seq: 1, steps: 0, active: false, ended: 'superseded' });
  });
  expect(seen(rider.room, rider.id)?.ride).toBe(true);
  steer(NORTH / 2, 2);
  await eventually(() => expect(seen(rider.room, rider.id)?.ride).toBe(false));
  await eventually(() => {
    const ack = rider.log.all<SteerAckMessage>('steer_ack').find(({ seq }) => seq === 2);
    expect(ack).toMatchObject({ active: true });
  });
});

it('sitting down and dying end it where he is', async () => {
  const seated = await rides();
  seated.room.send('sit', { sit: true });
  expect(await stands(seated.room, seated.id)).toMatchObject({ x: expect.any(Number) as number });
  const states = seated.log.all<SitStateMessage>('sit_state');
  expect(states.at(-1)).toMatchObject({ sitting: true });
  // Nobody is taken out of his seat.
  const rings = seated.log.all('tide_carry').length;
  await new Promise((resolve) => setTimeout(resolve, 1200));
  expect(seated.log.all('tide_carry')).toHaveLength(rings);
  expect(seen(seated.room, seated.id)).toMatchObject({ sitting: true, moving: false });

  const dying = await rides();
  applyDamage(simOf(dying), dying.id, 100_000, null);
  await dying.log.next('died');
  await stands(dying.room, dying.id);
  expect(seen(dying.room, dying.id)).toMatchObject({ dead: true });
});

it('a lost connection ends it at once; back again he stands where he stood, and the four seconds begin anew', async () => {
  const beside = await comes(70, 50);
  const rider = await rides();
  rider.room.reconnection.enabled = true;
  rider.room.reconnection.minUptime = 0;
  rider.room.reconnection.delay = 900;
  rider.room.reconnection.minDelay = 900;
  const back = new Promise<void>((resolve) => rider.room.onReconnect(() => resolve()));
  const rings = rider.log.all('tide_carry').length;
  void rider.room.leave(false);
  const there = await stands(beside.room, rider.id);
  expect(there.z).toBeGreaterThan(20);
  await back;
  const self = await rider.log.next<SelfMessage>('self', 2);
  expect(self.entityId).toBe(rider.id);
  const again = await rider.log.next<TideCarryMessage>('tide_carry', rings + 1);
  expect(again.carry).not.toBeNull();
  await eventually(() => expect(paths(rider)).toHaveLength(2));
  const [x, z] = paths(rider)[1]!.points as [number, number];
  expect([x, z]).toEqual([expect.closeTo(there.x, 1), expect.closeTo(there.z, 1)]);
});

it('a takeover: the new page finds him standing and hears the ring itself', async () => {
  const rider = await rides();
  const left = leftWith(rider.room);
  const next = await joinAs(harness, rider.character);
  const { entityId } = await next.log.next<SelfMessage>('self');
  expect(entityId).toBe(rider.id);
  await left;
  await eventually(() => expect(paths(next)).toHaveLength(1));
  const carries = next.log.all<TideCarryMessage>('tide_carry').map(({ carry }) => carry !== null);
  expect(carries).toEqual([true, false]);
  // The ride of the old page was over, this one begins where it ended.
  expect(paths(next)[0]!.points[1]).toBeLessThan(paths(rider)[0]!.points[1]!);
});

it('leaving and a drain in every part of a ride save a place one can stand on', async () => {
  for (const waitMs of [0, 900, 2500]) {
    const rider = await rides();
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    const left = leftWith(rider.room);
    if (waitMs === 900) await rider.room.leave();
    else monitor.open(Date.now() + 50, 'update');
    await left;
    monitor.set(null);
    await eventually(() => {
      const save = harness.characters.savesOf(rider.character.id).at(-1);
      expect(save).toMatchObject({ leftWorld: true });
    });
    const saved = harness.characters.records.get(rider.character.id)!;
    expect(saved.z).toBeLessThan(85);
    let again: Player | null = null;
    await eventually(async () => {
      again = await joinAs(harness, saved);
    });
    const { entityId } = await again!.log.next<SelfMessage>('self');
    await eventually(() => expect(seen(again!.room, entityId)).toBeDefined());
    const ring = await again!.log.next<TideCarryMessage>('tide_carry');
    expect(ring.carry).not.toBeNull();
    await eventually(() => expect(paths(again!)).toHaveLength(1));
    const [x, z] = paths(again!)[0]!.points as [number, number];
    expect([x, z]).toEqual([expect.closeTo(saved.x, 1), expect.closeTo(saved.z, 1)]);
    await again!.room.leave();
  }
});
