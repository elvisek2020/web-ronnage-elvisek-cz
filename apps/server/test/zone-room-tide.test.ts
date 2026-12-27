/**
 * P1.0 (ADR 0095): what the module `tide` says reaches the owner and the state, and a find of the ebb is stored, told and restored with its day. The
 * simulation is told by hand: its rules are the work of the next step.
 */
import type { ContentBundle, ZoneLamps } from '@ronnage/content-schema';
import {
  type FindFoundMessage,
  playerKey,
  type SelfMessage,
  type SystemMessage,
  type TideCarryMessage,
} from '@ronnage/protocol';
import { addFind, findsOf, type Simulation, TideRide, TideWait } from '@ronnage/sim';
import { TEST_TIDE, withTestTide } from '@ronnage/sim/testing';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  createMemoryDiscoveryRepository,
  type MemoryDiscoveryRepository,
} from '../src/persistence/memory-discoveries';
import { zoneContent, testDeps, WALLED_MAP, WALLED_ZONE } from './fixtures';
import {
  eventually,
  joinAs,
  type JoinedRoom,
  type Player,
  type RoomHarness,
  startRoomServer,
  stateOf,
} from './support-room';

const ZONE_ID = WALLED_ZONE.id;
const FINDS = {
  ids: ['other_boot', 'tin_gull'],
  places: [{ x: 60, z: 60 }],
  shelf: { x: 20, z: 20 },
};

const LAMPS: ZoneLamps = {
  ...{ id: 'pair', name_key: 'lamp.pair.name', points: [{ x: 60, z: 60 }] },
  ...{ use_s: 2, use_radius_m: 3, burn_s: 5 },
  quiets: { mob: 'mob.nobody', skill: 'skill.nothing' },
};

function shoals(): ContentBundle {
  const content = zoneContent(WALLED_ZONE, { maps: [WALLED_MAP] });
  const tidal = withTestTide(content, ZONE_ID, undefined, { ...TEST_TIDE, finds: FINDS });
  return {
    ...tidal,
    zones: { ...tidal.zones, [ZONE_ID]: { ...tidal.zones[ZONE_ID]!, lamps: [LAMPS] } },
  };
}

let harness: RoomHarness;
let discoveries: MemoryDiscoveryRepository;

beforeAll(async () => {
  discoveries = createMemoryDiscoveryRepository();
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({ tokens, characters, zoneId: ZONE_ID, content: shoals(), discoveries }),
  );
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

const simOf = ({ room }: Player): Simulation =>
  (harness.colyseus.getRoomById(room.roomId) as unknown as { sim: Simulation }).sim;
const rideOf = (room: JoinedRoom, id: number) => stateOf(room).players.get(playerKey(id))?.ride;

it('the owner hears that a current will take him, everybody sees the ride', async () => {
  const at = { zoneId: ZONE_ID, x: 60, z: 60 };
  const a = await joinAs(harness, harness.characters.add(at));
  const b = await joinAs(harness, harness.characters.add(at));
  const { entityId } = await a.log.next<SelfMessage>('self');
  // Nobody writes it until somebody is carried, so a zone without a tide sends not one byte more.
  await eventually(() => expect(stateOf(b.room).players.get(playerKey(entityId))).toBeDefined());
  expect(rideOf(b.room, entityId)).toBeUndefined();
  const { bus, clock, world } = simOf(a);

  const carry = { remainingMs: 4000, dir: Math.PI };
  world.add(entityId, TideWait, { gully: 'middle', dir: Math.PI, sinceMs: clock.nowMs });
  bus.emit('tide.carry_changed', { entity: entityId, carry });
  expect(await a.log.next<TideCarryMessage>('tide_carry')).toEqual({ carry });
  world.remove(entityId, TideWait);
  world.add(entityId, TideRide, { gully: 'middle', flow: 1 });
  bus.emit('tide.carry_changed', { entity: entityId, carry: null });
  bus.emit('tide.ride_changed', { entity: entityId, riding: true });
  expect(await a.log.next<TideCarryMessage>('tide_carry', 2)).toEqual({ carry: null });
  await eventually(() => expect(rideOf(b.room, entityId)).toBe(true));

  world.remove(entityId, TideRide);
  bus.emit('tide.ride_changed', { entity: entityId, riding: false });
  await eventually(() => expect(rideOf(b.room, entityId)).toBe(false));
  expect(b.log.all('tide_carry')).toEqual([]);
  await a.room.leave();
  await b.room.leave();
});

it('a find is stored first, then told; it comes back with its day and never as a place', async () => {
  const character = harness.characters.add({ zoneId: ZONE_ID, x: 60, z: 60 });
  const a = await joinAs(harness, character);
  const { entityId } = await a.log.next<SelfMessage>('self');
  await a.log.next('discoveries');
  expect(addFind(simOf(a), entityId, 'tin_gull', '2026-12-26')).toBe(true);
  expect(addFind(simOf(a), entityId, 'tin_gull', '2026-12-27')).toBe(false);
  expect(await a.log.next<FindFoundMessage>('find_found')).toEqual({ id: 'tin_gull' });
  const [row] = discoveries.rows.get(`${character.id}|${ZONE_ID}`)!;
  expect(row).toMatchObject({ kind: 'find', refId: 'tin_gull' });
  expect(a.log.all('discovery_found')).toEqual([]);
  await a.room.leave();

  // One from another day, and one the content does not know any more.
  await discoveries.add(character.id, ZONE_ID, [
    { kind: 'find', refId: 'other_boot', foundAtMs: Date.UTC(2026, 0, 5, 12) },
    { kind: 'find', refId: 'lost_page', foundAtMs: Date.UTC(2030, 0, 1) },
  ]);
  row!.foundAtMs = Date.UTC(2026, 0, 7, 12);
  const again = await joinAs(harness, character);
  const back = (await again.log.next<SelfMessage>('self')).entityId;
  expect(await again.log.next('discoveries')).toEqual({ waystones: [], landmarks: [] });
  expect(findsOf(simOf(again).world, back)).toEqual({
    ids: ['other_boot', 'tin_gull'],
    lastDay: '2026-01-07',
  });
  await again.room.leave();
});

it('whoever only lit the lamps hears the thanks, nobody else', async () => {
  const at = { zoneId: ZONE_ID, x: 60, z: 60 };
  const helper = await joinAs(harness, harness.characters.add({ name: 'Svítící', ...at }));
  const other = await joinAs(harness, harness.characters.add({ name: 'Kolemjdoucí', ...at }));
  const { entityId: entity } = await helper.log.next<SelfMessage>('self');
  await other.log.next('self');
  const thanks = { entity, noticeKey: 'lamp.pair.thanks', xp: 30, sp: 2 };
  simOf(helper).bus.emit('quests.lamps_thanked', thanks);
  const heard = ({ log }: Player) =>
    log.all<SystemMessage>('system_msg').filter(({ i18nKey }) => i18nKey === thanks.noticeKey);
  await eventually(() => expect(heard(helper)).toEqual([{ i18nKey: thanks.noticeKey }]));
  expect(heard(other)).toEqual([]);
});
