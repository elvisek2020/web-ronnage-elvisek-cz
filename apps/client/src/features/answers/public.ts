import { serviceToken } from '@ronnage/shared';
import type { AnswersView } from '../../answers/branch-store';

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
  /** What the own answer has learned and the next price, for the top of the skill book; null = this build asks nobody. */
  readonly strip: HTMLElement | null;
  /** Asked while the HUD animates; without an answer nothing is looked at. `cast` = what the character casts now. */
  moments(nowMs: number, cast?: OwnCastNow | null): AnswerMoments;
}

/** The own answer (R3) and what each button is with it. Who uses it has `answers` in `after`. */
export const ANSWERS = serviceToken<Answers>('answers.own');
