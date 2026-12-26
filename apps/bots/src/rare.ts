/**
 * M4.19 after the merge with M4.18 (docs/modules/bots.md): rare creatures belong to people. A bot never attacks one, so
 * it must not take a quest that asks for one either: its kills would call the creature and nobody would finish it.
 */
import { type ContentBundle, type QuestObjectiveKind, rareHuntsOf } from '@ronnage/content-schema';

/** The content as the bots read it: the server offers these quests, they never ask for them. */
export function withoutRareHunts(content: ContentBundle): ContentBundle {
  const { quests } = content;
  if (!quests) return content;
  const hunts = rareHuntsOf(quests, content.zones);
  return {
    ...content,
    quests: { ...quests, quests: quests.quests.filter(({ id }) => hunts[id] === undefined) },
  };
}

/**
 * R2.2 (docs/modules/bots.md): creatures that are people, the Popeláři: their camps are part of the story, so they are for players
 * like the rare ones. By the template, the state of a creature does not say it.
 */
export function creaturePeopleOf({ mobs }: Pick<ContentBundle, 'mobs'>): ReadonlySet<string> {
  return new Set(
    Object.values(mobs).flatMap(({ id, appearance }) => (appearance.person ? [id] : [])),
  );
}

/** The content without the chapters that lead into those camps (chapter 7), and without side quests that ask for such a creature. */
export function withoutCreaturePeople(content: ContentBundle): ContentBundle {
  const { quests } = content;
  const people = creaturePeopleOf(content);
  if (!quests || people.size === 0) return content;
  const asks = ({ stages }: (typeof quests.quests)[number]) =>
    stages.some(({ objectives }) =>
      objectives.some((goal) => goal.kind === 'kill' && goal.mobs.some((id) => people.has(id))),
    );
  const chapters = new Set(quests.quests.filter(asks).flatMap(({ chapter }) => chapter ?? []));
  return {
    ...content,
    quests: {
      ...quests,
      quests: quests.quests.filter(
        (quest) => !asks(quest) && !(quest.chapter !== undefined && chapters.has(quest.chapter)),
      ),
    },
  };
}

/** Goals no bot takes. */
const FOR_PLAYERS: ReadonlySet<QuestObjectiveKind> = new Set([
  'event',
  'encounter',
  'answer', // R3: a bot has no answer
]);

/**
 * R2.3 (docs/modules/bots.md): events belong to players. Without the quests that ask for a part in one, and without every board
 * that has such a contract: a board draws the contracts of a day from its whole pool, so one alone cannot be left out. The same
 * for a private fight (R2.4): a bot has no business on the top of Černá Hláska and never starts one.
 */
export function withoutEvents(content: ContentBundle): ContentBundle {
  const { quests } = content;
  if (!quests) return content;
  const asks = ({ stages }: (typeof quests.quests)[number]) =>
    stages.some(({ objectives }) => objectives.some(({ kind }) => FOR_PLAYERS.has(kind)));
  return {
    ...content,
    quests: {
      ...quests,
      quests: quests.quests.filter((quest) => !asks(quest)),
      boards: quests.boards.filter(
        ({ contracts }) => !contracts.some(({ objective }) => FOR_PLAYERS.has(objective.kind)),
      ),
    },
  };
}
