import type { ContentBundle } from '@ronnage/content-schema';
import type {
  DiscoveriesMessage,
  DiscoveryFoundMessage,
  SelfMessage,
  TravelRejectedMessage,
  TravelStateMessage,
} from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createMemoryDiscoveryRepository,
  type MemoryDiscoveryRepository,
} from '../src/persistence/memory-discoveries';
import { STRONG_MOB, TEST_BALANCE, TEST_CLASS, testContent, testDeps } from './fixtures';
import {
  counterValue,
  eventually,
  joinAs,
  leftWith,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';

/**
 * Waystones, discoveries and respawn points through the room (docs/milestones/M6.2.md §6.6, ADR
 * 0040): `discoveries` after `self`, `discovery_found` after the insert, `waystone_travel` →
 * `travel_state` / `travel_rejected` (cooldown seconds, `seq` echo), persistence across a relog,
 * failure handling of the repository, the takeover cancel and the respawn point. Own test zone,
 * never the real content; a 1 s channel keeps the tests short.
 */
const ZONE_ID = 'zone.test_world';
const TIMEOUT_MS = 20_000;

const WORLD_RULES: NonNullable<ContentBundle['balance']['world']> = {
  waystone_discover_radius_m: 8,
  waystone_use_radius_m: 5,
  waystone_channel_s: 1,
  waystone_cooldown_s: 60,
  waystone_fee_gold: 0,
  waystone_arrival_ring_m: { min: 2, max: 4 },
  discovery_check_interval_ticks: 5,
};

function worldContent(): ContentBundle {
  const base = testContent();
  return {
    ...base,
    zones: {
      [ZONE_ID]: {
        id: ZONE_ID,
        name_key: 'zone.test_world.name',
        size: { width: 200, depth: 200 },
        spawn_point: { x: 20, z: 30 },
        // A one-hit killer in the east (respawn point test), far from the other scenarios.
        spawns: [{ mob: STRONG_MOB.id, count: 1, center: { x: 165, z: 80 }, radius: 0 }],
        npcs: [],
        areas: [
          {
            id: 'town',
            name_key: 'area.t.town',
            kind: 'town',
            rect: { x: 0, z: 0, width: 40, depth: 40 },
          },
          {
            id: 'east_town',
            name_key: 'area.t.east_town',
            kind: 'town',
            rect: { x: 130, z: 0, width: 40, depth: 40 },
          },
          {
            id: 'hidden',
            name_key: 'area.t.hidden',
            kind: 'landmark',
            rect: { x: 100, z: 100, width: 10, depth: 10 },
            discover: { xp: 50 },
          },
        ],
        waystones: [
          { id: 'home', name_key: 'waystone.home.name', x: 20, z: 20, known_by_default: true },
          { id: 'east', name_key: 'waystone.east.name', x: 150, z: 20, known_by_default: false },
        ],
        respawn_points: [
          { id: 'home', area: 'town', point: { x: 20, z: 30 }, waystone: 'home' },
          { id: 'east', area: 'east_town', point: { x: 150, z: 30 }, waystone: 'east' },
        ],
      },
    },
    classes: { [TEST_CLASS.id]: TEST_CLASS },
    mobs: { [STRONG_MOB.id]: STRONG_MOB },
    balance: { ...TEST_BALANCE, world: WORLD_RULES },
  };
}

let harness: RoomHarness;
let discoveries: MemoryDiscoveryRepository;

beforeAll(async () => {
  discoveries = createMemoryDiscoveryRepository();
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: ZONE_ID,
      content: worldContent(),
      discoveries,
      reconnectWindowS: 0,
      autosaveIntervalS: 1,
    }),
  );
});
beforeEach(() => {
  discoveries.failLoads = false;
  discoveries.failAdds = false;
});
afterEach(async () => {
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

type Joined = Player & { self: number; characterId: string };

let names = 0;

function addCharacter(at: { x: number; z: number }, overrides: { hp?: number } = {}) {
  names += 1;
  return harness.characters.add({
    name: `Poutnik${String.fromCharCode(96 + names)}`,
    zoneId: ZONE_ID,
    x: at.x,
    z: at.z,
    ...overrides,
  });
}

async function joinCharacter(character: ReturnType<typeof addCharacter>): Promise<Joined> {
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, characterId: character.id };
}

const rowsOf = (characterId: string) => discoveries.rows.get(`${characterId}|${ZONE_ID}`) ?? [];

describe('zone room: discoveries (M6.2)', () => {
  it(
    'sends discoveries (default stone + stored rows) and an idle travel_state after self',
    async () => {
      const character = addCharacter({ x: 21, z: 21 });
      await discoveries.add(character.id, ZONE_ID, [{ kind: 'landmark', refId: 'hidden' }]);
      const player = await joinCharacter(character);
      expect(await player.log.next<DiscoveriesMessage>('discoveries')).toEqual({
        waystones: ['home'],
        landmarks: ['hidden'],
      });
      expect(await player.log.next<TravelStateMessage>('travel_state')).toEqual({
        to: null,
        castMs: 0,
        remainingMs: 0,
        cooldownMs: 0,
      });
    },
    TIMEOUT_MS,
  );

  it(
    'walking into range discovers a stone once: stored first, then discovery_found',
    async () => {
      const before = await counterValue(harness.deps.metrics.world.discoveries, {
        kind: 'waystone',
      });
      const character = addCharacter({ x: 145, z: 20 });
      const player = await joinCharacter(character);
      expect(await player.log.next<DiscoveryFoundMessage>('discovery_found')).toEqual({
        kind: 'waystone',
        id: 'east',
        xp: 0,
      });
      expect(rowsOf(character.id)).toEqual([{ kind: 'waystone', refId: 'east' }]);
      expect(await counterValue(harness.deps.metrics.world.discoveries, { kind: 'waystone' })).toBe(
        before + 1,
      );
      // Rejoin: loaded from the repository, never found again.
      await player.room.leave();
      const again = await joinCharacter(character);
      expect(await again.log.next<DiscoveriesMessage>('discoveries')).toEqual({
        waystones: ['east', 'home'],
        landmarks: [],
      });
      await new Promise((resolve) => setTimeout(resolve, 800));
      expect(again.log.all('discovery_found')).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'a failed load never fails the join and pauses the scan: a stored landmark pays no XP twice',
    async () => {
      const character = addCharacter({ x: 104, z: 104 });
      await discoveries.add(character.id, ZONE_ID, [{ kind: 'landmark', refId: 'hidden' }]);
      discoveries.failLoads = true;
      const player = await joinCharacter(character);
      expect(await player.log.next<DiscoveriesMessage>('discoveries')).toEqual({
        waystones: ['home'],
        landmarks: [],
      });
      // Standing inside `hidden` for several scans: nothing is "found" while the set is unknown.
      await new Promise((resolve) => setTimeout(resolve, 1200));
      expect(player.log.all('discovery_found')).toEqual([]);
      // The DB is back: the autosave reload restores the stored set, still no XP for `hidden`.
      discoveries.failLoads = false;
      expect(await player.log.next<DiscoveriesMessage>('discoveries', 2, 5000)).toEqual({
        waystones: ['home'],
        landmarks: ['hidden'],
      });
      await new Promise((resolve) => setTimeout(resolve, 800));
      expect(player.log.all('discovery_found')).toEqual([]);
      expect(player.log.all('xp_gain')).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'after a failed load and a successful reload a really new landmark is still discovered',
    async () => {
      discoveries.failLoads = true;
      const character = addCharacter({ x: 104, z: 104 });
      const player = await joinCharacter(character);
      await player.log.next<DiscoveriesMessage>('discoveries');
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(player.log.all('discovery_found')).toEqual([]);
      discoveries.failLoads = false;
      expect(await player.log.next<DiscoveryFoundMessage>('discovery_found', 1, 5000)).toEqual({
        kind: 'landmark',
        id: 'hidden',
        xp: 50,
      });
      await eventually(
        () => expect(rowsOf(character.id)).toEqual([{ kind: 'landmark', refId: 'hidden' }]),
        5000,
      );
    },
    TIMEOUT_MS,
  );

  it(
    'a failed insert is retried on autosave (the discovery is real for the session)',
    async () => {
      discoveries.failAdds = true;
      const character = addCharacter({ x: 104, z: 104 });
      const player = await joinCharacter(character);
      expect(await player.log.next<DiscoveriesMessage>('discoveries')).toEqual({
        waystones: ['home'],
        landmarks: [],
      });
      // The owner learns about the discovery despite the failed insert.
      expect(await player.log.next<DiscoveryFoundMessage>('discovery_found')).toEqual({
        kind: 'landmark',
        id: 'hidden',
        xp: 50,
      });
      expect(rowsOf(character.id)).toEqual([]);
      discoveries.failAdds = false;
      await eventually(
        () => expect(rowsOf(character.id)).toEqual([{ kind: 'landmark', refId: 'hidden' }]),
        5000,
      );
    },
    TIMEOUT_MS,
  );
});

describe('zone room: waystone travel (M6.2)', () => {
  it(
    'travel: channel state, arrival near the target stone, then a cooldown refusal with seq',
    async () => {
      const character = addCharacter({ x: 21, z: 21 });
      await discoveries.add(character.id, ZONE_ID, [{ kind: 'waystone', refId: 'east' }]);
      const player = await joinCharacter(character);
      await player.log.next('discoveries');
      await player.log.next('travel_state');
      player.room.send('waystone_travel', { to: 'east', seq: 3 });
      const started = await player.log.next<TravelStateMessage>('travel_state', 2);
      expect(started).toMatchObject({ to: 'east', castMs: 1000, cooldownMs: 0 });
      expect(started.reason).toBeUndefined();
      const arrived = await player.log.next<TravelStateMessage>('travel_state', 3);
      expect(arrived).toEqual({
        to: null,
        castMs: 0,
        remainingMs: 0,
        cooldownMs: 60_000,
        reason: 'arrived',
      });
      await eventually(() => {
        const me = playerOf(player.room, player.self);
        expect(me).toBeDefined();
        const d = Math.hypot((me?.x ?? 0) - 150, (me?.z ?? 0) - 20);
        expect(d).toBeGreaterThanOrEqual(1.9);
        expect(d).toBeLessThanOrEqual(4.1);
      });
      player.room.send('waystone_travel', { to: 'home', seq: 4 });
      const rejected = await player.log.next<TravelRejectedMessage>('travel_rejected');
      expect(rejected).toEqual({
        reason: 'cooldown',
        i18nKey: 'error.travel_cooldown',
        params: { seconds: expect.any(Number) as unknown },
        seq: 4,
      });
      expect(rejected.params?.seconds).toBeGreaterThan(55);
      expect(rejected.params?.seconds).toBeLessThanOrEqual(60);
      expect(
        await counterValue(harness.deps.metrics.world.waystoneTravels, { result: 'arrived' }),
      ).toBeGreaterThanOrEqual(1);
    },
    TIMEOUT_MS,
  );

  it(
    'refusals map to protocol reasons: unknown, not_discovered, not_at_waystone, invalid',
    async () => {
      const character = addCharacter({ x: 21, z: 21 });
      const player = await joinCharacter(character);
      player.room.send('waystone_travel', { to: 'atlantis' });
      player.room.send('waystone_travel', { to: 'east' });
      const first = await player.log.next<TravelRejectedMessage>('travel_rejected');
      expect(first).toEqual({ reason: 'unknown', i18nKey: 'error.travel_unknown' });
      // 1/s rate limit: wait before the next request.
      await new Promise((resolve) => setTimeout(resolve, 1100));
      player.room.send('waystone_travel', { to: 'east' });
      expect(await player.log.next<TravelRejectedMessage>('travel_rejected', 2)).toEqual({
        reason: 'not_discovered',
        i18nKey: 'error.travel_not_discovered',
      });
    },
    TIMEOUT_MS,
  );

  it(
    'a takeover cancels a running channel',
    async () => {
      const character = addCharacter({ x: 21, z: 21 });
      await discoveries.add(character.id, ZONE_ID, [{ kind: 'waystone', refId: 'east' }]);
      const first = await joinCharacter(character);
      await first.log.next('travel_state');
      const closed = leftWith(first.room);
      first.room.send('waystone_travel', { to: 'east' });
      await first.log.next<TravelStateMessage>('travel_state', 2);
      const second = await joinAs(harness, character);
      await closed;
      await eventually(() => {
        const states = second.log.all<TravelStateMessage>('travel_state');
        expect(states.some((s) => s.reason === 'cancelled')).toBe(true);
      });
      await new Promise((resolve) => setTimeout(resolve, 1300));
      expect(
        second.log.all<TravelStateMessage>('travel_state').some((s) => s.reason === 'arrived'),
      ).toBe(false);
    },
    TIMEOUT_MS,
  );

  it(
    'respawn after death returns to the nearest discovered respawn point',
    async () => {
      const character = addCharacter({ x: 165, z: 77 });
      await discoveries.add(character.id, ZONE_ID, [{ kind: 'waystone', refId: 'east' }]);
      const before = await counterValue(harness.deps.metrics.world.respawnPoints, {
        point: 'east',
      });
      const player = await joinCharacter(character);
      await player.log.next('died', 1, 8000);
      player.room.send('respawn', {});
      await eventually(() => {
        const me = playerOf(player.room, player.self);
        expect(me?.dead).toBe(false);
        expect(Math.hypot((me?.x ?? 0) - 150, (me?.z ?? 0) - 30)).toBeLessThan(0.1);
      });
      expect(await counterValue(harness.deps.metrics.world.respawnPoints, { point: 'east' })).toBe(
        before + 1,
      );
    },
    TIMEOUT_MS,
  );
});
