/** H1 (docs/modules/client-castle-life.md „Co se mění“): the castle Strážov as one player sees it, out of the quests it has finished. Nothing is stored for it. Pure. */
import type { QuestLogStore } from '../../quests/quest-store';
import { BASTIONS, type Bastion, type CastleLook } from '../../render/castle-life';
import { castleHook } from '../../render/town/castle-hooks';

/** Fixed in docs/milestones/H1.md §5, never renamed. */
export const CASTLE_QUESTS = {
  lantern: 'quest.light_in_the_castle',
  table: 'quest.eight_spoons',
  round: 'quest.the_round',
  banner: 'quest.fell_asleep',
} as const;
const FIRE_OBJECT = 'bastion_fire';
const BANNER_OBJECT = 'banner_hook';
/** The kindling lies in the corner under its basket (m). */
const UNDER_M = 8;

type Log = Pick<QuestLogStore, 'catalog' | 'openObjects' | 'who'>;

/** Null = the log is closed and says nothing. */
export function castleLookOf(log: Log): CastleLook | null {
  const who = log.who();
  const { catalog } = log;
  if (!who || !catalog) return null;
  const { banner, lantern, round, table } = CASTLE_QUESTS;
  const isLit = (id: Bastion): boolean => {
    const at = castleHook(`fire_${id}`);
    return !log
      .openObjects()
      .filter(({ objectId }) => objectId === FIRE_OBJECT)
      .some(({ points }) => points.some(({ x, z }) => Math.hypot(x - at.x, z - at.z) < UNDER_M));
  };
  const fire = (id: Bastion): CastleLook['fires'][Bastion] => {
    if (who.done.has(round)) return 'nightly';
    return who.active.has(round) && isLit(id) ? 'now' : null;
  };
  /** It hangs as soon as it was hung up, not only once Kunhuta has heard of it. */
  const isHung = (): boolean => {
    const progress = who.active.get(banner);
    const stages = catalog.quests.find(({ id }) => id === banner)?.stages ?? [];
    return stages.some(({ objectives }, stage) =>
      objectives.some(
        (one) =>
          one.kind === 'use' &&
          one.object === BANNER_OBJECT &&
          progress?.stage === stage &&
          (progress.counts[one.id] ?? 0) >= one.count,
      ),
    );
  };
  const chapters = catalog.chapters.filter(({ id }) => {
    const own = catalog.quests.filter(
      ({ chapter, classes }) =>
        chapter === id && (!classes || classes.some((id) => id === who.classId)),
    );
    return own.length > 0 && own.every((quest) => who.done.has(quest.id));
  });
  return {
    lantern: who.done.has(lantern),
    table: who.done.has(table),
    fires: Object.fromEntries(BASTIONS.map((id) => [id, fire(id)])) as CastleLook['fires'],
    banner: who.done.has(banner) || isHung(),
    chapters: new Set(chapters.map(({ order }) => order)),
  };
}

/** Bastions whose fire began to burn between two looks. */
export const kindledSince = (before: CastleLook, now: CastleLook): Bastion[] =>
  BASTIONS.filter((id) => now.fires[id] === 'now' && before.fires[id] === null);

/** The bell strikes four times a day of the game; the day begins at midnight. */
export const quarterOf = (hour: number): number => Math.floor(hour / 6) % 4;
