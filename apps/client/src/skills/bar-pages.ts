/**
 * The two pages of the action bar (R2.1, docs/milestones/R2.md §6.3): which one is shown. Place on the whole bar = page × 10 + key.
 *
 * The switch keeps a page, the held key shows the other one only while it is down, and a drag that rests over the switch
 * turns the page until it is over. Pure: who listens to keys and draws is elsewhere.
 */
import { HOTBAR_PAGE_SLOTS, type SkillCatalog } from '@ronnage/content-schema';
import { FIRST_SKILLS } from '@ronnage/shared';
import { classSkillIds, skillOf } from './catalog';

/** How a page is turned: `keep` = the switch, `carry` = a drag rests over it, `drop` = that drag is over. */
export type PageTurn = 'keep' | 'carry' | 'drop';

export const placeOf = (page: number, key: number): number => page * HOTBAR_PAGE_SLOTS + key;
export const pageOfPlace = (place: number): number => Math.floor(place / HOTBAR_PAGE_SLOTS);
/** 0-9 on its page. */
export const keyOfPlace = (place: number): number => place % HOTBAR_PAGE_SLOTS;
export const pagesOf = (slots: number): number => Math.max(1, Math.ceil(slots / HOTBAR_PAGE_SLOTS));

export class BarPages {
  private kept = 0;
  private held = false;
  private carried: number | null = null;

  constructor(
    readonly count: number,
    private readonly turned: (page: number) => void,
  ) {}

  get shown(): number {
    if (this.count < 2) return 0;
    return this.carried ?? (this.held ? 1 - this.kept : this.kept);
  }

  /** The key of the other page went down or up (or was forgotten: a lost window, a menu, typing). */
  hold(held: boolean): void {
    this.change(() => (this.held = held));
  }

  /** The switch: this page stays, also when a key held meanwhile is let go. */
  keep(page: number): void {
    this.change(() => {
      this.kept = Math.min(Math.max(page, 0), this.count - 1);
      this.held = false;
      this.carried = null;
    });
  }

  /** A drag turned to this page; null = it is over, the page from before comes back. */
  carry(page: number | null): void {
    this.change(() => (this.carried = page));
  }

  private change(run: () => void): void {
    const before = this.shown;
    run();
    if (this.shown !== before) this.turned(this.shown);
  }
}

/**
 * The first level at which the second page is worth a word: the skills behind those of the first bar begin there. Null = the
 * class has none.
 */
export function secondPageLevel(
  catalog: SkillCatalog | null,
  classId: string | undefined,
): number | null {
  const next = classSkillIds(catalog, classId)[FIRST_SKILLS];
  return next === undefined ? null : (skillOf(catalog, next)?.levelRequired ?? null);
}

let needed = false;
/** The character in the world is past `secondPageLevel`: the guide and „Prsty“ then say how the page is turned. */
export const secondPageNeeded = (): boolean => needed;
export const setSecondPageNeeded = (on: boolean): void => {
  needed = on;
};
