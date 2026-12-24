/**
 * M4.19 (docs/milestones/M4.19.md §6): metrics of the server's bots. Bots are left out of `ronnage_ccu`,
 * the newcomer funnel, players by area, sessions, deaths, level-ups and the heat map. Label values are
 * fixed enums, never a name, a slot or an id.
 */
import { Counter, Gauge, type Registry } from '@prometheus-io/client';

export const BOT_PLAN_MODES = ['off', 'life', 'load'] as const;

export interface BotMetrics {
  /** Bots in the zone. */
  readonly online: Gauge;
  /** Bots the plan wants. */
  readonly wanted: Gauge;
  /** 1 for the mode of the plan, 0 for the others. */
  readonly mode: Gauge<'mode'>;
  /** Internal API; route: sync | session | other; result: ok | a `BOTS_API_ERRORS` name */
  readonly apiRequests: Counter<'route' | 'result'>;
  /** Ended load tests; outcome: `BOTS_LOAD_OUTCOMES` */
  readonly loadRuns: Counter<'outcome'>;
}

export function createBotMetrics(registers: Registry[]): BotMetrics {
  const metrics: BotMetrics = {
    online: new Gauge({ name: 'ronnage_bots_online', help: 'Bots in the zone (M4.19)', registers }),
    wanted: new Gauge({
      name: 'ronnage_bots_wanted',
      help: 'Bots the plan wants now (M4.19)',
      registers,
    }),
    mode: new Gauge({
      name: 'ronnage_bots_mode',
      help: 'Mode of the bots: 1 for the current one of off, life, load (M4.19)',
      labelNames: ['mode'],
      registers,
    }),
    apiRequests: new Counter({
      name: 'ronnage_bots_api_requests_total',
      help: 'Requests of the bots service by route and result (M4.19)',
      labelNames: ['route', 'result'],
      registers,
    }),
    loadRuns: new Counter({
      name: 'ronnage_bots_load_runs_total',
      help: 'Ended load tests by outcome (M4.19)',
      labelNames: ['outcome'],
      registers,
    }),
  };
  for (const mode of BOT_PLAN_MODES) metrics.mode.set({ mode }, mode === 'off' ? 1 : 0);
  return metrics;
}
