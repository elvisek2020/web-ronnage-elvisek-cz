import type { EventBus } from './events';
import type { ComponentDef, EntityId } from './types';

/**
 * ECS-lite store: entities are ids, components are typed records in per-component maps,
 * systems iterate queries. All iteration orders are ascending by EntityId (deterministic).
 */
export interface World {
  createEntity(): EntityId;
  /** Removes the entity and all its components. No-op for unknown ids. */
  destroyEntity(entity: EntityId): void;
  exists(entity: EntityId): boolean;
  readonly entityCount: number;
  entities(): EntityId[];

  /**
   * Components must be registered before use (createSimulation registers module components).
   * Registering the same def again is a no-op; a different def with a taken name throws.
   */
  registerComponent(def: ComponentDef): void;
  /** Sets (or replaces) the component; throws for unknown entities or unregistered components. */
  add<T>(entity: EntityId, def: ComponentDef<T>, value: T): void;
  get<T>(entity: EntityId, def: ComponentDef<T>): T | undefined;
  /** Like `get` but throws if missing. */
  require<T>(entity: EntityId, def: ComponentDef<T>): T;
  has(entity: EntityId, def: ComponentDef): boolean;
  remove(entity: EntityId, def: ComponentDef): void;
  /** Entities having all given components, ascending by id. */
  query(...defs: ComponentDef[]): EntityId[];
}

interface Store {
  readonly def: ComponentDef;
  readonly values: Map<EntityId, unknown>;
}

/**
 * When `bus` is given, emits `entity.created` after creation and `entity.destroyed` after the
 * entity and its components are gone.
 */
export function createWorld(bus?: EventBus): World {
  let nextId = 1;
  // Ids are allocated in ascending order and never reused, so Set insertion order is ascending.
  const alive = new Set<EntityId>();
  const stores = new Map<string, Store>();

  const store = (def: ComponentDef): Store => {
    const s = stores.get(def.name);
    if (!s || s.def !== def) {
      throw new Error(`component "${def.name}" is not registered`);
    }
    return s;
  };

  const assertAlive = (entity: EntityId, action: string): void => {
    if (!alive.has(entity)) throw new Error(`${action}: entity ${entity} does not exist`);
  };

  return {
    createEntity() {
      const entity = nextId++;
      alive.add(entity);
      bus?.emit('entity.created', { entity });
      return entity;
    },
    destroyEntity(entity) {
      if (!alive.delete(entity)) return;
      for (const s of stores.values()) s.values.delete(entity);
      bus?.emit('entity.destroyed', { entity });
    },
    exists: (entity) => alive.has(entity),
    get entityCount() {
      return alive.size;
    },
    entities: () => [...alive],

    registerComponent(def) {
      const existing = stores.get(def.name);
      if (existing?.def === def) return;
      if (existing) throw new Error(`component name "${def.name}" is already registered`);
      stores.set(def.name, { def, values: new Map() });
    },
    add(entity, def, value) {
      const s = store(def);
      assertAlive(entity, `add ${def.name}`);
      s.values.set(entity, value);
    },
    get<T>(entity: EntityId, def: ComponentDef<T>) {
      return store(def).values.get(entity) as T | undefined;
    },
    require<T>(entity: EntityId, def: ComponentDef<T>) {
      const s = store(def);
      if (!s.values.has(entity)) {
        throw new Error(`entity ${entity} has no component "${def.name}"`);
      }
      return s.values.get(entity) as T;
    },
    has: (entity, def) => store(def).values.has(entity),
    remove(entity, def) {
      store(def).values.delete(entity);
    },
    query(...defs) {
      if (defs.length === 0) return [...alive];
      const selected = defs.map(store);
      // Iterate the smallest store, check the rest, then sort (store order is insertion order).
      const smallest = selected.reduce((a, b) => (b.values.size < a.values.size ? b : a));
      const others = selected.filter((s) => s !== smallest);
      const result: EntityId[] = [];
      let last = -Infinity;
      let isAscending = true;
      // Plain loops: this is asked for thousands of creatures many times in every tick.
      next: for (const entity of smallest.values.keys()) {
        for (const { values } of others) if (!values.has(entity)) continue next;
        if (entity < last) isAscending = false;
        last = entity;
        result.push(entity);
      }
      return isAscending ? result : result.sort((a, b) => a - b);
    },
  };
}
