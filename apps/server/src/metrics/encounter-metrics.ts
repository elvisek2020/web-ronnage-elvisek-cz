/**
 * R2.4 (ADR 0090): metrics of the fights that belong to one character and of the portals. Own file, one line in `ServerMetrics`, like
 * quest-metrics.ts. Label values are content ids and fixed enums, never anything of a player.
 */
import { Counter, Histogram, type Registry } from '@prometheus-io/client';

export interface EncounterMetrics {
  /** encounter: content id */
  readonly started: Counter<'encounter'>;
  /** result: ENCOUNTER_RESULTS */
  readonly ended: Counter<'encounter' | 'result'>;
  /** Length of a fight that was won. */
  readonly wonSeconds: Histogram<'encounter'>;
  /** portal: content id, result: arrived | interrupted */
  readonly portals: Counter<'portal' | 'result'>;
}

export function createEncounterMetrics(registers: Registry[]): EncounterMetrics {
  return {
    started: new Counter({
      name: 'ronnage_encounters_started_total',
      help: 'Private fights started by encounter (R2.4)',
      labelNames: ['encounter'],
      registers,
    }),
    ended: new Counter({
      name: 'ronnage_encounters_ended_total',
      help: 'Private fights ended by encounter and result (R2.4)',
      labelNames: ['encounter', 'result'],
      registers,
    }),
    wonSeconds: new Histogram({
      name: 'ronnage_encounter_won_seconds',
      help: 'Length of the private fights that were won (R2.4)',
      labelNames: ['encounter'],
      buckets: [30, 60, 90, 120, 150, 180, 240, 300, 360, 480],
      registers,
    }),
    portals: new Counter({
      name: 'ronnage_portal_trips_total',
      help: 'Channels at portals by portal and result (R2.4)',
      labelNames: ['portal', 'result'],
      registers,
    }),
  };
}
