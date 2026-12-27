/**
 * P3 (docs/milestones/T2.md §7.4): from the quay of Kotvín one sees Pan domácí walk. The server tells of creatures only near the character, so his lamp from afar is a guess
 * of the picture: he is at home while the sea stands high, until this client has seen for itself that he is beaten. Pure.
 */
import { isBetweenPhases, type TideNow } from '@ronnage/shared';
import type { QuestLogStore } from '../../quests/quest-store';
import type { TidalMob } from '../../shoals/shoal-guide';

/** Inside of this the figure itself would be there (m): nothing is guessed. */
export const SEEN_M = 80;

export class FarLamp {
  /** Seen in this flood: `there` = alive in sight, `gone` = beaten. */
  private seen: 'there' | 'gone' | null = null;

  constructor(readonly who: TidalMob) {}

  /** He is in sight, or dead there. */
  sees(dead: boolean): void {
    this.seen = dead ? 'gone' : 'there';
  }

  /** He is out of sight; one that is beaten stays so. */
  loses(): void {
    if (this.seen === 'there') this.seen = null;
  }

  /** As far as anybody here knows he is at home now. */
  isHome(now: TideNow | null): boolean {
    return now !== null && isBetweenPhases(now.phase, this.who.phase) && this.seen !== 'gone';
  }

  /** Where the light is guessed now, null = nowhere. */
  at(
    now: TideNow | null,
    self: { readonly x: number; readonly z: number } | null,
  ): TidalMob['at'] | null {
    if (!now || !isBetweenPhases(now.phase, this.who.phase)) {
      // The next flood brings him again.
      this.seen = null;
      return null;
    }
    if (this.seen !== null || !self) return null;
    const { at } = this.who;
    return Math.hypot(at.x - self.x, at.z - self.z) > SEEN_M ? at : null;
  }
}

/** Whoever looks round from these lanterns of `quest.light_that_walks` is looking for his light. */
const LOOKOUT = 'brodec_lookout';
/** Pure. */
export const looksForLight = (log: Pick<QuestLogStore, 'who' | 'task'>): boolean =>
  [...(log.who()?.active ?? [])].some(([questId, { counts, stage }]) =>
    (log.task(questId)?.stages[stage] ?? []).some(
      (one) => one.kind === 'use' && one.object === LOOKOUT && (counts[one.id] ?? 0) < one.count,
    ),
  );
/** So bright it is by day (0–1): the light the quest is about must be seen whenever somebody asks for it. */
export const WANTED_LIGHT = 1;
/** One way there and back (s), and how far to each side and in depth he wanders (m): 2.4 m/s at most, as he walks. */
const WALK = { there_s: 40, sideM: 14, deepM: 3, southM: 4 } as const;

/**
 * P2: the light that walks while its quest looks for it. He himself only comes with the flood, three quarters of the time nobody would see anything, so the picture lets
 * his lamp go up and down the sand south of the lanterns, at every hour. Null = so near that one would see who carries it. Pure.
 */
export function wantedWalk(
  { at }: Pick<TidalMob, 'at'>,
  self: { readonly x: number; readonly z: number } | null,
  nowMs: number,
): TidalMob['at'] | null {
  if (!self) return null;
  const turn = (nowMs / 1000 / WALK.there_s) * Math.PI * 2;
  const x = at.x + WALK.sideM * Math.sin(turn);
  const z = at.z + WALK.southM + WALK.deepM * Math.sin(turn * 2);
  return Math.hypot(at.x - self.x, at.z - self.z) > SEEN_M ? { x, z } : null;
}
