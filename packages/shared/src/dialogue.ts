/**
 * M6 dialogue conditions (ADR 0049, docs/milestones/M6.md §9.1). Pure: the sim module `npc` collects
 * the facts (`registerDialogueFacts`) and evaluates start entries and options with these functions.
 */
import type {
  Dialogue,
  DialogueCondition,
  DialogueNode,
  DialogueOption,
} from '@ronnage/content-schema';

/**
 * What is known about a character talking to one NPC. M6.1 extends the interface with quest facts
 * (optional fields) together with the fields of `DialogueCondition`.
 */
export interface DialogueFacts {
  level: number;
  classId: string;
  /** This is the character's first conversation with the NPC since the zone started. */
  firstVisit: boolean;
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
