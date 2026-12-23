/** M6.1: the quest log of a zone connection, kept from the messages like in a client. Pure. */
import type {
  QuestCompletedMessage,
  QuestEntry,
  QuestLogMessage,
  QuestUpdateMessage,
} from '@ronnage/protocol';

/** The log of the own character as a client keeps it. */
export interface QuestView {
  available: boolean;
  day: string;
  active: QuestEntry[];
  done: string[];
  doneToday: string[];
}

export const questViewOf = (log: QuestLogMessage): QuestView => ({
  available: log.available,
  day: log.day,
  active: log.active.map((entry) => ({ ...entry })),
  done: [...log.done],
  doneToday: [...log.doneToday],
});

export function applyQuestUpdate(view: QuestView, update: QuestUpdateMessage): QuestView {
  const { questId, entry } = update;
  if (!entry) return { ...view, active: view.active.filter((q) => q.questId !== questId) };
  const known = view.active.some((q) => q.questId === questId);
  const active = known
    ? view.active.map((q) => (q.questId === questId ? entry : q))
    : [...view.active, entry];
  return { ...view, active };
}

export function applyQuestCompleted(view: QuestView, message: QuestCompletedMessage): QuestView {
  const { questId, period } = message;
  const add = (ids: string[]) => (ids.includes(questId) ? ids : [...ids, questId]);
  return {
    ...view,
    active: view.active.filter((q) => q.questId !== questId),
    done: period === '' ? add(view.done) : view.done,
    doneToday: period !== '' && period === view.day ? add(view.doneToday) : view.doneToday,
  };
}

/** One line per quest, order and empty fields ignored: comparable between client and CLI. */
export function questFingerprint(view: {
  active: readonly QuestEntry[];
  done: readonly string[];
}): string {
  const active = view.active.map(({ questId, period, stage, counts, points }) => {
    const pairs = Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : 1));
    const used = Object.entries(points ?? {})
      .filter(([, list]) => list.length > 0)
      .map(([id, list]) => `${id}:${[...list].sort((a, b) => a - b).join('+')}`);
    return `${questId}|${period}|${stage}|${pairs.map(([id, n]) => `${id}=${n}`).join(',')}|${used.join(',')}`;
  });
  return JSON.stringify({ active: active.sort(), done: [...view.done].sort() });
}
