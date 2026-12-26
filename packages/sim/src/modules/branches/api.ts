/** R3 (docs/modules/branches.md): what others may ask of the answers, and the one place that writes them. */
import type { BranchAnswer, ContentBundle } from '@ronnage/content-schema';
import { type AnswerNow, changedPlaces, formOf, placeOf } from '@ronnage/shared';
import type { EntityId, SimContext, World } from '../../core';
import { isBot, Player } from '../presence';
import { Branch } from './components';
import type { BranchChangeCause, BranchState } from './types';

const NONE: Branch = { answer: null, rank: 0, trial: null, staff: null };

const stored = (world: World, entity: EntityId): Branch =>
  (world.exists(entity) ? world.get(entity, Branch) : undefined) ?? NONE;

/** The trial lends the first button only. */
const TRIAL_RANK = 1;

function countingOf({ answer, rank, trial, staff }: Branch): AnswerNow | null {
  if (trial !== null) return { answer: trial, rank: TRIAL_RANK };
  if (staff !== null) return staff;
  return answer === null ? null : { answer, rank };
}

/** The answer that counts now: a lent one before the own one, null = none. */
export const answerNowOf = (world: World, entity: EntityId): AnswerNow | null =>
  countingOf(stored(world, entity));

/** The own answer, never a lent one: for people, quests and the objective `answer`. */
export const ownAnswerOf = (world: World, entity: EntityId): BranchAnswer | null =>
  stored(world, entity).answer;

/** What others see of it: one that staff lent itself or the own one, never the one of a trial; null = none. */
export function seenAnswerOf(world: World, entity: EntityId): BranchAnswer | null {
  const { answer, staff } = stored(world, entity);
  return staff?.answer ?? answer;
}

/** Everything the owner is told; `null` = nothing to say. */
export function branchStateOf(world: World, entity: EntityId): BranchState | null {
  const branch = stored(world, entity);
  const { answer, rank, trial, staff } = branch;
  if (answer === null && trial === null && staff === null) return null;
  const now = countingOf(branch);
  const by = trial === null ? 'staff' : 'trial';
  return {
    answer,
    rank,
    ...(now && (trial !== null || staff !== null) ? { lent: { ...now, by } } : {}),
  };
}

type Asking = Pick<SimContext, 'world' | 'content'>;

const classOf = (world: World, entity: EntityId): string =>
  (world.exists(entity) ? world.get(entity, Player)?.classId : undefined) ?? '';

/** The skill the button `place` of the character is now; the skill itself for everybody without an answer. */
export const skillFormOf = ({ world, content }: Asking, entity: EntityId, place: string): string =>
  formOf(content.branches, classOf(world, entity), answerNowOf(world, entity), place);

/** The button on which the skill `form` lies for the character now: the id of its cooldown. */
export const skillPlaceOf = ({ world, content }: Asking, entity: EntityId, form: string): string =>
  placeOf(content.branches, classOf(world, entity), answerNowOf(world, entity), form);

/** The skills that are only the form of some button: of any class, any answer. */
const forms = new WeakMap<NonNullable<ContentBundle['branches']>, ReadonlySet<string>>();

/** Whether the skill belongs to a branch. Nobody has one without an answer, so what is said of these changes nothing for all others. */
export function isBranchSkill({ branches }: Pick<ContentBundle, 'branches'>, skillId: string) {
  if (!branches) return false;
  let known = forms.get(branches);
  if (!known) {
    const ranks = Object.values(branches.classes).flatMap(({ stay, go }) => [stay, go]);
    known = new Set(ranks.flatMap((branch) => branch.ranks.map(({ form }) => form)));
    forms.set(branches, known);
  }
  return known.has(skillId);
}

/** The buttons (places) that are another skill with `now` than with `before`. */
export function placesBetween(
  { world, content }: Asking,
  entity: EntityId,
  before: AnswerNow | null,
  now: AnswerNow | null,
): string[] {
  const { branches } = content;
  const classId = classOf(world, entity);
  const both = [before, now].flatMap((answer) => changedPlaces(branches, classId, answer));
  return [...new Set(both.map(({ place }) => place))].filter(
    (place) => formOf(branches, classId, before, place) !== formOf(branches, classId, now, place),
  );
}

/** Ranks of the branches of this character's class (the same for all), 0 = it can have no answer: no class with branches, a bot. */
export function ranksOf({ world, content }: Asking, entity: EntityId): number {
  const classId = classOf(world, entity);
  const { classes } = content.branches ?? {};
  if (!classes || isBot(world, entity)) return 0;
  return Object.entries(classes).find(([id]) => id === classId)?.[1].stay.ranks.length ?? 0;
}

const isSame = (a: AnswerNow | null, b: AnswerNow | null): boolean =>
  a === b || (a !== null && b !== null && a.answer === b.answer && a.rank === b.rank);

/** @internal Changes fields of the answer and says so. False when it is what it was. */
export function writeBranch(
  { world, bus }: SimContext,
  entity: EntityId,
  cause: BranchChangeCause,
  changes: Partial<Branch>,
): boolean {
  const before = stored(world, entity);
  const next = { ...before, ...changes };
  if (
    before.answer === next.answer &&
    before.rank === next.rank &&
    before.trial === next.trial &&
    isSame(before.staff, next.staff)
  ) {
    return false;
  }
  if (next.answer === null && next.trial === null && next.staff === null) {
    world.remove(entity, Branch);
  } else {
    world.add(entity, Branch, next);
  }
  bus.emit('branches.changed', {
    entity,
    cause,
    before: countingOf(before),
    now: countingOf(next),
  });
  return true;
}

/** The module `answers`: the own answer from now on. What was learned stays, the first button comes with the first answer. */
export function giveAnswer(ctx: SimContext, entity: EntityId, answer: BranchAnswer): boolean {
  if (ranksOf(ctx, entity) === 0) return false;
  const rank = Math.max(1, stored(ctx.world, entity).rank);
  return writeBranch(ctx, entity, 'choose', { answer, rank });
}

/** The module `answers`: one more button, already paid. */
export const learnRank = (ctx: SimContext, entity: EntityId, rank: number): boolean =>
  writeBranch(ctx, entity, 'learn', { rank });

/**
 * The module `encounters`: a fight with `lends` begins (`answer`), or is over in whatever way (`null`). False when nothing changed or the
 * character can have no answer.
 */
export function lendForTrial(
  ctx: SimContext,
  entity: EntityId,
  answer: BranchAnswer | null,
): boolean {
  if (!ctx.world.exists(entity) || (answer !== null && ranksOf(ctx, entity) === 0)) return false;
  return writeBranch(ctx, entity, 'trial', { trial: answer });
}
