/**
 * M6.1 (docs/milestones/M6.1.md §7.5, ADR 0051): metrics of quests and daily contracts. Own file,
 * hooked into `ServerMetrics.quests` with one line each, like npc-metrics.ts. Label values are content
 * ids (or `unknown`) and fixed enums, never player data or strings a client made up. Quest gold flows
 * into `ronnage_currency_flow_total{reason="quest_reward"}`.
 */
import { Counter, type Registry } from '@prometheus-io/client';

export interface QuestMetrics {
  /** category: main | side | contract */
  readonly accepted: Counter<'category'>;
  /** Committed hand-ins, also when the character already left; category: main | side | contract */
  readonly completed: Counter<'category'>;
  readonly abandoned: Counter<'category'>;
  /** action: accept | turn_in | abandon | use, reason: QUEST_REJECT_REASONS */
  readonly rejected: Counter<'action' | 'reason'>;
  /** The story funnel: committed hand-ins per main quest; quest: content id */
  readonly mainQuest: Counter<'quest'>;
  readonly xp: Counter<'category'>;
  /** Completions whose XP was paid by a restore (after a rejoin or a restart). */
  readonly xpRepaid: Counter;
  /** op: load | save */
  readonly storeErrors: Counter<'op'>;
}

export function createQuestMetrics(registers: Registry[]): QuestMetrics {
  const byCategory = (name: string, help: string) =>
    new Counter({ name, help, labelNames: ['category'], registers });
  return {
    accepted: byCategory(
      'ronnage_quests_accepted_total',
      'Quests and contracts accepted by category (M6.1)',
    ),
    completed: byCategory(
      'ronnage_quests_completed_total',
      'Quests and contracts handed in by category (M6.1)',
    ),
    abandoned: byCategory(
      'ronnage_quests_abandoned_total',
      'Quests and contracts abandoned by category (M6.1)',
    ),
    rejected: new Counter({
      name: 'ronnage_quest_rejected_total',
      help: 'Refused quest messages and failed hand-ins by action and reason (M6.1)',
      labelNames: ['action', 'reason'],
      registers,
    }),
    mainQuest: new Counter({
      name: 'ronnage_main_quest_total',
      help: 'Main quests handed in by quest id, the story funnel (M6.1)',
      labelNames: ['quest'],
      registers,
    }),
    xp: byCategory('ronnage_quest_xp_total', 'XP granted for quests by category (M6.1)'),
    xpRepaid: new Counter({
      name: 'ronnage_quest_xp_repaid_total',
      help: 'Completions whose XP was paid after a rejoin or a restart (M6.1)',
      registers,
    }),
    storeErrors: new Counter({
      name: 'ronnage_quest_store_errors_total',
      help: 'Failed reads and writes of quest logs by operation (M6.1)',
      labelNames: ['op'],
      registers,
    }),
  };
}
