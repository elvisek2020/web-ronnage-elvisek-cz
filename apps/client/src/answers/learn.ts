/** R3: the strip at the top of the skill book: what the own answer has learned and the one price that is next. Pure. */
import type { BranchGuide } from '@ronnage/content-schema';
import type { BranchStateMessage } from '@ronnage/protocol';
import { nextRankOf } from '@ronnage/shared';

export interface LearnButton {
  readonly place: string;
  readonly form: string;
  readonly state: 'learned' | 'next' | 'later';
}
export interface LearnStrip {
  readonly answer: 'stay' | 'go';
  readonly nameKey: string;
  readonly buttons: readonly LearnButton[];
  /** Null = there is no more to learn. */
  readonly next: { readonly rank: number; readonly sp: number; readonly missing: number } | null;
}

/** Null = nothing to say: no own answer, or a build that asks nobody (R3.1). `sp` null = not known yet: nothing is missing then. */
export function learnStrip(
  guide: BranchGuide | null,
  classId: string,
  state: Pick<BranchStateMessage, 'answer' | 'rank'> | null,
  sp: number | null,
): LearnStrip | null {
  const answer = state?.answer ?? null;
  const branch = answer === null ? undefined : guide?.classes[classId]?.[answer];
  if (!guide?.question || !branch || answer === null || !state) return null;
  const next = nextRankOf(guide, classId, { answer, rank: state.rank });
  return {
    answer,
    nameKey: branch.name_key,
    buttons: branch.ranks.map(({ place, form }, i) => ({
      place,
      form,
      state: i < state.rank ? 'learned' : i === state.rank ? 'next' : 'later',
    })),
    next: next && { ...next, missing: Math.max(0, next.sp - (sp ?? next.sp)) },
  };
}
