/**
 * `aoi.update` remembers the last tick and skips whom nothing changed for. Here a zone lives through a long random time and
 * after every tick the picture is compared with one computed from nothing, the way it was before there was a memory.
 */
import { describe, expect, it } from 'vitest';
import { createRng, type EntityId, type World } from '../../core';
import {
  createTestSimulation,
  createWorldTestContent,
  eventLog,
  spawnWorldPlayer,
  WORLD_TEST_MODULES,
} from '../../testing';
import { Player, Private } from '../presence';
import { Position } from '../spatial';
import { AoiCell, aoiModule, AoiObserver, aoiStats, mayMeet } from './index';

const [SIZE, RADIUS, HYSTERESIS] = [32, 1, 2];

const newSim = () =>
  createTestSimulation({
    modules: [aoiModule, ...WORLD_TEST_MODULES],
    content: createWorldTestContent(),
  });

/** The cell of everybody, from the cells of the tick before (`cells` is brought up to date). */
function cellsFromNothing(world: World, cells: Map<EntityId, AoiCell>): void {
  for (const entity of cells.keys()) if (!world.has(entity, Position)) cells.delete(entity);
  for (const entity of world.query(Position)) {
    const { x, z } = world.require(entity, Position);
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    const old = cells.get(entity);
    const isInside =
      old !== undefined &&
      x >= old.cx * SIZE - HYSTERESIS &&
      x < (old.cx + 1) * SIZE + HYSTERESIS &&
      z >= old.cz * SIZE - HYSTERESIS &&
      z < (old.cz + 1) * SIZE + HYSTERESIS;
    if (!isInside) cells.set(entity, { cx: Math.floor(x / SIZE), cz: Math.floor(z / SIZE) });
  }
}

const sightFromNothing = (
  world: World,
  cells: Map<EntityId, AoiCell>,
  observer: EntityId,
): EntityId[] => {
  const at = cells.get(observer)!;
  return [...cells.keys()]
    .filter((entity) => {
      const { cx, cz } = cells.get(entity)!;
      const isNear = Math.abs(cx - at.cx) <= RADIUS && Math.abs(cz - at.cz) <= RADIUS;
      return isNear && (!world.has(entity, Private) || mayMeet(world, observer, entity));
    })
    .sort((a, b) => a - b);
};

const statsFromNothing = (world: World) => {
  const tracked = world.query(AoiCell);
  const cells = tracked.map((entity) => {
    const { cx, cz } = world.require(entity, AoiCell);
    return `${cx}:${cz}`;
  });
  return {
    tracked: tracked.length,
    occupiedCells: new Set(cells).size,
    observers: world.query(AoiObserver).length,
  };
};

describe('the memory of aoi.update', () => {
  it.each([1, 2, 3, 4])('a random life looks the same as without it (seed %i)', (seed) => {
    const sim = newSim();
    const { world } = sim;
    const rng = createRng(seed);
    const place = () => ({ x: rng.float(1, 230), z: rng.float(1, 230), heading: 0 });
    const names = ['a', 'b', 'c', 'd', 'e', 'f'];
    for (const name of names) spawnWorldPlayer(sim, name, { x: rng.float(20, 60), z: 50 });
    const things: EntityId[] = [];
    const cells = new Map<EntityId, AoiCell>();
    const seen = new Map<EntityId, EntityId[]>();
    for (const entity of world.query(AoiCell)) cells.set(entity, world.require(entity, AoiCell));
    for (const entity of world.query(AoiObserver)) {
      seen.set(entity, [...world.require(entity, AoiObserver).visible]);
    }
    const drop = (entity: EntityId) => {
      world.destroyEntity(entity);
      for (const [observer, list] of seen) {
        seen.set(
          observer,
          list.filter((other) => other !== entity),
        );
      }
    };
    let changes = 0;

    for (let tick = 0; tick < 400; tick++) {
      // Long quiet times in between: that is when an observer is skipped.
      for (let i = tick % 40 < 25 ? rng.int(0, 5) : 0; i > 0; i--) {
        const entity = things.length > 0 ? rng.pick(things) : 0;
        const what = rng.int(0, 11);
        if (what <= 2 || !world.exists(entity)) {
          const thing = world.createEntity();
          world.add(thing, Position, place());
          if (rng.chance(0.3)) world.add(thing, Private, { characterIds: [rng.pick(names)] });
          things.push(thing);
        } else if (what === 3) drop(entity);
        else if (what === 4) world.add(entity, Position, place());
        else if (what === 5) world.remove(entity, Position);
        else if (what === 6) {
          const characterIds = [rng.pick(names), rng.pick(names)];
          world.add(entity, Private, { characterIds });
        } else if (what === 7) world.remove(entity, Private);
        else if (what === 8) world.add(entity, Position, { x: NaN, z: 1, heading: 0 });
        else {
          const walker = what === 9 ? entity : rng.pick(world.query(Player));
          const from = world.get(walker, Position);
          if (!from || !Number.isFinite(from.x)) continue;
          const [x, z] = [from.x + rng.float(-12, 12), from.z + rng.float(-12, 12)];
          world.add(walker, Position, { x, z, heading: 0 });
        }
        if (rng.chance(0.2)) expect(aoiStats(world)).toEqual(statsFromNothing(world));
      }

      const report = sim.step();
      cellsFromNothing(world, cells);
      expect(new Map(world.query(AoiCell).map((e) => [e, world.require(e, AoiCell)]))).toEqual(
        new Map([...cells].sort(([a], [b]) => a - b)),
      );
      const events: unknown[] = [];
      for (const observer of world.query(AoiObserver)) {
        const before = seen.get(observer) ?? [];
        const now = sightFromNothing(world, cells, observer);
        for (const e of before) if (!now.includes(e)) events.push(['aoi.left', observer, e]);
        for (const e of now) if (!before.includes(e)) events.push(['aoi.entered', observer, e]);
        expect(world.require(observer, AoiObserver).visible).toEqual(now);
        seen.set(observer, now);
      }
      const told = eventLog([report]).flatMap((event) =>
        event.type === 'aoi.left' || event.type === 'aoi.entered'
          ? [[event.type, event.payload.observer, event.payload.entity]]
          : [],
      );
      expect(told).toEqual(events);
      changes += events.length;
      expect(aoiStats(world)).toEqual(statsFromNothing(world));
    }
    expect(changes).toBeGreaterThan(100);
  });

  it('a crowd around the corner of four cells is seen in the order of ids', () => {
    const sim = newSim();
    const { world } = sim;
    const rng = createRng(5);
    const alfa = spawnWorldPlayer(sim, 'a', { x: 64, z: 64 });
    for (let i = 0; i < 200; i++) {
      const [x, z] = [rng.float(40, 90), rng.float(40, 90)];
      world.add(world.createEntity(), Position, { x, z, heading: 0 });
      if (i % 25 !== 0) continue;
      sim.step();
      expect(world.require(alfa, AoiObserver).visible).toEqual(world.query(AoiCell));
    }
  });

  it('a question in the middle of an update changes nothing for the observers still to come', () => {
    const picturesOf = (isAsked: boolean) => {
      const sim = newSim();
      const { world, bus } = sim;
      const seers = ['a', 'b'].map((name) => spawnWorldPlayer(sim, name, { x: 50, z: 50 }));
      const [walker, victim] = [world.createEntity(), world.createEntity()];
      for (const entity of [walker, victim])
        world.add(entity, Position, { x: 40, z: 40, heading: 0 });
      sim.step();
      bus.on('aoi.left', ({ entity }) => {
        if (entity !== walker) return;
        world.destroyEntity(victim);
        if (isAsked) expect(aoiStats(world)).toEqual(statsFromNothing(world));
      });
      world.add(walker, Position, { x: 200, z: 200, heading: 0 });
      return [1, 2].map(() => {
        sim.step();
        return seers.map((seer) => world.require(seer, AoiObserver).visible.includes(victim));
      });
    };
    // `b` is looked at after the end of the victim and still sees who was there at the beginning of the update.
    expect(picturesOf(false)).toEqual([
      [false, true],
      [false, false],
    ]);
    expect(picturesOf(true)).toEqual(picturesOf(false));
  });

  it('writes nothing for whom nothing changed', () => {
    const sim = newSim();
    const { world } = sim;
    const alfa = spawnWorldPlayer(sim, 'a', { x: 50, z: 50 });
    const picture = world.require(alfa, AoiObserver);
    world.add(alfa, Position, { x: 51, z: 50, heading: 0 });
    sim.step();
    expect(world.require(alfa, AoiObserver)).toBe(picture);
  });
});
