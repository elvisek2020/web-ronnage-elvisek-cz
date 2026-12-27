/**
 * R3: the three buttons of the own answer, which of them are learned and the one price that is next: the card at the top of the skill book and the tab
 * „Odpověď“ of whoever teaches them (`ui/answers/lesson-tab.ts`). Pure; the server alone learns.
 */
import type { BranchGuide } from '@ronnage/content-schema';
import type { BranchStateMessage } from '@ronnage/protocol';
import { nextRankOf } from '@ronnage/shared';

export interface LessonButton {
  readonly rank: number;
  readonly place: string;
  readonly form: string;
  /** Its price in skill points, null = it came with the answer. */
  readonly sp: number | null;
  readonly state: 'learned' | 'next' | 'later';
}
export interface Lesson {
  readonly answer: 'stay' | 'go';
  readonly nameKey: string;
  readonly buttons: readonly LessonButton[];
  /** What the character has, null = not known yet. */
  readonly points: number | null;
  /** Null = there is no more to learn. */
  readonly next: {
    readonly rank: number;
    readonly form: string;
    readonly sp: number;
    /** 0 also while `points` is not known. */
    readonly missing: number;
  } | null;
}

/** Null = nothing to say: no own answer, or a build that asks nobody (R3.1). */
export function lessonOf(
  guide: BranchGuide | null,
  classId: string,
  state: Pick<BranchStateMessage, 'answer' | 'rank'> | null,
  points: number | null,
): Lesson | null {
  const answer = state?.answer ?? null;
  const branch = answer === null ? undefined : guide?.classes[classId]?.[answer];
  if (!guide?.question || !branch || answer === null || !state) return null;
  const next = nextRankOf(guide, classId, { answer, rank: state.rank });
  return {
    answer,
    points,
    nameKey: branch.name_key,
    buttons: branch.ranks.map(({ place, form, sp = null }, i) => ({
      ...{ place, form, sp, rank: i + 1 },
      state: i < state.rank ? 'learned' : i === state.rank ? 'next' : 'later',
    })),
    next: next && {
      ...next,
      form: branch.ranks[next.rank - 1]!.form,
      missing: Math.max(0, next.sp - (points ?? next.sp)),
    },
  };
}

/** The next button can be paid now. */
export const isAffordable = (lesson: Lesson | null): boolean =>
  lesson !== null && lesson.points !== null && lesson.next !== null && lesson.next.missing === 0;

/** The points have just become enough: true once, never for whoever comes into the world with them or has learned a button right now. */
export const becameEnough = (before: Lesson | null, now: Lesson | null): boolean =>
  before?.next?.rank === now?.next?.rank && (before?.next?.missing ?? 0) > 0 && isAffordable(now);
