/**
 * Headless simulation runner: N ticks, seeded RNG, pluggable invariants (PRD §12).
 * Pure apart from the CLI (src/cli.ts), so it is unit-testable.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import { createSimulation, type GameModule, type Simulation, type TickReport } from '@ronnage/sim';

/** Returns null when the invariant holds, otherwise a human-readable violation. */
export interface Invariant {
  id: string;
  check(sim: Simulation, report: TickReport): string | null;
}

export interface RunOptions {
  ticks: number;
  seed: number;
  tickMs: number;
  content: ContentBundle;
  modules: readonly GameModule[];
  invariants: readonly Invariant[];
  /** Optional scenario hook, e.g. spawn entities / enqueue commands before a tick. */
  beforeTick?: (sim: Simulation, tick: number) => void;
  /** Optional scenario hook after a tick, before the invariants (e.g. read command outcomes). */
  afterTick?: (sim: Simulation, report: TickReport) => void;
  /** Stop after this many violations (default 100) so a broken invariant cannot flood output. */
  maxViolations?: number;
  /** M5.1: checked after each tick (after the invariants); true ends the run early. */
  stopWhen?: (sim: Simulation) => boolean;
}

export interface InvariantViolation {
  tick: number;
  invariant: string;
  message: string;
}

export interface RunResult {
  /** Ticks actually completed (less than requested when the run stopped early). */
  ticks: number;
  violations: InvariantViolation[];
  eventCount: number;
  /**
   * FNV-1a (32-bit, hex) over every TickReport. Same seed + content + modules => same digest,
   * so it can be compared across machines and commits to spot nondeterminism.
   */
  digest: string;
}

/** Pseudo-invariant id used when the simulation itself throws. */
export const SIM_ERROR = 'sim_error';

/** Core invariants that hold for any module set. Modules can contribute more. */
export const DEFAULT_INVARIANTS: readonly Invariant[] = [
  {
    id: 'clock_consistent',
    check(sim, report) {
      const expectedMs = report.tick * sim.tickMs;
      if (report.tick !== sim.clock.tick || report.nowMs !== expectedMs) {
        return `report tick ${report.tick} / ${report.nowMs} ms, clock tick ${sim.clock.tick}, expected ${expectedMs} ms`;
      }
      return null;
    },
  },
  {
    id: 'entity_count_consistent',
    check({ world }) {
      const listed = world.entities().length;
      return world.entityCount === listed
        ? null
        : `entityCount ${world.entityCount} != ${listed} listed entities`;
    },
  },
  {
    id: 'entity_ids_ascending',
    check({ world }) {
      const ids = world.entities();
      const i = ids.findIndex((id, k) => k > 0 && id <= (ids[k - 1] as number));
      return i < 0 ? null : `entity ids not strictly ascending at index ${i}`;
    },
  },
];

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

function fnv1a(hash: number, text: string): number {
  let h = hash;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, FNV_PRIME);
  }
  return h >>> 0;
}

/** One digest for the runs of several simulations (R2.3, scenario `chain`). */
export const digestOf = (digests: readonly string[]): string =>
  digests.reduce(fnv1a, FNV_OFFSET).toString(16).padStart(8, '0');

const errorMessage = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

export function runSimulation(options: RunOptions): RunResult {
  const { ticks, invariants, beforeTick, afterTick, stopWhen, maxViolations = 100 } = options;
  if (!Number.isSafeInteger(ticks) || ticks < 0) {
    throw new RangeError(`ticks must be a non-negative integer, got ${ticks}`);
  }

  const sim = createSimulation(options);
  const violations: InvariantViolation[] = [];
  let hash = FNV_OFFSET;
  let eventCount = 0;
  let completed = 0;

  for (let tick = 1; tick <= ticks && violations.length < maxViolations; tick++) {
    let report: TickReport;
    try {
      beforeTick?.(sim, tick);
      report = sim.step();
      afterTick?.(sim, report);
    } catch (error) {
      violations.push({ tick, invariant: SIM_ERROR, message: errorMessage(error) });
      break;
    }
    completed = tick;
    eventCount += report.events.length;
    hash = fnv1a(hash, JSON.stringify(report));

    for (const invariant of invariants) {
      let message: string | null;
      try {
        message = invariant.check(sim, report);
      } catch (error) {
        message = `check threw ${errorMessage(error)}`;
      }
      if (message !== null) violations.push({ tick, invariant: invariant.id, message });
    }
    if (stopWhen?.(sim) === true) break;
  }

  return {
    ticks: completed,
    violations: violations.slice(0, maxViolations),
    eventCount,
    digest: hash.toString(16).padStart(8, '0'),
  };
}
