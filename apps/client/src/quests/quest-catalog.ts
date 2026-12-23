/**
 * M6.1: the quest catalog of the build (`virtual:ronnage-quests`, vite-quests.ts), an own chunk that
 * loads with the world. A chunk that cannot be loaded (a new version was just deployed) means no
 * quests until the page is loaded again; the game itself goes on.
 */
import type { QuestCatalog } from '@ronnage/content-schema';

let loading: Promise<QuestCatalog | null> | null = null;

export function loadQuestCatalog(): Promise<QuestCatalog | null> {
  loading ??= import('virtual:ronnage-quests')
    .then((module) => module.default)
    .catch(() => {
      loading = null;
      return null;
    });
  return loading;
}
