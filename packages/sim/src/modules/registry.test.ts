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

  it('runs headless with the test content', () => {
    const sim = createTestSimulation({ modules: GAME_MODULES });
    expect(() => runTicks(sim, 100)).not.toThrow();
  });
});
