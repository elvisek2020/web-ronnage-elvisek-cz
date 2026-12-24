/**
 * M4.16 (docs/milestones/M4.16.md §P): shape check of the S→C `server_perf` (staff only). Anything that is
 * not a complete, sane measurement gives null; the monitor then keeps the last one.
 */
import type { ServerPerfMessage } from '@ronnage/protocol';

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1e6;

export function toServerPerf(value: unknown): ServerPerfMessage | null {
  if (typeof value !== 'object' || value === null) return null;
  const { tickMs, tickMaxMs, budgetMs, players, mobs } = value as Record<string, unknown>;
  if (!isAmount(tickMs) || !isAmount(tickMaxMs) || !isAmount(budgetMs)) return null;
  if (!isAmount(players) || !isAmount(mobs)) return null;
  // M4.19: absent on an older server.
  const { cpuPct, rssMb, bots } = value as Record<string, unknown>;
  const process = isAmount(cpuPct) && isAmount(rssMb) ? { cpuPct, rssMb } : {};
  return {
    tickMs,
    tickMaxMs,
    budgetMs,
    players,
    mobs,
    ...process,
    ...(isAmount(bots) ? { bots } : {}),
  };
}
