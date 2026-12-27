/**
 * How many rows one account may leave in `item_ledger` for nothing (security review 2026-12-27, penize-1; ADR 0027, addendum). The table
 * only grows, and a scripted client that swaps two weapons, or sells a thing and takes it back for the same price, would fill the disk
 * for everybody. Moves between a bag and a chest have a budget of their own (`balance.chest.ledger_burst`), everything else costs items
 * or gold.
 */
import type { InventoryMutation } from '@ronnage/sim';

/**
 * 240 at once: a whole outfit of seven pieces changed 17 times in a row. One more every 2 s for as long as he likes: a weapon
 * swapped every 4 s for hours on end, or 60 things taken back at the trader. Nobody who plays gets there; a script gets 43 200 rows a day instead of a million.
 */
export const LEDGER_BUDGET = { burst: 240, perSecond: 0.5 } as const;

/** How many rows at once, and how many more each second. */
export type BudgetRules = Readonly<Record<keyof typeof LEDGER_BUDGET, number>>;

/** Above this many remembered accounts the ones with a full budget are forgotten. */
const SWEEP_SIZE = 1000;

/** What a line sold on its own wrote: the thing and the gold. */
const SALE_ROWS = 2;

/**
 * Rows of `item_ledger` that cost the character nothing; 0 for a mutation that costs items or gold. A sale is never refused: only
 * taking it back makes it free, so that pays for the rows of both.
 */
export function freeRowsOf({ reason, ops }: Pick<InventoryMutation, 'reason' | 'ops'>): number {
  if (reason === 'shop_buyback') return ops.length + SALE_ROWS;
  if (reason !== 'equip' && reason !== 'unequip') return 0;
  return ops.reduce((rows, { op }) => rows + (op === 'swap' ? 2 : 1), 0);
}

export class LedgerBudget {
  private readonly accounts = new Map<string, { readonly rows: number; readonly atMs: number }>();

  /** `now` = epoch ms. */
  constructor(
    private readonly now: () => number,
    private readonly rules: BudgetRules = LEDGER_BUDGET,
  ) {}

  /** Takes `rows` from what the account may still write; false (nothing taken) when they do not fit. */
  take(accountId: string, rows: number): boolean {
    if (rows === 0) return true;
    const nowMs = this.now();
    const left = this.leftOf(accountId, nowMs) - rows;
    if (left < 0) return false;
    if (this.accounts.size >= SWEEP_SIZE) {
      for (const id of this.accounts.keys()) {
        if (this.leftOf(id, nowMs) >= this.rules.burst) this.accounts.delete(id);
      }
    }
    this.accounts.set(accountId, { rows: left, atMs: nowMs });
    return true;
  }

  private leftOf(accountId: string, nowMs: number): number {
    const { burst, perSecond } = this.rules;
    const last = this.accounts.get(accountId);
    if (!last) return burst;
    return Math.min(burst, last.rows + (Math.max(0, nowMs - last.atMs) / 1000) * perSecond);
  }
}
