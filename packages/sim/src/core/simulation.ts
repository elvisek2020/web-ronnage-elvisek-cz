import type { ContentBundle } from '@ronnage/content-schema';
import { prettifyError } from 'zod';
import { createManualClock, type Clock } from './clock';
import { UNKNOWN_COMMAND, type Command, type CommandHandler, type CommandResult } from './commands';
import type { KeyedSeeds, SimContext, SimProfiler } from './context';
import { createEventBus, type EmittedEvent, type EventBus } from './events';
import type { GameModule } from './module';
import { createModuleRegistry } from './registry';
import { createRng, type Rng } from './rng';
import { createScheduler } from './scheduler';
import { createWorld, type World } from './world';

export interface SimulationOptions {
  modules: readonly GameModule[];
  content: ContentBundle;
  seed: number;
  /** Fixed tick length in ms (server: 1000 / TICK_RATE_HZ). */
  tickMs: number;
  /** Optional timing hook (`SimContext.profiler`); never changes results. */
  profiler?: SimProfiler;
  /** Optional keyed seed derivation (`SimContext.keyedSeeds`); deterministic for one key. */
  keyedSeeds?: KeyedSeeds;
}

export interface CommandOutcome {
  command: Command;
  result: CommandResult;
}

export interface TickReport {
  tick: number;
  nowMs: number;
  /** One entry per command dispatched this tick, in enqueue order. */
  commands: CommandOutcome[];
  /**
   * Every event emitted since the previous step, in emission order: events from this tick plus
   * any emitted between steps (e.g. the adapter spawning a player entity on join).
   */
  events: EmittedEvent[];
}

/**
 * Headless, deterministic simulation of one zone. Same seed + content + command sequence
 * => identical TickReports. Used by apps/server (ZoneRoom) and tools/sim-runner.
 */
export interface Simulation {
  readonly world: World;
  readonly bus: EventBus;
  readonly rng: Rng;
  readonly clock: Clock;
  readonly content: ContentBundle;
  /** Resolved (topologically sorted) modules. */
  readonly modules: readonly GameModule[];
  readonly tickMs: number;
  /** Queue a command for the next step (FIFO). */
  enqueue(command: Command): void;
  /**
   * Advance one tick: clock += tickMs, dispatch the commands queued before this call (FIFO;
   * commands enqueued during the step wait for the next one), run systems by phase.
   * Errors thrown by handlers or systems propagate (they are bugs); calling `step` from inside
   * a step throws.
   */
  step(): TickReport;
}

export class SimConfigError extends Error {
  override name = 'SimConfigError';
}

/**
 * Resolves modules (ModuleRegistry, throws ModuleRegistryError), validates module
 * contentSchemas (throws SimConfigError), registers components and systems, then calls
 * `subscribe` in resolved order.
 */
export function createSimulation(options: SimulationOptions): Simulation {
  const { content, seed, tickMs } = options;
  if (!Number.isFinite(tickMs) || tickMs <= 0) {
    throw new SimConfigError(`tickMs must be a finite number > 0, got ${tickMs}`);
  }
  if (!Number.isSafeInteger(seed)) {
    throw new SimConfigError(`seed must be a safe integer, got ${seed}`);
  }

  const modules = createModuleRegistry(options.modules).resolve();
  validateContent(modules, content);

  const bus = createEventBus();
  const world = createWorld(bus);
  const rng = createRng(seed);
  const clock = createManualClock(tickMs);
  const scheduler = createScheduler();
  const handlers = new Map<string, CommandHandler>();

  modules.forEach((module, index) => {
    for (const def of module.components ?? []) world.registerComponent(def);
    for (const handler of module.commands ?? []) handlers.set(handler.type, handler);
    for (const system of module.systems ?? []) scheduler.add(system, index);
  });

  const ctx: SimContext = {
    world,
    bus,
    rng,
    clock,
    content,
    tickMs,
    ...(options.profiler ? { profiler: options.profiler } : {}),
    ...(options.keyedSeeds ? { keyedSeeds: options.keyedSeeds } : {}),
  };

  let events: EmittedEvent[] = [];
  bus.onAny((event) => events.push(event));
  for (const module of modules) module.subscribe?.(bus, ctx);

  let queue: Command[] = [];
  let stepping = false;

  return {
    world,
    bus,
    rng,
    clock,
    content,
    modules,
    tickMs,
    enqueue(command) {
      queue.push(command);
    },
    step() {
      if (stepping) throw new Error('Simulation.step() called re-entrantly');
      stepping = true;
      try {
        clock.advance();
        const batch = queue;
        queue = [];
        const commands = batch.map((command) => ({
          command,
          result: dispatch(handlers, command, ctx),
        }));
        scheduler.runTick(ctx);
        const report: TickReport = { tick: clock.tick, nowMs: clock.nowMs, commands, events };
        events = [];
        return report;
      } finally {
        stepping = false;
      }
    },
  };
}

function dispatch(
  handlers: ReadonlyMap<string, CommandHandler>,
  command: Command,
  ctx: SimContext,
): CommandResult {
  const handler = handlers.get(command.type);
  return handler ? handler.handle(command, ctx) : { ok: false, reason: UNKNOWN_COMMAND };
}

function validateContent(modules: readonly GameModule[], content: ContentBundle): void {
  const sections = content as unknown as Readonly<Record<string, unknown>>;
  for (const module of modules) {
    for (const [key, schema] of Object.entries(module.contentSchemas ?? {})) {
      if (!Object.hasOwn(sections, key)) {
        throw new SimConfigError(`module "${module.id}" needs content section "${key}"`);
      }
      const result = schema.safeParse(sections[key]);
      if (!result.success) {
        throw new SimConfigError(
          `module "${module.id}": content section "${key}" is invalid\n${prettifyError(result.error)}`,
        );
      }
    }
  }
}
