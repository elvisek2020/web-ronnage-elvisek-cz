import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from '@prometheus-io/client';

/** Prometheus metrics of one server process (own registry, so tests can create many). */
export interface ServerMetrics {
  readonly registry: Registry;
  /** Wall time of one simulation step incl. state projection. */
  readonly tickDuration: Histogram<'zone'>;
  /** Connected clients across all rooms. */
  readonly ccu: Gauge;
  /** Client messages received; per-second rate = `rate(ronnage_msgs_in_total[1m])`. */
  readonly msgsIn: Counter;
  /** Rejected client messages (schema failures, unknown types). */
  readonly msgsInvalid: Counter;
  /** Client messages dropped by the per-type rate limits. */
  readonly msgsRateLimited: Counter;
  /** Bytes sent to clients; placeholder until transport-level accounting lands (M6). */
  readonly bytesOut: Counter;
  readonly entitiesPerZone: Gauge<'zone'>;
}

/** Tick budget at 10 Hz is 100 ms; the PRD target is p99 < 30 ms. */
const TICK_BUCKETS_MS = [0.5, 1, 2, 5, 10, 20, 30, 50, 100, 250];

export function createMetrics(): ServerMetrics {
  const registry = new Registry();
  const registers = [registry];
  collectDefaultMetrics({ register: registry, prefix: 'ronnage_' });

  return {
    registry,
    tickDuration: new Histogram({
      name: 'ronnage_tick_duration_ms',
      help: 'Duration of one zone simulation tick in milliseconds',
      labelNames: ['zone'],
      buckets: TICK_BUCKETS_MS,
      registers,
    }),
    ccu: new Gauge({ name: 'ronnage_ccu', help: 'Concurrently connected clients', registers }),
    msgsIn: new Counter({
      name: 'ronnage_msgs_in_total',
      help: 'Client messages received',
      registers,
    }),
    msgsInvalid: new Counter({
      name: 'ronnage_msgs_invalid_total',
      help: 'Client messages rejected by validation',
      registers,
    }),
    msgsRateLimited: new Counter({
      name: 'ronnage_msgs_rate_limited_total',
      help: 'Client messages dropped by per-type rate limits',
      registers,
    }),
    bytesOut: new Counter({
      name: 'ronnage_bytes_out_total',
      help: 'Bytes sent to clients (placeholder, not yet measured)',
      registers,
    }),
    entitiesPerZone: new Gauge({
      name: 'ronnage_entities_per_zone',
      help: 'Simulated entities per zone',
      labelNames: ['zone'],
      registers,
    }),
  };
}
