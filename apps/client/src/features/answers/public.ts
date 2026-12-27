import { serviceToken } from '@ronnage/shared';
import type { BranchRejectedMessage } from '@ronnage/protocol';
import type { AnswersView } from '../../answers/branch-store';
import type { Lesson } from '../../answers/learn';

/** What the changed buttons have to say now, by the skill of their place. */
export interface AnswerMoments {
  /** It is their time (`action-slot--calls`). */
  readonly calls: readonly string[];
  /** Runes that make the next blow harder, for buttons that count them. */
  readonly points: Readonly<Record<string, number>>;
}

export interface OwnCastNow {
  readonly skillId: string;
  readonly remainingMs: number;
}

export interface Answers extends AnswersView {
  /** The three buttons of the own answer, the points and the next price (R3.2); null = no own answer, or this build asks nobody. */
  readonly lesson: () => Lesson | null;
  /** It may be another one now; called with it. Returns how to stop. */
  onLesson(listener: (lesson: Lesson | null) => void): () => void;
  /** Whoever asked for a button hears the refusal first: true = it is said there, no notice. One listener. */
  takeRefusals(listener: (message: BranchRejectedMessage) => boolean): void;
  /** The same as a card for the top of the skill book, null = this build asks nobody. */
  readonly strip: HTMLElement | null;
  /** Asked while the HUD animates; without an answer nothing is looked at. `cast` = what the character casts now. */
  moments(nowMs: number, cast?: OwnCastNow | null): AnswerMoments;
}

/** The own answer (R3) and what each button is with it. Who uses it has `answers` in `after`. */
export const ANSWERS = serviceToken<Answers>('answers.own');
