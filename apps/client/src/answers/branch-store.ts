/**
 * R3 (docs/milestones/R3.md, ADR 0093): the own answer as the server said it last, and what each button is with it. Pure, nothing runs by itself. The bar,
 * the book, cooldowns and `skill_use` go on with the id of the **place** (the old skill); only what a player sees and what a button aims at
 * comes from its **form**.
 */
import type { Branch, BranchGuide, BranchRank } from '@ronnage/content-schema';
import type { BranchStateMessage } from '@ronnage/protocol';
import { type AnswerNow, changedPlaces, formOf } from '@ronnage/shared';
import { Signal } from '../host/signal';

export interface AnswerChange {
  /** Places whose form is another one now; empty when only the own answer under a lent one changed. */
  readonly places: readonly string[];
  /** It happened just now (the places flash once), not said again after `self`. */
  readonly isNews: boolean;
}

/** What others may ask (`ANSWERS`). */
export interface AnswersView {
  /** Null = the game has no branches. */
  readonly guide: BranchGuide | null;
  /** The answer that counts for the buttons now: a lent one before the own one. */
  now(): AnswerNow | null;
  /** Everything the server said, null = no answer and none lent. */
  state(): BranchStateMessage | null;
  /** The changed buttons in the order of their ranks: the first one is the round button at the thumb. */
  changed(): readonly BranchRank[];
  /** The branch that counts for the buttons now, null = none. */
  branchNow(): Branch | null;
  /** The skill the button of `place` is now; `place` itself without an answer. */
  formOf(place: string): string;
  readonly onChange: Signal<[AnswerChange]>['on'];
}

const NOTHING: BranchStateMessage = { answer: null, rank: 0 };

export class BranchStore implements AnswersView {
  private said: BranchStateMessage | null = null;
  private readonly change = new Signal<[AnswerChange]>();
  readonly onChange = this.change.on;

  constructor(
    readonly guide: BranchGuide | null,
    private readonly classId: string,
  ) {}

  now(): AnswerNow | null {
    const { answer, lent, rank } = this.said ?? NOTHING;
    if (lent) return { answer: lent.answer, rank: lent.rank };
    return answer === null ? null : { answer, rank };
  }

  state(): BranchStateMessage | null {
    return this.said;
  }

  changed(): readonly BranchRank[] {
    return changedPlaces(this.guide, this.classId, this.now());
  }

  branchNow(): Branch | null {
    const answer = this.now()?.answer;
    return (answer && this.guide?.classes[this.classId]?.[answer]) ?? null;
  }

  formOf(place: string): string {
    return formOf(this.guide, this.classId, this.now(), place);
  }

  tell(message: BranchStateMessage): void {
    const { again, ...state } = message;
    const isNothing = state.answer === null && !state.lent;
    this.write(isNothing ? null : state, again !== true);
  }

  /** `self`, another room: whatever still counts is told again. */
  clear(): void {
    if (this.said) this.write(null, false);
  }

  private write(next: BranchStateMessage | null, isNews: boolean): void {
    const before = this.changed();
    this.said = next;
    const after = this.changed();
    const formIn = (ranks: readonly BranchRank[], place: string) =>
      ranks.find((rank) => rank.place === place)?.form;
    const places = [...new Set([...before, ...after].map(({ place }) => place))].filter(
      (place) => formIn(before, place) !== formIn(after, place),
    );
    this.change.emit({ places, isNews });
  }
}
