// Probe: the determinism rules are active for packages/sim and catch wall-clock / entropy use.
import { ESLint, Linter } from 'eslint';
import { describe, expect, it } from 'vitest';
import { SIM_RESTRICTED_GLOBALS, SIM_RESTRICTED_PROPERTIES } from './index.js';

const rootDir = new URL('../../', import.meta.url).pathname;

const rules = {
  'no-restricted-globals': ['error', ...SIM_RESTRICTED_GLOBALS],
  'no-restricted-properties': ['error', ...SIM_RESTRICTED_PROPERTIES],
};

describe('sim determinism lint rules', () => {
  it.each([
    'packages/sim/src/core/world.ts',
    'packages/sim/src/modules/_template/systems.ts',
    'tools/sim-runner/src/index.ts',
    'tools/sim-runner/src/scenario.ts',
    'tools/sim-runner/src/invariants.ts',
  ])('are enabled for %s', async (file) => {
    const config = await new ESLint({ cwd: rootDir }).calculateConfigForFile(file);
    expect(config.rules['no-restricted-globals']?.[0]).toBe(2);
    expect(config.rules['no-restricted-properties']?.[0]).toBe(2);
  });

  it('are not enabled for the sim-runner CLI', async () => {
    const config = await new ESLint({ cwd: rootDir }).calculateConfigForFile(
      'tools/sim-runner/src/cli.ts',
    );
    expect(config.rules['no-restricted-globals']).toBeUndefined();
  });

  it('are not enabled for the server', async () => {
    const config = await new ESLint({ cwd: rootDir }).calculateConfigForFile(
      'apps/server/src/index.ts',
    );
    expect(config.rules['no-restricted-globals']).toBeUndefined();
  });

  it.each([
    'export const t = Date.now();',
    'export const d = new Date();',
    'export const r = Math.random();',
    'export const p = performance.now();',
    'setTimeout(() => {}, 1);',
    'export const u = crypto.randomUUID();',
    'export const g = globalThis.Date.now();',
    'export const e = process.env.SEED;',
  ])('reject %s', (code) => {
    const messages = new Linter().verify(code, {
      languageOptions: { ecmaVersion: 2024, sourceType: 'module' },
      rules,
    });
    expect(messages.length).toBeGreaterThan(0);
  });

  it('allow the injected clock and rng', () => {
    const code = 'export const run = (ctx) => ctx.clock.nowMs + ctx.rng.next();';
    const messages = new Linter().verify(code, {
      languageOptions: { ecmaVersion: 2024, sourceType: 'module' },
      rules,
    });
    expect(messages).toEqual([]);
  });
});
