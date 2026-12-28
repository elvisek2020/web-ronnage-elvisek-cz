/**
 * R2.1 (docs/milestones/R2.md §6.3): „Uhni!“ over the bar while the character stands in an attack that is announced, for the
 * first few marks of a character. After that the edge of the mark says it alone. V1: „Na kůru!“ has its own few (`FightWords`). Pure but for
 * the storage it is given.
 */
import type { GroundMark, GroundMarksView } from './ground-marks';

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

  /** Is there a word left for it? Uses none up. */
  wouldShow({ id }: Pick<GroundMark, 'id'>): boolean {
    return id === this.said || this.left > 0;
  }

  /** Every frame: the announced attack he stands in, null = none. Is the word shown now? `id` = what counts as one. */
  shows(mark: Pick<GroundMark, 'id'> | null): boolean {
    if (!mark) return false;
    if (mark.id === this.said) return true;
    if (this.left <= 0) return false;
    this.said = mark.id;
    this.left -= 1;
    this.store?.setItem(this.key, String(this.most - this.left));
    return true;
  }
}

/** V1: so many floods of a character have the word (docs/milestones/V1.md §7). */
export const CRUST_WORDS = 3;

/** Which word stands over the bar: `dodge` = „Uhni!“, `crust` = „Na kůru!“. */
export type FightWord = 'dodge' | 'crust';

/**
 * V1: both words of one character. A flood is never left, it is stood through on a crust, so it says its own word as long as nothing carries
 * him, also when his crust is gone while it glows; whoever stands on one hears nothing. A blow that falls on him goes first: from there the
 * way leads to a crust anyway.
 */
export class FightWords {
  private readonly dodge: DodgeWord;
  private readonly crust: DodgeWord;

  constructor(store: Store | null, characterId: string, dodges: number) {
    this.dodge = new DodgeWord(store, `ronnage.dodge.v1.${characterId}`, dodges);
    this.crust = new DodgeWord(store, `ronnage.crust.v1.${characterId}`, CRUST_WORDS);
  }

  /** Every frame; `at` = null = nobody is called (dead). */
  now(
    marks: Pick<GroundMarksView, 'floodAt' | 'warningAt'>,
    at: { readonly x: number; readonly z: number } | null,
    nowMs: number,
  ): FightWord | null {
    if (!at) return null;
    if (this.dodge.shows(marks.warningAt(at.x, at.z, nowMs))) return 'dodge';
    const flood = marks.floodAt(at.x, at.z, nowMs);
    return this.crust.shows(flood && { id: flood.floodId ?? flood.id }) ? 'crust' : null;
  }
}
