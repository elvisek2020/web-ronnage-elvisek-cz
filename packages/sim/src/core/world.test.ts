import { describe, expect, it } from 'vitest';
import { createEventBus, type EmittedEvent } from './events';
import { createRng } from './rng';
import { defineComponent, type ComponentDef, type EntityId } from './types';
import { createWorld, type World } from './world';

const Position = defineComponent<{ x: number; z: number }>('test.position');
const Health = defineComponent<{ hp: number }>('test.health');
const Tag = defineComponent<true>('test.tag');

function setup() {
  const world = createWorld();
  for (const def of [Position, Health, Tag]) world.registerComponent(def);
  return world;
}

describe('World', () => {
  it('allocates ids from 1 and never reuses them', () => {
    const world = setup();
    const a = world.createEntity();
    const b = world.createEntity();
    world.destroyEntity(a);
    const c = world.createEntity();
    expect([a, b, c]).toEqual([1, 2, 3]);
    expect(world.exists(a)).toBe(false);
    expect(world.entities()).toEqual([2, 3]);
    expect(world.entityCount).toBe(2);
  });

  it('stores, replaces and removes typed components', () => {
    const world = setup();
    const e = world.createEntity();
    world.add(e, Position, { x: 1, z: 2 });
    expect(world.get(e, Position)).toEqual({ x: 1, z: 2 });
    world.add(e, Position, { x: 3, z: 4 });
    expect(world.require(e, Position)).toEqual({ x: 3, z: 4 });
    expect(world.has(e, Health)).toBe(false);
    expect(world.get(e, Health)).toBeUndefined();
    expect(() => world.require(e, Health)).toThrow(/no component "test.health"/);
    world.remove(e, Position);
    expect(world.has(e, Position)).toBe(false);
  });

  it('destroyEntity drops all components and ignores unknown ids', () => {
    const world = setup();
    const e = world.createEntity();
    world.add(e, Health, { hp: 5 });
    world.destroyEntity(e);
    world.destroyEntity(e);
    world.destroyEntity(999);
    expect(world.has(e, Health)).toBe(false);
    expect(world.query(Health)).toEqual([]);
  });

  it('query returns entities having all components, ascending by id', () => {
    const world = setup();
    const [a, b, c, d] = [1, 2, 3, 4].map(() => world.createEntity()) as [
      number,
      number,
      number,
      number,
    ];
    // Add in non-ascending order to prove the result is sorted, not insertion-ordered.
    world.add(d, Health, { hp: 1 });
    world.add(b, Health, { hp: 1 });
    world.add(a, Health, { hp: 1 });
    world.add(d, Position, { x: 0, z: 0 });
    world.add(a, Position, { x: 0, z: 0 });
    world.add(c, Position, { x: 0, z: 0 });
    world.add(d, Tag, true);
    expect(world.query(Health)).toEqual([a, b, d]);
    expect(world.query(Position, Health)).toEqual([a, d]);
    expect(world.query(Position, Health, Tag)).toEqual([d]);
    expect(world.query()).toEqual([a, b, c, d]);
  });

  it('requires registration and rejects name clashes', () => {
    const world = createWorld();
    const e = world.createEntity();
    expect(() => world.add(e, Position, { x: 0, z: 0 })).toThrow(/not registered/);
    expect(() => world.query(Position)).toThrow(/not registered/);
    world.registerComponent(Position);
    world.registerComponent(Position);
    expect(() => world.registerComponent(defineComponent('test.position'))).toThrow(
      /already registered/,
    );
    // A look-alike def with the same name is not the registered one.
    expect(() => world.get(e, defineComponent('test.position'))).toThrow(/not registered/);
  });

  it('rejects components on dead entities', () => {
    const world = setup();
    expect(() => world.add(42, Health, { hp: 1 })).toThrow(/does not exist/);
  });

  it('emits lifecycle events when given a bus', () => {
    const bus = createEventBus();
    const log: EmittedEvent[] = [];
    bus.onAny((e) => log.push(e));
    const world = createWorld(bus);
    world.registerComponent(Health);
    const e = world.createEntity();
    world.add(e, Health, { hp: 1 });
    bus.on('entity.destroyed', ({ entity }) => {
      // Listeners see the entity already gone.
      expect(world.exists(entity)).toBe(false);
    });
    world.destroyEntity(e);
    world.destroyEntity(e);
    expect(log).toEqual([
      { type: 'entity.created', payload: { entity: 1 } },
      { type: 'entity.destroyed', payload: { entity: 1 } },
    ]);
  });
});

/** The answer without any memory: asked entity by entity. */
const freshly = (world: World, ...defs: ComponentDef[]): EntityId[] =>
  world.entities().filter((entity) => defs.every((def) => world.has(entity, def)));

describe('a query that is remembered', () => {
  it('is the same list until somebody comes or goes', () => {
    const world = setup();
    const [a, b] = [world.createEntity(), world.createEntity()];
    world.add(a, Position, { x: 0, z: 0 });
    world.add(b, Health, { hp: 1 });
    const first = world.query(Position);
    world.add(a, Position, { x: 5, z: 5 }); // replaced, nobody new
    world.add(a, Health, { hp: 1 }); // not asked about
    world.remove(b, Position); // had none
    expect(world.query(Position)).toBe(first);
    world.add(b, Position, { x: 1, z: 1 });
    expect(world.query(Position)).toEqual([a, b]);
    // The snapshot of before is left alone.
    expect(first).toEqual([a]);
    world.destroyEntity(a);
    expect(world.query(Position)).toEqual([b]);
  });

  it('notices whoever left and came back in between', () => {
    const world = setup();
    const a = world.createEntity();
    world.add(a, Position, { x: 0, z: 0 });
    const first = world.query(Position);
    world.remove(a, Position);
    world.add(a, Position, { x: 9, z: 9 });
    expect(world.query(Position)).toEqual([a]);
    expect(world.query(Position)).not.toBe(first);
  });

  it('keeps the lists of two worlds and of every order of components apart', () => {
    const [one, two] = [setup(), setup()];
    one.add(one.createEntity(), Tag, true);
    expect(one.query(Tag)).toEqual([1]);
    expect(two.query(Tag)).toEqual([]);
    expect(one.query(Tag, Health)).toEqual([]);
    expect(one.query(Health, Tag)).toEqual([]);
    one.add(1, Health, { hp: 1 });
    expect(one.query(Tag, Health)).toEqual([1]);
    expect(one.query(Health, Tag)).toEqual([1]);
    expect(one.query(Tag, Tag)).toEqual([1]);
  });

  it('works for a def without a slot too', () => {
    const world = setup();
    const Plain: ComponentDef<number> = { name: 'test.plain' };
    expect(() => world.query(Plain)).toThrow(/not registered/);
    world.registerComponent(Plain);
    world.add(world.createEntity(), Plain, 7);
    expect(world.get(1, Plain)).toBe(7);
    expect(world.query(Plain)).toEqual([1]);
    expect(() => world.query(Plain, { name: 'test.plain' })).toThrow(/not registered/);
  });

  it('answers like a fresh one in a long random life, also while somebody walks through it', () => {
    const lists: ComponentDef[][] = [
      [Position],
      [Health],
      [Tag],
      [Position, Health],
      [Health, Position],
      [Tag, Position, Health],
    ];
    for (let seed = 1; seed <= 5; seed++) {
      const world = setup();
      const rng = createRng(seed);
      const defs = [Position, Health, Tag] as ComponentDef[];
      for (let i = 0; i < 20; i++) world.createEntity();
      const anybody = (): EntityId => rng.pick(world.entities());
      const change = (): void => {
        const entity = anybody();
        const def = defs[rng.int(0, 2)] as ComponentDef;
        const what = rng.int(0, 9);
        if (what === 0) {
          world.destroyEntity(entity);
          world.createEntity();
        } else if (what <= 4) world.remove(entity, def);
        else world.add(entity, def, {});
      };
      for (let round = 0; round < 400; round++) {
        change();
        for (const list of lists) expect(world.query(...list)).toEqual(freshly(world, ...list));
        const list = lists[rng.int(0, lists.length - 1)] as ComponentDef[];
        const before = freshly(world, ...list);
        const walked: EntityId[] = [];
        for (const entity of world.query(...list)) {
          walked.push(entity);
          change();
          world.query(...list);
        }
        expect(walked).toEqual(before);
      }
    }
  });
});
