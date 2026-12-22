import type { ContentBundle } from '@ronnage/content-schema';
import type { Clock } from './clock';
import type { EventBus } from './events';
import type { Rng } from './rng';
import type { World } from './world';

/**
 * Optional timing hook injected by the host (the server measures path searches with it, M2).
 * `measure` must call `fn` exactly once and return its result unchanged; the sim never reads the
 * measured time, so results stay deterministic with or without a profiler.
 */
export interface SimProfiler {
  measure<T>(section: string, fn: () => T): T;
}

/** Runs `fn` through `ctx.profiler` when one is injected (section ids: `<module_id>.<snake_case>`). */
export function profiled<T>(ctx: SimContext, section: string, fn: () => T): T {
  return ctx.profiler ? ctx.profiler.measure(section, fn) : fn();
}

/**
 * Host-injected keyed seed derivation (server: HMAC-SHA256 with a secret per-room key, never sent
 * to clients). Seeds streams whose other inputs a client can observe (tick, entity id), so their
 * outcomes cannot be predicted by recovering the public sim seed (security review, loot drops).
 * Must be a pure function of its arguments (deterministic for one key) and return a uint32.
 */
export interface KeyedSeeds {
  seed(stream: string, a: number, b: number): number;
}

/** Everything a system, command handler or subscriber may touch. No I/O, ever. */
export interface SimContext {
  readonly world: World;
  readonly bus: EventBus;
  readonly rng: Rng;
  readonly clock: Clock;
  readonly content: ContentBundle;
  /** Fixed tick length in ms (e.g. 100 at 10 Hz). */
  readonly tickMs: number;
  /** Host timing hook (absent in tests and the sim-runner). */
  readonly profiler?: SimProfiler;
  /** Host keyed seeds (absent in tests and the sim-runner: streams fall back to the sim seed). */
  readonly keyedSeeds?: KeyedSeeds;
}
