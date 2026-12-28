/**
 * M6 dialogue conditions (ADR 0049, docs/milestones/M6.md §9.1). Pure: the sim module `npc` collects
 * the facts (`registerDialogueFacts`) and evaluates start entries and options with these functions.
 */
import type {
  BranchAnswer,
  Dialogue,
  DialogueCondition,
  DialogueNode,
  DialogueOption,
} from '@ronnage/content-schema';

/** What is known about a character talking to one NPC. */
export interface DialogueFacts {
  level: number;
  classId: string;
  /** This is the character's first conversation with the NPC since the zone started. */
  firstVisit: boolean;
  /**
   * M6.1 (second provider, sim module `quests`): finished one-time quests and running ones. Absent
   * (no quest content, log not loaded) = a condition on them never holds.
   */
  questsDone?: Pick<ReadonlySet<string>, 'has'>;
  questsActive?: Pick<ReadonlySet<string>, 'has'>;
  /** M6.5: the stop where this NPC stands now, `WALK_ROAD` on the way; absent = it does not walk. */
  atStop?: string;
  /** R2.3: chains of events by id: the step that is announced or runs, the aftermath that lasts. Absent = nothing goes on. */
  events?: Pick<ReadonlyMap<string, ChainFacts>, 'get'>;
  /** R3: the own answer of the character („Až se setmí, co uděláš?“); absent = none yet. */
  answer?: BranchAnswer;
}

/** What people know about a chain of events. */
export interface ChainFacts {
  step: string | null;
  aftermath: string | null;
}

function eventHolds(
  { id, step, aftermath }: NonNullable<DialogueCondition['event']>,
  facts: Readonly<DialogueFacts>,
): boolean {
  const chain = facts.events?.get(id);
  if (!chain) return false;
  if (aftermath !== undefined) return chain.aftermath === aftermath;
  return step === undefined ? chain.step !== null : chain.step === step;
}

/** True when every given field of `when` holds; no condition always holds. */
export function conditionHolds(
  when: DialogueCondition | undefined,
  facts: Readonly<DialogueFacts>,
): boolean {
  if (!when) return true;
  if (when.first_visit && !facts.firstVisit) return false;
  if (when.level_min !== undefined && facts.level < when.level_min) return false;
  if (when.level_max !== undefined && facts.level > when.level_max) return false;
  if (when.class !== undefined && facts.classId !== when.class) return false;
  if (when.quest_done !== undefined && !facts.questsDone?.has(when.quest_done)) return false;
  if (when.quest_open !== undefined && (facts.questsDone?.has(when.quest_open) ?? true))
    return false;
  if (when.quest_active !== undefined && !facts.questsActive?.has(when.quest_active)) return false;
  if (when.answer !== undefined && facts.answer !== when.answer) return false;
  if (when.at_stop !== undefined && facts.atStop !== when.at_stop) return false;
  if (when.event && !eventHolds(when.event, facts)) return false;
  return true;
}

/** Id of the node a conversation opens with: the first start entry that holds, null for none. */
export function startNodeOf(
  dialogue: Pick<Dialogue, 'start'>,
  facts: Readonly<DialogueFacts>,
): string | null {
  return dialogue.start.find((entry) => conditionHolds(entry.when, facts))?.node ?? null;
}

/** The options of a node this character may choose now, in content order. */
export function visibleOptions(
  node: Pick<DialogueNode, 'options'>,
  facts: Readonly<DialogueFacts>,
): DialogueOption[] {
  return node.options.filter((option) => conditionHolds(option.when, facts));
}
