/** P1 (docs/milestones/T1.md §7.3): the find of the day through the ordinary channel of an object. Invented finds, never the real content. */
import { FIND_OBJECT_ID, type ContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../core';
import { contextOf, runTicks, TEST_TIDE } from '../../testing';
import { questWorld, type QuestWorld } from '../../testing/quest-world';
import { WORLD_TEST_ZONE_ID } from '../../testing/world-fixture';
import {
  DISCOVERY_COMMANDS,
  findPlaceOfDay,
  findsOf,
  openFindOf,
  type StoredFind,
} from '../discovery';
import { applyDamage } from '../vitals';
import { QUESTS_COMMANDS } from './index';

const IDS = ['boot', 'gull', 'lid'];
const PLACES = [
  { x: 60, z: 30 },
  { x: 80, z: 30 },
  { x: 100, z: 30 },
  { x: 120, z: 30 },
];
const DAY = (n: number) => `2026-12-${String(n).padStart(2, '0')}`;
const withFinds = (content: ContentBundle): ContentBundle => {
  const zone = content.zones[WORLD_TEST_ZONE_ID]!;
  const finds = { ids: IDS, places: PLACES, shelf: { x: 10, z: 10 } };
  return {
    ...content,
    zones: { ...content.zones, [zone.id]: { ...zone, tide: { ...TEST_TIDE, finds } } },
  };
};

const start = () => questWorld({ change: withFinds, day: DAY(1) });
const placeOf = (day: string) => PLACES[findPlaceOfDay(day, PLACES.length)]!;
const restore = (world: QuestWorld, entity: EntityId, finds: StoredFind[], unknown?: true) =>
  world.run(DISCOVERY_COMMANDS.restore, null, {
    entity,
    ...{ waystones: [], landmarks: [], finds },
    ...(unknown && { unknown }),
  });
const newDay = (world: QuestWorld, day: string) =>
  world.run(QUESTS_COMMANDS.dayChanged, null, { day });
const dig = (world: QuestWorld, entity: EntityId) =>
  world.run(QUESTS_COMMANDS.use, entity, { objectId: FIND_OBJECT_ID });
const idsOf = (world: QuestWorld, entity: EntityId) => findsOf(world.sim.world, entity).ids;
const found = (world: QuestWorld) =>
  world.log.flatMap((event) => (event.type === 'discovery.found' ? [event.payload] : []));
const ends = (world: QuestWorld) =>
  world.log.flatMap((event) =>
    event.type === 'quests.use_ended' ? [(event.payload as { reason: string }).reason] : [],
  );
/** Long enough for the channel. */
const DUG = 40;

describe('the find of the day', () => {
  it('is dug out like any object, needs no quest log, and is there once a day', () => {
    const world = start();
    const player = world.spawn('char-a', placeOf(DAY(1)));
    expect(dig(world, player)).toEqual({ ok: true });
    expect(dig(world, player)).toEqual({ ok: false, reason: 'busy' });
    runTicks(world.sim, DUG);
    expect(found(world)).toEqual([
      { entity: player, kind: 'find', id: 'boot', xp: 0, day: DAY(1) },
    ]);
    expect(ends(world)).toEqual(['done']);
    expect(dig(world, player)).toEqual({ ok: false, reason: 'not_needed' });
  });

  it('comes in the order of the content, one a day also after days away, until all are there', () => {
    const world = start();
    const got: string[][] = [];
    for (const day of [1, 2, 9, 10]) {
      newDay(world, DAY(day));
      const player = world.spawn(`char-${day}`, placeOf(DAY(day)));
      restore(world, player, got.at(-1)?.map((id) => ({ id, day: DAY(day - 1) })) ?? []);
      dig(world, player);
      runTicks(world.sim, DUG);
      got.push([...idsOf(world, player)]);
      // The full collection leaves nothing on the sand.
      expect(openFindOf(contextOf(world.sim), player, DAY(day + 1))?.id).toBe(IDS[got.length]);
    }
    expect(got).toEqual([
      ['boot'],
      ['boot', 'gull'],
      ['boot', 'gull', 'lid'],
      ['boot', 'gull', 'lid'],
    ]);
    expect(found(world).map(({ id }) => id)).toEqual(['boot', 'gull', 'lid']);
  });

  it('two characters have one each at the same place', () => {
    const world = start();
    const [a, b] = ['char-a', 'char-b'].map((id) => world.spawn(id, placeOf(DAY(1)))) as [
      EntityId,
      EntityId,
    ];
    dig(world, a);
    dig(world, b);
    runTicks(world.sim, DUG);
    expect([idsOf(world, a), idsOf(world, b)]).toEqual([['boot'], ['boot']]);
  });

  it('from too far, by a dead one or while nobody knows what is stored: no', () => {
    const world = start();
    const { x, z } = placeOf(DAY(1));
    const player = world.spawn('char-a', { x: x + 4, z });
    expect(dig(world, player)).toEqual({ ok: false, reason: 'too_far' });
    const other = world.spawn('char-b', { x, z });
    restore(world, other, [], true);
    expect(dig(world, other)).toEqual({ ok: false, reason: 'unavailable' });
    expect(openFindOf(contextOf(world.sim), other, DAY(1))).toBeNull();
    // Read at last: today's is there already, so nothing comes twice.
    restore(world, other, [{ id: 'boot', day: DAY(1) }]);
    expect(dig(world, other)).toEqual({ ok: false, reason: 'not_needed' });
    const third = world.spawn('char-c', { x, z });
    applyDamage(contextOf(world.sim), third, 100_000, null);
    expect(dig(world, third)).toEqual({ ok: false, reason: 'dead' });
  });

  it('the day that changes under the hands takes the thing with it and gives the next one elsewhere', () => {
    const world = start();
    const player = world.spawn('char-a', placeOf(DAY(1)));
    dig(world, player);
    runTicks(world.sim, 5);
    newDay(world, DAY(2));
    runTicks(world.sim, DUG);
    expect([found(world), ends(world)]).toEqual([[], ['cancelled']]);
    expect(dig(world, player)).toEqual({ ok: false, reason: 'too_far' });
    expect(openFindOf(contextOf(world.sim), player, DAY(2))).toMatchObject({
      id: 'boot',
      ...placeOf(DAY(2)),
    });
  });

  it('a clock that goes back gives nothing again', () => {
    const world = start();
    const player = world.spawn('char-a', placeOf(DAY(1)));
    restore(world, player, [{ id: 'boot', day: DAY(2) }]);
    expect(dig(world, player)).toEqual({ ok: false, reason: 'not_needed' });
    expect(openFindOf(contextOf(world.sim), player, '')).toBeNull();
    expect(openFindOf(contextOf(world.sim), player, DAY(3))?.id).toBe('gull');
  });

  it('a zone without finds has none', () => {
    const world = questWorld({ day: DAY(1) });
    const player = world.spawn('char-a', placeOf(DAY(1)));
    expect(dig(world, player)).toEqual({ ok: false, reason: 'not_needed' });
  });
});

describe('the place of a day', () => {
  it('goes round all of them, far apart, also over a new year and a leap day', () => {
    const month = (name: string, from: number, to: number) =>
      Array.from(
        { length: to - from + 1 },
        (_, i) => `${name}-${String(from + i).padStart(2, '0')}`,
      );
    const days = [
      ...month('2027-12', 20, 31),
      ...month('2028-01', 1, 31),
      ...month('2028-02', 1, 29),
      ...month('2028-03', 1, 9),
    ];
    const places = days.map((day) => findPlaceOfDay(day, 16));
    for (let i = 0; i + 16 <= places.length; i += 1)
      expect(new Set(places.slice(i, i + 16)).size).toBe(16);
    expect(new Set(places.slice(1).map((place, i) => (place - places[i]! + 16) % 16))).toEqual(
      new Set([7]),
    );
    expect(findPlaceOfDay('2028-02-29', 16)).toBe((findPlaceOfDay('2028-02-28', 16) + 7) % 16);
    expect(findPlaceOfDay('2028-03-01', 16)).toBe((findPlaceOfDay('2028-02-28', 16) + 14) % 16);
    expect([findPlaceOfDay('2026-12-26', 1), findPlaceOfDay('2026-12-26', 7)]).toEqual([
      0,
      expect.any(Number),
    ]);
  });
});
