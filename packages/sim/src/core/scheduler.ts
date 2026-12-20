import type { SimContext } from './context';

/** Fixed phase order within a tick. Commands are dispatched before the first phase. */
export const PHASES = ['input', 'pre_update', 'update', 'post_update', 'cleanup'] as const;
export type Phase = (typeof PHASES)[number];

export interface SystemDef {
  /** Unique id, `<module_id>.<snake_case>`. */
  readonly id: string;
  readonly phase: Phase;
  /** Ordering within a phase (ascending, default 0). Ties: module resolution order, then id. */
  readonly order?: number;
  run(ctx: SimContext): void;
}

export interface Scheduler {
  /** `moduleIndex` = position of the owning module in resolved (topological) order. */
  add(system: SystemDef, moduleIndex: number): void;
  /** Systems in execution order. */
  systems(): readonly SystemDef[];
  runTick(ctx: SimContext): void;
}

interface Entry {
  readonly system: SystemDef;
  readonly phaseIndex: number;
  readonly order: number;
  readonly moduleIndex: number;
}

/** Plain code-unit comparison: deterministic, unlike locale-aware `localeCompare`. */
const compareIds = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function compareEntries(a: Entry, b: Entry): number {
  return (
    a.phaseIndex - b.phaseIndex ||
    a.order - b.order ||
    a.moduleIndex - b.moduleIndex ||
    compareIds(a.system.id, b.system.id)
  );
}

export function createScheduler(): Scheduler {
  const entries: Entry[] = [];
  let sorted: readonly SystemDef[] | null = null;

  const systems = (): readonly SystemDef[] =>
    (sorted ??= [...entries].sort(compareEntries).map((e) => e.system));

  return {
    add(system, moduleIndex) {
      const phaseIndex = PHASES.indexOf(system.phase);
      if (phaseIndex < 0) {
        throw new Error(`system "${system.id}" has unknown phase "${String(system.phase)}"`);
      }
      const order = system.order ?? 0;
      if (!Number.isFinite(order)) {
        throw new Error(`system "${system.id}" has a non-finite order`);
      }
      if (entries.some((e) => e.system.id === system.id)) {
        throw new Error(`system "${system.id}" is already scheduled`);
      }
      entries.push({ system, phaseIndex, order, moduleIndex });
      sorted = null;
    },
    systems,
    runTick(ctx) {
      for (const system of systems()) system.run(ctx);
    },
  };
}
