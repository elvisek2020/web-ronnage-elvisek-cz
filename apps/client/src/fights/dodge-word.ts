/**
 * R2.1 (docs/milestones/R2.md §6.3): „Uhni!“ over the bar while the character stands in an attack that is announced, for the
 * first few marks of a character. After that the edge of the mark says it alone. Pure but for the storage it is given.
 */
import type { GroundMark } from './ground-marks';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export class DodgeWord {
  private left: number;
  /** The mark the word is said for. */
  private said: number | null = null;

  constructor(
    private readonly store: Store | null,
    private readonly key: string,
    /** So many marks have the word. */
    private readonly most: number,
  ) {
    const seen = Number(store?.getItem(key) ?? 0);
    this.left = Math.max(most - (Number.isFinite(seen) ? seen : 0), 0);
  }

  /** Every frame: the announced attack he stands in, null = none. Is the word shown now? */
  shows(mark: GroundMark | null): boolean {
    if (!mark) return false;
    if (mark.id === this.said) return true;
    if (this.left <= 0) return false;
    this.said = mark.id;
    this.left -= 1;
    this.store?.setItem(this.key, String(this.most - this.left));
    return true;
  }
}
