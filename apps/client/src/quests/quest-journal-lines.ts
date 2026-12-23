/** M6.1 (docs/milestones/M6.1.md §9.7): the lines of quests in the Deník tab of the chat. Pure. */
import type { JournalEntry } from '../chat/journal';

export type QuestLine = 'accept' | 'ready' | 'complete' | 'abandon';

export const questLine = (line: QuestLine, name: string): JournalEntry => ({
  i18nKey: `ui.quests.log_${line}`,
  params: { name },
});
