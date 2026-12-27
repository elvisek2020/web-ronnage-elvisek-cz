/**
 * The quest log of the own character for whoever is made without it: the panel „Správa hry“ (`ui/admin/quests-tab.ts`) comes from `app.ts`, which hands
 * it nothing about quests. One page has one character in the world, so this is one memory of the page (as `npc/presence.ts`); `ui/quests/quests-ui.ts`
 * keeps it.
 */
import type { QuestLogStore } from './quest-store';

export type OwnQuestLog = Pick<QuestLogStore, 'words' | 'who' | 'bagCount' | 'subscribe'>;

let own: OwnQuestLog | null = null;

/** Null outside the world. */
export const ownQuestLog = (): OwnQuestLog | null => own;

/** From now on this log is the own one, until the returned function is called. */
export function keepOwnQuestLog(log: OwnQuestLog): () => void {
  own = log;
  return () => {
    if (own === log) own = null;
  };
}
