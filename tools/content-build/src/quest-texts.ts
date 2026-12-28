/**
 * M6.1 (docs/milestones/M6.1.md §4 "Texts"): which i18n keys the quest content needs and how long a
 * text may be. The keys follow from the ids and are never written in the quest YAML.
 */
import {
  chapterNameKey,
  objectiveTextKey,
  questSayKey,
  questTextKey,
  type Companion,
  type QuestObjective,
  type QuestsContent,
} from '@ronnage/content-schema';

/** Longest texts in characters, by the kind of the text. */
export const QUEST_TEXT_LIMITS = {
  name: 40,
  summary: 140,
  offer: 400,
  progress: 180,
  complete: 260,
  say: 260,
  /** A goal is one row of the tracker (216 px at the narrowest, M6-UI.md §11). */
  obj: 48,
} as const;
export type QuestTextKind = keyof typeof QUEST_TEXT_LIMITS;

export interface QuestText {
  key: string;
  kind: QuestTextKind;
  /** False: may be missing (`say`, the own words of a `kill` of one or two mobs...). */
  required: boolean;
}

const QUEST_TEXTS = ['name', 'summary', 'offer', 'progress', 'complete'] as const;
const CONTRACT_TEXTS = ['name', 'summary'] as const;

/** The names of up to two mobs still fit one row („Šerovlk nebo Olšový vlk“). */
const MAX_NAMED_MOBS = 2;

function needsOwnWords(objective: QuestObjective): boolean {
  return (
    objective.kind === 'visit' ||
    objective.kind === 'use' ||
    objective.kind === 'event' ||
    objective.kind === 'encounter' ||
    objective.kind === 'answer' ||
    (objective.kind === 'kill' && objective.mobs.length > MAX_NAMED_MOBS)
  );
}

function objectiveTexts(ownerId: string, objective: QuestObjective): QuestText[] {
  return [
    {
      key: objectiveTextKey(ownerId, objective.id),
      kind: 'obj',
      required: needsOwnWords(objective),
    },
    ...(objective.kind === 'talk'
      ? [{ key: questSayKey(ownerId, objective.id), kind: 'say' as const, required: false }]
      : []),
  ];
}

export const textsOfQuest = (quest: QuestsContent['quests'][number]): QuestText[] => [
  ...QUEST_TEXTS.map((kind) => ({ key: questTextKey(quest.id, kind), kind, required: true })),
  ...quest.stages.flatMap((stage) =>
    stage.objectives.flatMap((objective) => objectiveTexts(quest.id, objective)),
  ),
];

export const textsOfContract = (
  contract: QuestsContent['boards'][number]['contracts'][number],
): QuestText[] => [
  ...CONTRACT_TEXTS.map((kind) => ({ key: questTextKey(contract.id, kind), kind, required: true })),
  ...objectiveTexts(contract.id, contract.objective),
];

export const textsOfChapter = (chapter: QuestsContent['chapters'][number]): QuestText[] => [
  { key: chapterNameKey(chapter.id), kind: 'name', required: true },
];

const OWNED = /^(?:quest|contract|quest_chapter)\./;

/**
 * Quest texts nobody uses (sorted). Only a warning of the CLI, so a release can leave a quest file out
 * without touching the texts; it also shows a mistyped `say.<objective>`.
 */
export function unusedQuestTexts(
  content: QuestsContent | undefined,
  catalog: Readonly<Record<string, string>>,
  /** D2: the quests of companions, which are no part of `content` while those sleep. */
  companions: Readonly<Record<string, Pick<Companion, 'quest'>>> = {},
): string[] {
  const used = new Set(
    content
      ? [
          ...content.chapters.flatMap(textsOfChapter),
          ...content.quests.flatMap(textsOfQuest),
          ...Object.values(companions).flatMap(({ quest }) => textsOfQuest(quest)),
          ...content.boards.flatMap((board) => board.contracts.flatMap(textsOfContract)),
        ].map(({ key }) => key)
      : [],
  );
  return Object.keys(catalog)
    .filter((key) => OWNED.test(key) && !used.has(key))
    .sort();
}
