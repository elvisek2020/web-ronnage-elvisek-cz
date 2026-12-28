import type { CharacterRecord } from '../characters/types';
import type { QuestXpMarks } from './quest-xp-marks';

/** How long where and how a character left counts after its leave save finished (M2.md §6.5), whatever the row says. */
const RECENT_LEAVE_TTL_MS = 30_000;
/**
 * How long it is remembered at all. The row of a join may have been read before that save landed while the join itself hung in a slow database:
 * such a row has a lower version than the one the save wrote, and nobody may start from it.
 */
const RECENT_LEAVE_KEPT_MS = 600_000;

/** Where a character left the world, kept to spawn a quick rejoin there (M2.md §6.5). */
export interface RecentLeave {
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  /** HP/MP the character left with (M3: a rejoin spawns with them; hp 0 = dead -> town). */
  readonly hp: number;
  readonly mp: number;
  /** M4: level, XP inside the level and SP the character left with. */
  readonly level: number;
  readonly xp: number;
  readonly sp: number;
  /** M6.1: the marks that belong to these numbers (the same object goes to the next spawn). */
  readonly questXp: QuestXpMarks;
  /** Record version after the leave save; null while the save is still running. */
  version: number | null;
  /** `Date.now()` when the leave save finished; null while it is still running. */
  settledAtMs: number | null;
}

/** The characters that left this room a while ago. */
export class RecentLeaves {
  private readonly byCharacter = new Map<string, RecentLeave>();

  set(characterId: string, left: RecentLeave): void {
    this.byCharacter.set(characterId, left);
  }

  /** What the character spawns with instead of `record`, undefined = the record is good. Forgets the entry. */
  take(record: Pick<CharacterRecord, 'id' | 'version'>, nowMs: number): RecentLeave | undefined {
    const left = this.byCharacter.get(record.id);
    this.byCharacter.delete(record.id);
    this.prune(nowMs);
    if (!left) return undefined;
    const isRecent = left.settledAtMs === null || left.settledAtMs >= nowMs - RECENT_LEAVE_TTL_MS;
    return isRecent || (left.version ?? 0) > record.version ? left : undefined;
  }

  private prune(nowMs: number): void {
    for (const [characterId, { settledAtMs }] of this.byCharacter) {
      if (settledAtMs !== null && settledAtMs < nowMs - RECENT_LEAVE_KEPT_MS)
        this.byCharacter.delete(characterId);
    }
  }
}
