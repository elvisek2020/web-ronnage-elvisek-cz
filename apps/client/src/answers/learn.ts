/**
 * R3: the three buttons of the own answer, which of them are learned and the one price that is next: the card at the top of the skill book and the tab
 * „Odpověď“ of whoever teaches them (`ui/answers/lesson-tab.ts`). Pure; the server alone learns.
 *
 * P6 (docs/milestones/P6.md): behind the buttons come the rules, one for each. `deeper` has only the ones that are open (`open_ranks`): as long as it is
 * empty nothing here says a word of them.
 */
import type { BranchGuide, BranchRule } from '@ronnage/content-schema';
import type { BranchStateMessage } from '@ronnage/protocol';
import { deeperRanksOf, nextRankOf, openRanksOf } from '@ronnage/shared';
import type { RuleWords } from '../skills/rule-text';

export interface LessonButton {
  readonly rank: number;
  readonly place: string;
  readonly form: string;
  /** Its price in skill points, null = it came with the answer. */
  readonly sp: number | null;
  readonly state: 'learned' | 'next' | 'later';
}
/** P6: one more rule for the button `form`. */
export interface LessonRule {
  readonly rank: number;
  readonly form: string;
  readonly nameKey: string;
  readonly descKey: string;
  readonly rule: BranchRule;
  readonly sp: number;
  /** From this level on. */
  readonly level: number;
  /** The same while the character is below it, else null. */
  readonly fromLevel: number | null;
  readonly state: 'learned' | 'next' | 'later';
}
export interface Lesson {
  readonly answer: 'stay' | 'go';
  readonly nameKey: string;
  readonly buttons: readonly LessonButton[];
  /** The open ranks behind the buttons, empty while they sleep. */
  readonly deeper: readonly LessonRule[];
  /** What the character has, null = not known yet. */
  readonly points: number | null;
  /** Null = there is no more to learn. */
  readonly next: {
    readonly rank: number;
    readonly form: string;
    readonly sp: number;
    /** 0 also while `points` is not known. */
    readonly missing: number;
    /** The level the character still has to reach, null = its level is enough (always so for a button). */
    readonly fromLevel: number | null;
  } | null;
}

const stateOf = (rank: number, learned: number): LessonButton['state'] =>
  rank <= learned ? 'learned' : rank === learned + 1 ? 'next' : 'later';

/** Null = nothing to say: no own answer, or a build that asks nobody (R3.1). `level` null = not known yet: then no level is enough for a rule. */
export function lessonOf(
  guide: BranchGuide | null,
  classId: string,
  state: Pick<BranchStateMessage, 'answer' | 'rank'> | null,
  points: number | null,
  level: number | null = null,
): Lesson | null {
  const answer = state?.answer ?? null;
  const branch = answer === null ? undefined : guide?.classes[classId]?.[answer];
  if (!guide?.question || !branch || answer === null || !state) return null;
  const now = { answer, rank: state.rank };
  const missing = (from: number | undefined) =>
    from !== undefined && (level ?? 0) < from ? from : null;
  const next = nextRankOf(guide, classId, now);
  const deeper = deeperRanksOf(guide, classId, now)
    .filter(({ rank }) => rank <= openRanksOf(guide))
    .map(({ name_key: nameKey, desc_key: descKey, ...one }) => ({
      ...{ ...one, nameKey, descKey, fromLevel: missing(one.level) },
      state: stateOf(one.rank, state.rank),
    }));
  return {
    answer,
    points,
    nameKey: branch.name_key,
    buttons: branch.ranks.map(({ place, form, sp = null }, i) => ({
      ...{ place, form, sp, rank: i + 1 },
      state: stateOf(i + 1, state.rank),
    })),
    deeper,
    next: next && {
      ...{ rank: next.rank, sp: next.sp },
      form: (branch.ranks[next.rank - 1] ?? deeper.find(({ rank }) => rank === next.rank)!).form,
      fromLevel: missing(next.level),
      missing: Math.max(0, next.sp - (points ?? next.sp)),
    },
  };
}

/** P6: the next rank is no button but a rule, null = it is a button, or there is none. */
export const nextRuleOf = ({ deeper, next }: Lesson): LessonRule | null =>
  deeper.find(({ rank }) => rank === next?.rank) ?? null;

/** P6: the same for the lines of a tooltip (`ruleLines`). */
export const wordsOf = ({ nameKey, descKey, rule }: LessonRule): RuleWords => ({
  ...{ name_key: nameKey, desc_key: descKey, rule },
});

/** P6: every rank there is can be learned and is. While only a part of the rules is open there is more to come. */
export const knowsAll = ({ buttons, deeper, next }: Lesson): boolean =>
  next === null && deeper.length === buttons.length;

/** The next rank can be learned now: points and level are enough. */
export const isAffordable = (lesson: Lesson | null): boolean =>
  lesson !== null &&
  lesson.points !== null &&
  lesson.next !== null &&
  lesson.next.missing === 0 &&
  lesson.next.fromLevel === null;

/** The points (or, for a rule, the level) have just become enough: true once, never for whoever comes into the world with them or has learned a button right now. */
export const becameEnough = (before: Lesson | null, now: Lesson | null): boolean =>
  before?.next?.rank === now?.next?.rank &&
  before?.points != null &&
  !isAffordable(before) &&
  isAffordable(now);
