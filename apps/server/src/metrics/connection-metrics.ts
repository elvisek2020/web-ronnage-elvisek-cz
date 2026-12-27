/**
 * Connections the server ends by itself (rooms/connection-guard.ts, transport.ts, docs/modules/host.md). Own file, hooked into
 * `ServerMetrics.connections` with one line. The label is a fixed enum, never player data.
 */
import { Counter, type Registry } from '@prometheus-io/client';

export const CONNECTION_CUTS = ['held_bytes', 'unconfirmed', 'unused_frame', 'not_joined'] as const;
/** Too much waits for the client | it never confirmed its join | it sent a frame the game does not have | no room took it. */
export type ConnectionCut = (typeof CONNECTION_CUTS)[number];

export interface ConnectionMetrics {
  readonly cuts: Counter<'reason'>;
}

export function createConnectionMetrics(registers: Registry[]): ConnectionMetrics {
  const cuts = new Counter({
    name: 'ronnage_connections_cut_total',
    help: 'Connections ended by the server by reason: held_bytes, unconfirmed, unused_frame, not_joined',
    labelNames: ['reason'],
    registers,
  });
  for (const reason of CONNECTION_CUTS) cuts.inc({ reason }, 0);
  return { cuts };
}
