import type { ChestRules } from '@ronnage/content-schema';
import type { EntityId, World } from '../../core';

/**
 * Module-private memory of one simulation, outside the entities: a commit counts also when its character left, and leaving gives
 * nobody a fresh budget. A few numbers per chest that was open since the start; never saved.
 */
export interface ChestState {
  /** Chest id → the newest revision anybody here has seen. */
  known: Map<string, number>;
  /** Shared chest id (= the account) → the rows its ledger budget had at `atMs`. */
  budgets: Map<string, { rows: number; atMs: number }>;
  /** Readings asked for and not answered yet, and how many answers in a row were too old. */
  reading: Map<EntityId, { asked: number; stale: number }>;
}

const states = new WeakMap<World, ChestState>();

/** The world's chest memory, created on first use. */
export function chestStateIn(world: World): ChestState {
  let state = states.get(world);
  if (!state) {
    state = { known: new Map(), budgets: new Map(), reading: new Map() };
    states.set(world, state);
  }
  return state;
}

/** Notes a revision; the newest one stays. */
export function noteRevision({ known }: ChestState, chestId: string, revision: number): void {
  if (revision > (known.get(chestId) ?? -1)) known.set(chestId, revision);
}

/** Takes `rows` ledger rows from the budget of an account; false (nothing taken) when they do not fit. */
export function takeRows(
  { budgets }: ChestState,
  account: string,
  rows: number,
  { ledger_burst: burst, ledger_per_s: perS }: ChestRules,
  nowMs: number,
): boolean {
  if (rows === 0) return true;
  const last = budgets.get(account) ?? { rows: burst, atMs: nowMs };
  const left = Math.min(burst, last.rows + ((nowMs - last.atMs) / 1000) * perS) - rows;
  if (left < 0) return false;
  budgets.set(account, { rows: left, atMs: nowMs });
  return true;
}
