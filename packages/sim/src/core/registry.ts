import type { GameModule } from './module';

export type ModuleRegistryErrorKind =
  | 'invalid_id'
  | 'duplicate_module'
  | 'missing_dependency'
  | 'dependency_cycle'
  | 'duplicate_command'
  | 'duplicate_system'
  | 'duplicate_component';

export class ModuleRegistryError extends Error {
  constructor(
    readonly kind: ModuleRegistryErrorKind,
    message: string,
    /** Module ids involved (e.g. the cycle path). */
    readonly modules: readonly string[] = [],
  ) {
    super(message);
    this.name = 'ModuleRegistryError';
  }
}

export interface ModuleRegistry {
  /** Throws `invalid_id` for a non-snake_case id and `duplicate_module` if the id is taken. */
  register(module: GameModule): void;
  has(id: string): boolean;
  get(id: string): GameModule | undefined;
  /**
   * Topologically sorted by dependsOn; ties go to the smallest module id, so the result does not
   * depend on registration order. Throws ModuleRegistryError
   * for missing dependencies, cycles, ids not prefixed `<module_id>.`, and duplicate command
   * types / system ids / component names.
   */
  resolve(): readonly GameModule[];
}

/** snake_case; a leading underscore marks non-game modules such as `_template`. */
const MODULE_ID = /^_?[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
const LOCAL_NAME = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

export function createModuleRegistry(modules: readonly GameModule[] = []): ModuleRegistry {
  const byId = new Map<string, GameModule>();

  const registry: ModuleRegistry = {
    register(module) {
      if (!MODULE_ID.test(module.id)) {
        throw new ModuleRegistryError('invalid_id', `module id "${module.id}" must be snake_case`, [
          module.id,
        ]);
      }
      if (byId.has(module.id)) {
        throw new ModuleRegistryError(
          'duplicate_module',
          `module "${module.id}" is registered twice`,
          [module.id],
        );
      }
      byId.set(module.id, module);
    },
    has: (id) => byId.has(id),
    get: (id) => byId.get(id),
    resolve() {
      const registered = [...byId.values()];
      checkDependencies(registered, byId);
      const ordered = topoSort(registered);
      checkContributions(ordered);
      return ordered;
    },
  };

  for (const module of modules) registry.register(module);
  return registry;
}

function checkDependencies(modules: readonly GameModule[], byId: Map<string, GameModule>): void {
  for (const module of modules) {
    for (const dep of module.dependsOn ?? []) {
      if (!byId.has(dep)) {
        throw new ModuleRegistryError(
          'missing_dependency',
          `module "${module.id}" depends on "${dep}", which is not registered`,
          [module.id, dep],
        );
      }
    }
  }
}

/**
 * Kahn's algorithm; among ready modules the smallest id (UTF-16 code-unit order, locale
 * independent) goes first. Registration order never affects the result, so reordering
 * GAME_MODULES cannot change system or subscription order.
 */
function topoSort(modules: readonly GameModule[]): GameModule[] {
  const byIdAsc = [...modules].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const pending = new Map(modules.map((m) => [m.id, new Set(m.dependsOn ?? [])]));
  const ordered: GameModule[] = [];
  while (ordered.length < modules.length) {
    const next = byIdAsc.find((m) => pending.get(m.id)?.size === 0);
    if (!next) {
      const cycle = findCycle(modules, pending);
      throw new ModuleRegistryError(
        'dependency_cycle',
        `module dependency cycle: ${cycle.join(' -> ')}`,
        cycle,
      );
    }
    ordered.push(next);
    pending.delete(next.id);
    for (const deps of pending.values()) deps.delete(next.id);
  }
  return ordered;
}

/** Path like [a, b, c, a] through the still-pending modules (each has an unresolved dep). */
function findCycle(modules: readonly GameModule[], pending: Map<string, Set<string>>): string[] {
  const start = modules.find((m) => pending.has(m.id));
  if (!start) return [];
  const path: string[] = [];
  let current = start.id;
  while (!path.includes(current)) {
    path.push(current);
    const deps = pending.get(current);
    // Every pending module has at least one pending dependency, so this always continues.
    current = deps ? ([...deps].find((d) => pending.has(d)) ?? current) : current;
  }
  return [...path.slice(path.indexOf(current)), current];
}

function checkContributions(modules: readonly GameModule[]): void {
  const owners = {
    command: new Map<string, string>(),
    system: new Map<string, string>(),
    component: new Map<string, string>(),
  };
  const kinds = {
    command: 'duplicate_command',
    system: 'duplicate_system',
    component: 'duplicate_component',
  } as const;

  const claim = (what: keyof typeof owners, name: string, moduleId: string): void => {
    const [prefix, local] = splitOnce(name);
    if (prefix !== moduleId || local === undefined || !LOCAL_NAME.test(local)) {
      throw new ModuleRegistryError(
        'invalid_id',
        `${what} "${name}" of module "${moduleId}" must be named "${moduleId}.<snake_case>"`,
        [moduleId],
      );
    }
    const owner = owners[what].get(name);
    if (owner !== undefined) {
      throw new ModuleRegistryError(
        kinds[what],
        `${what} "${name}" is defined by both "${owner}" and "${moduleId}"`,
        owner === moduleId ? [moduleId] : [owner, moduleId],
      );
    }
    owners[what].set(name, moduleId);
  };

  for (const module of modules) {
    for (const c of module.commands ?? []) claim('command', c.type, module.id);
    for (const s of module.systems ?? []) claim('system', s.id, module.id);
    for (const c of module.components ?? []) claim('component', c.name, module.id);
  }
}

function splitOnce(name: string): [string, string | undefined] {
  const i = name.indexOf('.');
  return i < 0 ? [name, undefined] : [name.slice(0, i), name.slice(i + 1)];
}
