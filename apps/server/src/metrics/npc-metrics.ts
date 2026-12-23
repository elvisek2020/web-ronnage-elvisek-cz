/**
 * M6 (docs/milestones/M6.md §10, ADR 0050): metrics of conversations and trades. Own file, hooked
 * into `ServerMetrics.npc` with one line each, like world-metrics.ts. Label values are content ids
 * (or `unknown`) and fixed enums, never player data or strings a client made up. Money flows into
 * `ronnage_currency_flow_total{direction,reason}`, transactions into `ronnage_inventory_tx_total`.
 */
import { Counter, type Registry } from '@prometheus-io/client';

export interface NpcMetrics {
  /** Opened conversations; npc: content id */
  readonly dialogues: Counter<'npc'>;
  /** Trades; shop: content id, action: buy | sell | buyback, result: ok | SHOP_REJECT_REASONS */
  readonly trades: Counter<'shop' | 'action' | 'result'>;
  /** Pieces moved by committed trades; action: buy | sell | buyback, type: item type */
  readonly items: Counter<'action' | 'type'>;
}

export function createNpcMetrics(registers: Registry[]): NpcMetrics {
  return {
    dialogues: new Counter({
      name: 'ronnage_npc_dialogues_total',
      help: 'Conversations opened with an NPC by NPC id (M6)',
      labelNames: ['npc'],
      registers,
    }),
    trades: new Counter({
      name: 'ronnage_shop_trades_total',
      help: 'Shop trades by shop, action and result (ok or reject reason) (M6)',
      labelNames: ['shop', 'action', 'result'],
      registers,
    }),
    items: new Counter({
      name: 'ronnage_shop_items_total',
      help: 'Pieces bought, sold and bought back by item type (M6)',
      labelNames: ['action', 'type'],
      registers,
    }),
  };
}
