/**
 * Test helpers for scenario tests (`@ronnage/sim/testing`). Pure, like the rest of sim;
 * never imported by production code.
 */
import { CONTENT_FORMAT_VERSION, type ContentBundle } from '@ronnage/content-schema';
import type { EmittedEvent, GameModule, Simulation, TickReport } from '../core';
import { createSimulation } from '../core';

/**
 * Smallest valid content bundle; scenario tests override only the sections they need.
 * Must track ContentBundleSchema (testing/fixtures.test.ts parses it to catch drift).
 */
export function createTestContent(overrides: Partial<ContentBundle> = {}): ContentBundle {
  return {
    format_version: CONTENT_FORMAT_VERSION,
    mobs: {},
    items: {},
    skills: {},
    drop_tables: {},
    zones: {},
    classes: {},
    shops: {},
    balance: {
      xp_curve: { base: 100, exponent: 2, max_level: 10 },
      inventory: { slots: 20 },
      currency: { id: 'currency.test_coin', name_key: 'currency.test_coin.name' },
    },
    i18n: { cs: {} },
    ...overrides,
  };
}

export interface TestSimulationOptions {
  modules: readonly GameModule[];
  seed?: number;
  tickMs?: number;
  content?: ContentBundle;
}

/** `createSimulation` with test defaults: seed 42, 100 ms ticks, `createTestContent()`. */
export function createTestSimulation(options: TestSimulationOptions): Simulation {
  return createSimulation({
    modules: options.modules,
    seed: options.seed ?? 42,
    tickMs: options.tickMs ?? 100,
    content: options.content ?? createTestContent(),
  });
}

/** Steps `ticks` times and returns the reports. */
export function runTicks(sim: Simulation, ticks: number): TickReport[] {
  return Array.from({ length: ticks }, () => sim.step());
}

/** Flattened event log of the given reports, in emission order. */
export function eventLog(reports: readonly TickReport[]): EmittedEvent[] {
  return reports.flatMap((r) => r.events);
}
