/**
 * P2 to P4 (docs/modules/client-shoals.md „Co je vidět“): what the character saw, read or heard at an object of a quest. Without it one presses „Použít“ at a lantern, a
 * stick or a stone and learns from whoever pays for it what one is supposed to have seen. Pure.
 */
import type { QuestLogStore } from '../../quests/quest-store';

type Log = Pick<QuestLogStore, 'who' | 'task'>;

export interface UseNow {
  /** Quest and objective. */
  readonly key: string;
  /** Id of the object. */
  readonly object: string;
  /** Points of it that were used. */
  readonly used: number;
  /** Index of the point used last; null = the log does not know it any more. */
  readonly last: number | null;
}

/** Every `use` of the running quests; null = the log is closed and says nothing. */
export function usesNow(log: Log): readonly UseNow[] | null {
  const who = log.who();
  if (!who) return null;
  return [...who.active].flatMap(([questId, { counts, points, stage }]) =>
    (log.task(questId)?.stages ?? []).flatMap((objectives, index) =>
      objectives.flatMap((one): UseNow[] => {
        if (one.kind !== 'use') return [];
        const used = stage > index ? one.count : Math.min(counts[one.id] ?? 0, one.count);
        const last = points[one.id]?.at(-1) ?? null;
        return [{ key: `${questId}|${one.id}`, object: one.object, used, last }];
      }),
    ),
  );
}

/** Where the words may be, the first that are there count: those of the very place (H1), else those of how far one has come. */
export const seenKeys = ({ last, object, used }: Omit<UseNow, 'key'>): readonly string[] => [
  ...(last === null ? [] : [`quest_seen.${object}.at_${last + 1}`]),
  `quest_seen.${object}.${used}`,
];

/** What was used since the last look; a quest that was not there before has nothing to tell. */
export function usedSince(before: readonly UseNow[], now: readonly UseNow[]): readonly UseNow[] {
  const had = new Map(before.map(({ key, used }) => [key, used]));
  return now.filter(({ key, used }) => used > (had.get(key) ?? used));
}
