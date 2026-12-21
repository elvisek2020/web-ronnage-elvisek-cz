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
}
