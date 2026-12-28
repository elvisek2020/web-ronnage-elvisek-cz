/**
 * R3 (docs/milestones/R3.md §4, ADR 0093): `content/branches.yaml`. The schema holds one branch; here: every class has both answers with as many
 * ranks at the same prices (fewer only for a class of fewer skills), only buttons of the first page change, and a form is a skill nobody else has. `skills.ts` takes the forms for used.
 * P6: the ranks behind the buttons, one rule for each button, at the same levels and prices everywhere, and with something to work on (branch-rules.ts).
 */
import {
  BRANCH_ANSWERS,
  BRANCH_LIMITS,
  type Balance,
  type Branch,
  type BranchAnswer,
  type BranchesContent,
  type CharacterClass,
  type Encounter,
  type Item,
  type Mob,
  type Npc,
  type QuestsContent,
  type Skill,
} from '@ronnage/content-schema';
import { readiedByRule, ruleMisfit } from './branch-rules';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

export const BRANCHES_FILE = 'branches.yaml';

type Collection<T> = ReadonlyMap<string, Loaded<T>>;

/** Every form of the file, each once. */
export const branchFormsOf = ({ classes }: Pick<BranchesContent, 'classes'>): string[] => [
  ...new Set(
    Object.values(classes).flatMap((one) =>
      BRANCH_ANSWERS.flatMap((answer) => one[answer].ranks.map(({ form }) => form)),
    ),
  ),
];

/** The skills an effect makes ready (`ready`, `dot.on_end`). */
export const readiedBy = ({ effects }: Pick<Skill, 'effects'>): string[] =>
  effects.flatMap((effect) => {
    if (effect.kind === 'ready') return effect.skills;
    return effect.kind === 'dot' ? (effect.on_end?.ready ?? []) : [];
  });

export interface BranchCheckInput {
  branches: Loaded<BranchesContent> | undefined;
  classes: Collection<CharacterClass>;
  skills: Collection<Skill>;
  mobs: Collection<Mob>;
  items: Collection<Item>;
  encounters: Collection<Encounter>;
  npcs: Collection<Npc>;
  /** Undefined when there are none or their files are broken: nothing about them is reported then. */
  quests: QuestsContent | undefined;
  balance: Balance | undefined;
  invalidIds: ReadonlySet<string>;
}

export function checkBranches(input: BranchCheckInput): ContentIssue[] {
  const { branches, encounters, invalidIds } = input;
  const quests = input.quests && new Map(input.quests.quests.map((quest) => [quest.id, quest]));
  const issues: ContentIssue[] = [];
  for (const { value, source } of encounters.values()) {
    if (value.lends !== undefined && !branches)
      issues.push(issueAt(source, ['lends'], `needs content/${BRANCHES_FILE}`));
    if (value.free_after !== undefined && quests && !quests.has(value.free_after))
      issues.push(issueAt(source, ['free_after'], `unknown quest "${value.free_after}"`));
  }
  const teachers = [...input.npcs.values()].filter(({ value }) => value.answers);
  // Both would be the fifth tab of one talk (`tabOfDigit` of the client).
  for (const { value, source } of teachers)
    if (value.buckles)
      issues.push(issueAt(source, ['answers'], 'whoever tempers buckles teaches no answers'));
  // The candle is a consumable, so a trader pays the usual quarter for it and never lists it as junk; but nobody eats it by mistake.
  const candle = branches?.value.question?.candle;
  for (const { value: item, source } of input.items.values()) {
    if (item.id === candle) {
      if (item.type !== 'consumable' || item.use || item.draught)
        issues.push(issueAt(source, ['type'], 'the candle must be a consumable without use'));
    } else if (item.type === 'consumable' && !item.use) {
      issues.push(issueAt(source, ['use'], 'consumable must define use'));
    }
  }
  if (!branches) return issues;

  const { classes, level, question } = branches.value;
  const at = (path: PropertyKey[], message: string) =>
    issues.push(issueAt(branches.source, path, message));
  if (input.balance && level > input.balance.xp_curve.max_level)
    at(['level'], `${level} exceeds balance xp_curve.max_level`);
  if (question && quests) {
    const stages = quests.get(question.quest)?.stages;
    if (!stages) at(['question', 'quest'], `unknown quest "${question.quest}"`);
    else if (!stages.some(({ objectives }) => objectives.some(({ kind }) => kind === 'answer')))
      at(['question', 'quest'], `"${question.quest}" has no objective of the kind "answer"`);
  }
  if (question && !input.items.has(question.candle) && !invalidIds.has(question.candle))
    at(['question', 'candle'], `unknown items reference "${question.candle}"`);
  if (question && teachers.length === 0)
    at(['question'], 'nobody teaches the next buttons (`answers: true` of an NPC)');
  if (question) {
    for (const answer of BRANCH_ANSWERS) {
      const fights = [...encounters.values()].filter(({ value }) => value.lends === answer);
      if (fights.length !== 1)
        at(
          ['question'],
          `needs exactly one encounter that lends "${answer}", not ${fights.length}`,
        );
    }
  }

  for (const id of input.classes.keys())
    if (!Object.hasOwn(classes, id)) at(['classes'], `"${id}" has no answers`);

  const listed = new Set<string>(
    [...input.classes.values(), ...input.mobs.values()].flatMap(({ value }) => value.skills),
  );
  const ids = new Set<string>();
  // The first branch with the most ranks says the prices.
  const [longest] = Object.values(classes)
    .flatMap((answers) => BRANCH_ANSWERS.map((answer) => answers[answer].ranks))
    .sort((a, b) => b.length - a.length);
  const prices = (longest ?? []).map(({ sp }) => sp);
  // P6: the first branch with deeper ranks says their levels and prices.
  const deeperTerms = Object.values(classes)
    .flatMap((answers) => BRANCH_ANSWERS.map((answer) => answers[answer].deeper))
    .find((deeper) => deeper !== undefined)
    ?.map((rank) => ({ level: rank.level, sp: rank.sp }));
  for (const [classId, answers] of Object.entries(classes)) {
    const cls = input.classes.get(classId)?.value;
    if (!cls && !invalidIds.has(classId))
      at(['classes', classId], `unknown classes reference "${classId}"`);
    for (const answer of BRANCH_ANSWERS)
      checkBranch({ classId, answer, branch: answers[answer], cls });
  }

  /** P6: rank n + 3 belongs to the button of rank n. Only behind all three, or `open_ranks: 3` would not close it. */
  function checkDeeper(
    { deeper, ranks }: Branch,
    has: ReadonlySet<string> | undefined,
    here: (path: PropertyKey[], message: string) => void,
  ): void {
    if (!deeper) return;
    if (ranks.length !== BRANCH_LIMITS.maxButtons || deeper.length !== ranks.length) {
      here(['deeper'], `needs ${BRANCH_LIMITS.maxButtons} buttons and one rule for each`);
      return;
    }
    const forms = ranks.flatMap((rank) => input.skills.get(rank.form)?.value ?? []);
    deeper.forEach(({ form, level: from, sp, rule }, i) => {
      const button = ranks[i]!.form;
      if (form !== button)
        here(['deeper', i, 'form'], `the button of this number is "${button}", not "${form}"`);
      if (from <= (deeper[i - 1]?.level ?? level))
        here(['deeper', i, 'level'], 'must be above the level of the rank before it');
      if (input.balance && from > input.balance.xp_curve.max_level)
        here(['deeper', i, 'level'], `${from} exceeds balance xp_curve.max_level`);
      if (from !== deeperTerms?.[i]?.level || sp !== deeperTerms[i]?.sp)
        here(['deeper', i], 'all branches have the same levels and prices');
      const skill = form === button ? input.skills.get(form)?.value : undefined;
      const misfit = skill && ruleMisfit(rule, { button: skill, forms });
      if (misfit) here(['deeper', i, 'rule'], `"${rule.kind}" on "${form}" ${misfit}`);
      for (const id of readiedByRule(rule))
        if (has && !has.has(id))
          here(['deeper', i, 'rule'], `makes "${id}" ready, which nobody of this branch has`);
    });
  }

  function checkBranch(one: {
    classId: string;
    answer: BranchAnswer;
    branch: Branch;
    cls: CharacterClass | undefined;
  }): void {
    const { classId, answer, branch, cls } = one;
    const here = (path: PropertyKey[], message: string) =>
      at(['classes', classId, answer, ...path], message);
    if (ids.has(branch.id)) here(['id'], `"${branch.id}" stands twice`);
    ids.add(branch.id);
    const firstPage: readonly string[] = cls?.skills.slice(0, BRANCH_LIMITS.firstPagePlaces) ?? [];
    // A class with fewer skills than ranks has fewer buttons that can change.
    const wanted = cls ? prices.slice(0, firstPage.length) : prices;
    const own = branch.ranks.map(({ sp }) => sp);
    if (own.length !== wanted.length || own.some((sp, i) => sp !== wanted[i]))
      here(['ranks'], 'all branches have the same ranks at the same prices');
    const has = new Set<string>([...(cls?.skills ?? []), ...branch.ranks.map(({ form }) => form)]);
    checkDeeper(branch, cls && has, here);
    branch.ranks.forEach(({ place, form }, i) => {
      if (cls && !firstPage.includes(place))
        here(
          ['ranks', i, 'place'],
          `"${place}" is none of the first ${BRANCH_LIMITS.firstPagePlaces} skills of ${classId}`,
        );
      const skill = input.skills.get(form)?.value;
      if (!skill) {
        if (!invalidIds.has(form)) here(['ranks', i, 'form'], `unknown skills reference "${form}"`);
        return;
      }
      if (listed.has(form))
        here(['ranks', i, 'form'], `"${form}" belongs to a class or a creature already`);
      if (skill.level_required !== level)
        here(['ranks', i, 'form'], `"${form}" must have level_required ${level}`);
      for (const id of readiedBy(skill))
        if (!has.has(id) && cls)
          here(['ranks', i, 'form'], `makes "${id}" ready, which nobody of this branch has`);
    });
  }
  return issues;
}
