import type { WorldGuideZone } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { nearestTo, RESPAWN_WATCH_MS, TravelModel } from './travel-model';

const ZONE: WorldGuideZone = {
  areas: [
    {
      id: 'town',
      nameKey: 'area.g.town',
      kind: 'town',
      levelRange: null,
      rect: { x: 40, z: 110, width: 50, depth: 50 },
    },
    {
      id: 'stone_table',
      nameKey: 'area.g.stone_table',
      kind: 'landmark',
      levelRange: null,
      rect: { x: 320, z: 140, width: 20, depth: 20 },
      discover: { xp: 600 },
      vista: null,
    },
    {
      id: 'vista_valley',
      nameKey: 'area.g.vista_valley',
      kind: 'landmark',
      levelRange: null,
      rect: { x: 260, z: 290, width: 20, depth: 20 },
      discover: null,
      vista: { yawDeg: 215, tiltDeg: 18, distanceM: 90 },
    },
  ],
  town: { x: 65, z: 135 },
  waystones: [
    { id: 'lipovec', nameKey: 'waystone.lipovec.name', x: 70, z: 128, knownByDefault: true },
    { id: 'navrsi', nameKey: 'waystone.navrsi.name', x: 200, z: 312, knownByDefault: false },
    { id: 'rakosna', nameKey: 'waystone.rakosna.name', x: 400, z: 416, knownByDefault: false },
  ],
  respawnPoints: [
    { id: 'lipovec', area: 'town', x: 60, z: 140, waystone: 'lipovec' },
    { id: 'rakosna', area: 'rakosna', x: 392, z: 404, waystone: 'rakosna' },
  ],
};

const t = (key: string) => `«${key}»`;
/** Test fixture of `balance.world.waystone_use_radius_m`. */
const USE_RADIUS_M = 5;
const model = () => new TravelModel(ZONE, t, USE_RADIUS_M);

describe('TravelModel discoveries', () => {
  it('known by default counts before and after the first discoveries', () => {
    const m = model();
    expect(m.isKnown('lipovec')).toBe(true);
    expect(m.isKnown('navrsi')).toBe(false);
    expect(m.hasDiscoveries).toBe(false);
    m.applyDiscoveries({ waystones: ['lipovec', 'navrsi'], landmarks: [] });
    expect(m.hasDiscoveries).toBe(true);
    expect(m.knownStones().map((stone) => stone.id)).toEqual(['lipovec', 'navrsi']);
  });

  it('presents a new waystone once, with toast and Deník line', () => {
    const m = model();
    m.applyDiscoveries({ waystones: ['lipovec'], landmarks: [] });
    const found = m.found({ kind: 'waystone', id: 'navrsi', xp: 0 });
    expect(found).toMatchObject({
      kind: 'waystone',
      name: '«waystone.navrsi.name»',
      toast: { key: 'ui.discovery.waystone', params: { name: '«waystone.navrsi.name»' } },
      journal: { key: 'ui.discovery.journal_waystone' },
      vista: null,
    });
    expect(m.found({ kind: 'waystone', id: 'navrsi', xp: 0 })).toBeNull();
    expect(m.isKnown('navrsi')).toBe(true);
  });

  it('a hidden place shows its XP, a vista its camera move', () => {
    const m = model();
    expect(m.found({ kind: 'landmark', id: 'stone_table', xp: 600 })).toMatchObject({
      kind: 'landmark',
      toast: { key: 'ui.discovery.landmark_xp', params: { xp: 600 } },
      vista: null,
    });
    expect(m.found({ kind: 'landmark', id: 'vista_valley', xp: 0 })).toMatchObject({
      kind: 'vista',
      toast: { key: 'ui.discovery.vista' },
      vista: { yawDeg: 215, tiltDeg: 18, distanceM: 90 },
    });
    expect(m.landmarks.has('stone_table')).toBe(true);
    expect(m.found({ kind: 'landmark', id: 'nowhere', xp: 0 })).toBeNull();
  });
});

describe('TravelModel destinations (M6.3)', () => {
  it('lists every other stone, those to travel to first', () => {
    const m = model();
    const ids = (here: string) => m.destinations(here).map(({ stone }) => stone.id);
    const all = ZONE.waystones?.map((stone) => stone.id) ?? [];
    expect(ids('lipovec')).toEqual(all.filter((id) => id !== 'lipovec'));
    const last = all.at(-1) as string;
    m.applyDiscoveries({ waystones: [last], landmarks: [] });
    expect(ids('lipovec')[0]).toBe(last);
    expect(m.destinations(last).map(({ known }) => known)).toEqual(
      all.slice(1).map((_, index) => index === 0),
    );
  });

  it('neither names nor counts the stone of a hidden castle before the castle is found (H1)', () => {
    const stone = { id: 'court', nameKey: 'n', x: 450, z: 450, knownByDefault: false };
    const castle = {
      ...{ id: 'castle', nameKey: 'a', kind: 'landmark' as const, levelRange: null, vista: null },
      ...{ rect: { x: 440, z: 440, width: 20, depth: 20 }, discover: { xp: 600 } },
      wayIn: { x: 400, z: 400, from: { x: 0, z: 0, width: 512, depth: 512 } },
    };
    const zone = {
      ...ZONE,
      areas: [castle, ...ZONE.areas],
      waystones: [...(ZONE.waystones ?? []), stone],
    };
    const m = new TravelModel(zone, (key) => key, 5);
    const lists = () => m.destinations('lipovec').some(({ stone: { id } }) => id === 'court');
    expect(lists()).toBe(false);
    m.found({ kind: 'landmark', id: 'castle', xp: 600 });
    expect(lists()).toBe(true);
  });
});

describe('TravelModel channel and cooldown', () => {
  it('starts, progresses and arrives; the arrival names the stone and starts the cooldown', () => {
    const m = model();
    expect(
      m.applyTravelState({ to: 'rakosna', castMs: 4000, remainingMs: 4000, cooldownMs: 0 }, 1000),
    ).toEqual({ kind: 'started', to: 'rakosna', name: '«waystone.rakosna.name»' });
    expect(m.progress(3000)).toBeCloseTo(0.5);
    expect(m.progress(9000)).toBe(1);
    // A repeat of the same channel (reconnect) is no new start.
    expect(
      m.applyTravelState({ to: 'rakosna', castMs: 4000, remainingMs: 1000, cooldownMs: 0 }, 4000),
    ).toEqual({ kind: 'none' });
    expect(
      m.applyTravelState(
        { to: null, castMs: 0, remainingMs: 0, cooldownMs: 60000, reason: 'arrived' },
        5000,
      ),
    ).toEqual({ kind: 'arrived', to: 'rakosna', name: '«waystone.rakosna.name»' });
    expect(m.channel).toBeNull();
    expect(m.cooldownLeft(5000)).toBe(60000);
    expect(m.cooldownLeft(70000)).toBe(0);
  });

  it('an end other than arrival during a channel is an interruption; idle states are silent', () => {
    const m = model();
    m.applyTravelState({ to: 'navrsi', castMs: 4000, remainingMs: 4000, cooldownMs: 0 }, 0);
    expect(
      m.applyTravelState(
        { to: null, castMs: 0, remainingMs: 0, cooldownMs: 0, reason: 'moved' },
        10,
      ),
    ).toEqual({ kind: 'interrupted' });
    expect(m.applyTravelState({ to: null, castMs: 0, remainingMs: 0, cooldownMs: 0 }, 20)).toEqual({
      kind: 'none',
    });
  });

  it('R2.4: the way through an arch has the name of the arch and costs no cooldown of the stones', () => {
    const m = new TravelModel(ZONE, t, USE_RADIUS_M, (id) => (id === 'up' ? 'portal.up' : null));
    const channel = { castMs: 3000, remainingMs: 3000, cooldownMs: 0, portal: true as const };
    const over = { to: null, castMs: 0, remainingMs: 0, cooldownMs: 0, portal: true as const };
    expect(m.applyTravelState({ to: 'up', ...channel }, 0)).toEqual({
      ...{ kind: 'started', to: 'up', name: '«portal.up»', portal: true },
    });
    expect(m.progress(1500)).toBeCloseTo(0.5);
    expect(m.applyTravelState({ ...over, reason: 'arrived' }, 3000)).toMatchObject({
      ...{ kind: 'arrived', portal: true },
    });
    m.applyTravelState({ to: 'up', ...channel }, 4000);
    expect(m.applyTravelState({ ...over, reason: 'moved' }, 4500)).toEqual({
      ...{ kind: 'interrupted', portal: true },
    });
  });

  it('P1: a boat says so when it arrives and when it is held up', () => {
    const boat = {
      id: 'out',
      nameKey: 'portal.out',
      x: 0,
      z: 0,
      useRadiusM: 3,
      boat: true as const,
    };
    const zone = { ...ZONE, portals: [{ ...boat, arrive: { x: 9, z: 9 }, quest: null }] };
    const m = new TravelModel(zone, t, USE_RADIUS_M, () => 'portal.out');
    const start = {
      to: 'out',
      castMs: 3000,
      remainingMs: 3000,
      cooldownMs: 0,
      portal: true as const,
    };
    const over = { to: null, castMs: 0, remainingMs: 0, cooldownMs: 0, portal: true as const };
    m.applyTravelState(start, 0);
    const arrived = m.applyTravelState({ ...over, reason: 'arrived' }, 3000);
    expect(arrived).toMatchObject({ kind: 'arrived', portal: true, boat: true });
    m.applyTravelState(start, 4000);
    const held = m.applyTravelState({ ...over, reason: 'moved' }, 4500);
    expect(held).toEqual({ kind: 'interrupted', portal: true, boat: true });
  });

  it('maps a rejection to its notice with the seconds', () => {
    const m = model();
    expect(
      m.rejected({ reason: 'cooldown', i18nKey: 'error.travel_cooldown', params: { seconds: 12 } }),
    ).toEqual({ key: 'error.travel_cooldown', params: { seconds: 12 } });
    expect(m.rejected({ reason: 'dead', i18nKey: 'error.travel_dead' })).toEqual({
      key: 'error.travel_dead',
    });
  });
});

describe('TravelModel near stone and precheck', () => {
  it('tracks the known stone within the use radius', () => {
    const m = model();
    expect(m.updatePose(72, 130)).toBe(true);
    expect(m.near?.id).toBe('lipovec');
    expect(m.updatePose(71, 129)).toBe(false);
    expect(m.updatePose(200, 312)).toBe(true);
    expect(m.near).toBeNull();
    m.applyDiscoveries({ waystones: ['navrsi'], landmarks: [] });
    m.updatePose(200, 312);
    expect(m.near?.id).toBe('navrsi');
    expect(m.clearNear()).toBe(true);
    expect(m.clearNear()).toBe(false);
  });

  it('prechecks a travel click like the server would', () => {
    const m = model();
    m.applyDiscoveries({ waystones: ['rakosna'], landmarks: [] });
    expect(m.precheck('navrsi', 0)).toEqual({ key: 'error.travel_not_discovered' });
    expect(m.precheck('rakosna', 0)).toEqual({ key: 'error.travel_not_at_waystone' });
    m.updatePose(70, 128);
    expect(m.precheck('lipovec', 0)).toEqual({ key: 'error.travel_same' });
    expect(m.precheck('rakosna', 0)).toBeNull();
    m.applyTravelState({ to: null, castMs: 0, remainingMs: 0, cooldownMs: 30_500 }, 0);
    // M6.3: the panel, the map and this check read one and the same rest.
    expect(m.rest(0)).toEqual({ seconds: 31, share: 0 });
    expect(m.rest(15_250)).toEqual({ seconds: 16, share: 0.5 });
    expect(m.rest(30_500)).toBeNull();
    expect(m.precheck('rakosna', 0)).toEqual({
      key: 'error.travel_cooldown',
      params: { seconds: 31 },
    });
    m.applyTravelState({ to: 'rakosna', castMs: 4000, remainingMs: 4000, cooldownMs: 0 }, 0);
    expect(m.precheck('rakosna', 0)).toEqual({ key: 'error.travel_busy' });
  });
});

describe('TravelModel respawn line', () => {
  const spawn = { x: 60, z: 140 };

  it('names a relocated respawn once, not the zone spawn, not too late', () => {
    const m = model();
    m.respawned(0);
    expect(m.respawnArrival(200, 200, 100, spawn)).toBeNull();
    expect(m.respawnArrival(393, 405, 200, spawn)).toEqual({
      key: 'ui.travel.respawn_at',
      params: { name: '«waystone.rakosna.name»' },
    });
    expect(m.respawnArrival(393, 405, 300, spawn)).toBeNull();
    m.respawned(1000);
    expect(m.respawnArrival(60, 140, 1100, spawn)).toBeNull();
    m.respawned(2000);
    expect(m.respawnArrival(393, 405, 2000 + RESPAWN_WATCH_MS + 1, spawn)).toBeNull();
  });
});

describe('nearestTo (M6.1)', () => {
  it('finds the stone from which a quest is nearest', () => {
    const stones = [
      { id: 'a', x: 0, z: 0 },
      { id: 'b', x: 100, z: 0 },
    ];
    expect(nearestTo({ x: 70, z: 10 }, stones)?.id).toBe('b');
    expect(nearestTo({ x: 70, z: 10 }, [])).toBeNull();
  });

  it('counts the way down from a castle: its court is not nearest to the foot of its cliff', () => {
    const stones = [
      { id: 'court', x: 50, z: 50 },
      { id: 'village', x: 50, z: -80 },
    ];
    const rect = { x: 0, z: 0, width: 100, depth: 100 };
    const wayIn = { x: -40, z: 110, from: { x: -500, z: -500, width: 1000, depth: 600 } };
    const under = { x: 50, z: -10 };
    expect(nearestTo(under, stones)?.id).toBe('court');
    expect(nearestTo(under, stones, [{ rect, wayIn }])?.id).toBe('village');
    // In the castle itself and on the side of its gate the way is straight.
    expect(nearestTo({ x: 50, z: 5 }, stones, [{ rect, wayIn }])?.id).toBe('court');
    expect(nearestTo({ x: 50, z: 130 }, stones, [{ rect, wayIn }])?.id).toBe('court');
  });
});
