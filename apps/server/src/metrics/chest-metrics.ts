/**
 * M6.5 (ADR 0083): metrics of the chests, hooked into `ServerMetrics.chest`. Labels are fixed enums. The transactions themselves are
 * in `ronnage_inventory_tx_total{reason="chest_*"}`; money that only changes its place is in no flow of the economy.
 */
import { Counter, type Registry } from '@prometheus-io/client';

export interface ChestMetrics {
  /** Openings at a keeper. */
  readonly opens: Counter;
  /** reason: CHEST_REJECT_REASONS */
  readonly rejected: Counter<'reason'>;
  /** Pieces; chest: own | shared, direction: in | out */
  readonly moved: Counter<'chest' | 'direction'>;
}

export function createChestMetrics(registers: Registry[]): ChestMetrics {
  return {
    opens: new Counter({
      name: 'ronnage_chest_opens_total',
      help: 'Chests opened at a keeper (M6.5)',
      registers,
    }),
    rejected: new Counter({
      name: 'ronnage_chest_rejected_total',
      help: 'Refused or failed moves with a chest by reason (M6.5)',
      labelNames: ['reason'],
      registers,
    }),
    moved: new Counter({
      name: 'ronnage_chest_items_moved_total',
      help: 'Pieces put into (in) and taken out of (out) chests, own or shared (M6.5)',
      labelNames: ['chest', 'direction'],
      registers,
    }),
  };
}
