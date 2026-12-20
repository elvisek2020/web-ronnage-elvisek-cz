import { describe, expect, it } from 'vitest';
import { createEventBus, type EmittedEvent } from './events';
import { defineComponent } from './types';
import { createWorld } from './world';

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
