/** D2 (ADR 0100, docs/modules/companions.md): metrics of the companions. Label values are fixed enums, never a name or an id. */
import { Counter, Gauge, type Registry } from '@prometheus-io/client';

export interface CompanionMetrics {
  /** On the way with somebody, also while he is not to be seen. */
  readonly out: Gauge;
  /** order: COMPANION_ORDERS, result: ok | COMPANION_REJECT_REASONS */
  readonly orders: Counter<'order' | 'result'>;
  readonly pebbles: Counter;
  /** K1. kind: bun | loaf */
  readonly food: Counter<'kind'>;
  /** Drops their friend could not reach. */
  readonly brought: Counter;
  /** Came on foot without a journey of the friend: many of them = he gets stuck somewhere. */
  readonly lost: Counter;
}

export function createCompanionMetrics(registers: Registry[]): CompanionMetrics {
  return {
    out: new Gauge({
      name: 'ronnage_companions',
      help: 'Companions on the way with a player (D2)',
      registers,
    }),
    orders: new Counter({
      name: 'ronnage_companion_orders_total',
      help: 'Orders to companions by order and result: ok or the reason of the refusal (D2)',
      labelNames: ['order', 'result'],
      registers,
    }),
    pebbles: new Counter({
      name: 'ronnage_companion_pebbles_total',
      help: 'Pebbles thrown by companions (D2)',
      registers,
    }),
    food: new Counter({
      name: 'ronnage_companion_food_total',
      help: 'What companions gave their friend to eat: bun or loaf (K1)',
      labelNames: ['kind'],
      registers,
    }),
    brought: new Counter({
      name: 'ronnage_companion_brought_total',
      help: 'Drops companions brought to their friend (D2)',
      registers,
    }),
    lost: new Counter({
      name: 'ronnage_companion_lost_total',
      help: 'Companions who lost their friend without a journey (D2)',
      registers,
    }),
  };
}
