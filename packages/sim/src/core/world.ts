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
  /**
   * Entities having all given components, ascending by id. The list is a snapshot: whoever walks through it may add, remove and
   * destroy. As long as no entity got or lost one of the components, the next call returns the SAME list (never change it), so
   * the same list also means that nobody came or went; a replaced value is no change.
   */
  query(...defs: ComponentDef[]): readonly EntityId[];
}

/** The last answer for one list of components. */
interface CachedQuery {
  readonly stores: readonly Store[];
  /** `version` of each store when `result` was made. */
  readonly versions: number[];
  result: readonly EntityId[];
}

interface Store {
  readonly def: ComponentDef;
  readonly values: Map<EntityId, unknown>;
  /** Raised whenever an entity gets or loses the component, not when its value is replaced. */
  version: number;
  /** Answers for the lists of components that begin with this one. */
  readonly queries: CachedQuery[];
}

/** Entities in every one of the stores, ascending. */
function entitiesInAll(stores: readonly Store[]): EntityId[] {
  // Iterate the smallest store, check the rest, then sort (store order is insertion order).
  const smallest = stores.reduce((a, b) => (b.values.size < a.values.size ? b : a));
  const others = stores.filter((s) => s !== smallest);
  const result: EntityId[] = [];
  let last = -Infinity;
  let isAscending = true;
  // Plain loops: this may be thousands of creatures.
  next: for (const entity of smallest.values.keys()) {
    for (const { values } of others) if (!values.has(entity)) continue next;
    if (entity < last) isAscending = false;
    last = entity;
    result.push(entity);
  }
  return isAscending ? result : result.sort((a, b) => a - b);
}

/** Has any of the stores gained or lost an entity since the answer? Notes their versions of now. */
function isStale({ stores, versions }: CachedQuery): boolean {
  let stale = false;
  for (let i = 0; i < stores.length; i++) {
    const { version } = stores[i]!;
    if (version === versions[i]) continue;
    versions[i] = version;
    stale = true;
  }
  return stale;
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
  /** The same stores by the slot of their def, the way of every def made by `defineComponent`. */
  const bySlot: (Store | undefined)[] = [];

  const store = (def: ComponentDef): Store => {
    const known = def.slot === undefined ? undefined : bySlot[def.slot];
    if (known?.def === def) return known;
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
      for (const s of stores.values()) if (s.values.delete(entity)) s.version += 1;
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
      const added: Store = { def, values: new Map(), version: 0, queries: [] };
      stores.set(def.name, added);
      if (def.slot !== undefined) bySlot[def.slot] = added;
    },
    add(entity, def, value) {
      const s = store(def);
      assertAlive(entity, `add ${def.name}`);
      const before = s.values.size;
      s.values.set(entity, value);
      if (s.values.size !== before) s.version += 1;
    },
    get<T>(entity: EntityId, def: ComponentDef<T>) {
      return store(def).values.get(entity) as T | undefined;
    },
    require<T>(entity: EntityId, def: ComponentDef<T>) {
      const { values } = store(def);
      const value = values.get(entity);
      // One look for what is there, which is always.
      if (value === undefined && !values.has(entity)) {
        throw new Error(`entity ${entity} has no component "${def.name}"`);
      }
      return value as T;
    },
    has: (entity, def) => store(def).values.has(entity),
    remove(entity, def) {
      const s = store(def);
      if (s.values.delete(entity)) s.version += 1;
    },
    query(...defs) {
      if (defs.length === 0) return [...alive];
      const { queries } = store(defs[0]!);
      next: for (const cached of queries) {
        const { stores: asked } = cached;
        if (asked.length !== defs.length) continue;
        for (let i = 0; i < defs.length; i++) if (asked[i]!.def !== defs[i]) continue next;
        // A new array when somebody came or went: whoever walks through the old one keeps his snapshot.
        if (isStale(cached)) cached.result = entitiesInAll(asked);
        return cached.result;
      }
      const asked = defs.map(store);
      const result = entitiesInAll(asked);
      queries.push({ stores: asked, versions: asked.map(({ version }) => version), result });
      return result;
    },
  };
}
