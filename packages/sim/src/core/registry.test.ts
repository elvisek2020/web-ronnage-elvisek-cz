import { describe, expect, it } from 'vitest';
import type { GameModule } from './module';
import {
  createModuleRegistry,
  ModuleRegistryError,
  type ModuleRegistryErrorKind,
} from './registry';
import { defineComponent } from './types';

const mod = (
  id: string,
  dependsOn: string[] = [],
  extra: Partial<GameModule> = {},
): GameModule => ({
  id,
  dependsOn,
  ...extra,
});

const ids = (modules: readonly GameModule[]) => modules.map((m) => m.id);

function expectRegistryError(fn: () => unknown, kind: ModuleRegistryErrorKind, modules?: string[]) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ModuleRegistryError);
    const e = error as ModuleRegistryError;
    expect(e.kind).toBe(kind);
    if (modules) expect(e.modules).toEqual(modules);
    return e;
  }
  throw new Error(`expected ModuleRegistryError(${kind})`);
}

describe('ModuleRegistry', () => {
  it('sorts by dependsOn, ties by smallest id regardless of registration order', () => {
    const modules = [
      mod('loot', ['inventory', 'progression']),
      mod('stats'),
      mod('progression', ['stats']),
      mod('inventory'),
      mod('chat'),
    ];
    const expected = ['chat', 'inventory', 'stats', 'progression', 'loot'];
    expect(ids(createModuleRegistry(modules).resolve())).toEqual(expected);
    expect(ids(createModuleRegistry([...modules].reverse()).resolve())).toEqual(expected);
    expect(ids(createModuleRegistry([mod('beta'), mod('alpha')]).resolve())).toEqual([
      'alpha',
      'beta',
    ]);
  });

  it('resolves an empty registry and supports has/get/register', () => {
    const registry = createModuleRegistry();
    expect(registry.resolve()).toEqual([]);
    const stats = mod('stats');
    registry.register(stats);
    expect(registry.has('stats')).toBe(true);
    expect(registry.get('stats')).toBe(stats);
    expect(registry.get('combat')).toBeUndefined();
  });

  it('detects duplicate modules', () => {
    expectRegistryError(() => createModuleRegistry([mod('a'), mod('a')]), 'duplicate_module', [
      'a',
    ]);
  });

  it('detects missing dependencies', () => {
    const registry = createModuleRegistry([mod('loot', ['inventory'])]);
    const e = expectRegistryError(() => registry.resolve(), 'missing_dependency', [
      'loot',
      'inventory',
    ]);
    expect(e.message).toContain('"inventory"');
  });

  it('detects cycles and reports the path', () => {
    const registry = createModuleRegistry([
      mod('root'),
      mod('a', ['root', 'c']),
      mod('b', ['a']),
      mod('c', ['b']),
    ]);
    const e = expectRegistryError(() => registry.resolve(), 'dependency_cycle', [
      'a',
      'c',
      'b',
      'a',
    ]);
    expect(e.message).toContain('a -> c -> b -> a');
    expectRegistryError(
      () => createModuleRegistry([mod('self', ['self'])]).resolve(),
      'dependency_cycle',
      ['self', 'self'],
    );
  });

  it('rejects invalid ids', () => {
    expectRegistryError(() => createModuleRegistry([mod('Loot')]), 'invalid_id');
    expectRegistryError(() => createModuleRegistry([mod('loot-table')]), 'invalid_id');
    expect(() => createModuleRegistry([mod('_template'), mod('npc_shop')])).not.toThrow();

    const run = () => undefined;
    const badSystem = mod('loot', [], { systems: [{ id: 'combat.tick', phase: 'update', run }] });
    expectRegistryError(() => createModuleRegistry([badSystem]).resolve(), 'invalid_id', ['loot']);
    const badCommand = mod('loot', [], {
      commands: [{ type: 'loot.PickUp', handle: () => ({ ok: true }) }],
    });
    expectRegistryError(() => createModuleRegistry([badCommand]).resolve(), 'invalid_id');
    const badComponent = mod('loot', [], { components: [defineComponent('lootable')] });
    expectRegistryError(() => createModuleRegistry([badComponent]).resolve(), 'invalid_id');
  });

  it('detects duplicate commands, systems and components within a module', () => {
    const handle = () => ({ ok: true }) as const;
    const run = () => undefined;
    expectRegistryError(
      () =>
        createModuleRegistry([
          mod('a', [], {
            commands: [
              { type: 'a.go', handle },
              { type: 'a.go', handle },
            ],
          }),
        ]).resolve(),
      'duplicate_command',
      ['a'],
    );
    expectRegistryError(
      () =>
        createModuleRegistry([
          mod('a', [], {
            systems: [
              { id: 'a.tick', phase: 'update', run },
              { id: 'a.tick', phase: 'cleanup', run },
            ],
          }),
        ]).resolve(),
      'duplicate_system',
    );
    expectRegistryError(
      () =>
        createModuleRegistry([
          mod('a', [], { components: [defineComponent('a.c'), defineComponent('a.c')] }),
        ]).resolve(),
      'duplicate_component',
    );
  });
});
