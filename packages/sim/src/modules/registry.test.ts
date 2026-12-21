import { describe, expect, it } from 'vitest';
import { createModuleRegistry } from '../core';
import { createTestSimulation, runTicks } from '../testing';
import { templateModule } from './_template';
import { GAME_MODULES } from './registry';

describe('GAME_MODULES', () => {
  it('resolves without errors and does not include the template', () => {
    const resolved = createModuleRegistry(GAME_MODULES).resolve();
    expect(resolved).toHaveLength(GAME_MODULES.length);
    expect(GAME_MODULES).not.toContain(templateModule);
  });

  it('resolves spatial before presence whatever the list order', () => {
    const ids = (modules: typeof GAME_MODULES) =>
      createModuleRegistry(modules)
        .resolve()
        .map((m) => m.id);
    for (const order of [GAME_MODULES, [...GAME_MODULES].reverse()]) {
      const resolved = ids(order);
      expect(resolved).toContain('spatial');
      expect(resolved).toContain('presence');
      expect(resolved.indexOf('spatial')).toBeLessThan(resolved.indexOf('presence'));
    }
  });

  it('resolves the M4 module order whatever the list order', () => {
    // Kahn's algorithm with ties by id: movement and presence both only need spatial, so the
    // smaller id (movement) goes first; aoi needs presence; vitals needs presence, combat needs
    // vitals, spawn needs vitals (tie with combat broken by id), ai needs combat and spawn;
    // progression (M4) needs presence, vitals and spawn (tie with ai broken by id); locomotion
    // (M4.5) needs movement, presence, vitals and combat (tie with spawn broken by id); gm (M4.7)
    // needs spatial, movement and presence (tie with vitals broken by id).
    for (const order of [GAME_MODULES, [...GAME_MODULES].reverse()]) {
      const resolved = createModuleRegistry(order)
        .resolve()
        .map((m) => m.id);
      expect(resolved).toEqual([
        'spatial',
        'movement',
        'presence',
        'aoi',
        'gm',
        'vitals',
        'combat',
        'locomotion',
        'spawn',
        'ai',
        'progression',
      ]);
    }
  });

  it('registers the systems of the M3 phase table (M3.md §5.0)', () => {
    const sim = createTestSimulation({ modules: GAME_MODULES });
    const systems = sim.modules.flatMap((m) =>
      (m.systems ?? []).map((s) => [s.id, s.phase, s.order ?? 0]),
    );
    const phases = ['commands', 'pre_update', 'update', 'post_update'];
    const byPhaseAndOrder = [...systems].sort(
      (a, b) =>
        phases.indexOf(a[1] as string) - phases.indexOf(b[1] as string) ||
        (a[2] as number) - (b[2] as number),
    );
    expect(byPhaseAndOrder).toEqual([
      ['spawn.respawn', 'pre_update', 0],
      ['ai.think', 'pre_update', 10],
      ['locomotion.unlock', 'pre_update', 20],
      ['movement.advance', 'update', 0],
      ['movement.steer', 'update', 1],
      ['combat.update', 'update', 10],
      ['vitals.regen', 'post_update', -10],
      ['aoi.update', 'post_update', 0],
    ]);
  });

  it('runs headless with the test content', () => {
    const sim = createTestSimulation({ modules: GAME_MODULES });
    expect(() => runTicks(sim, 100)).not.toThrow();
  });
});
