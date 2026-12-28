import type {
  LevelUpMessage,
  ProgressMessage,
  StatsMessage,
  XpGainMessage,
} from '@ronnage/protocol';
import type { ProgressSnapshot, SimEvents, StatSheet } from '@ronnage/sim';

/**
 * Translation between `progression` sim state/events and the owner-only protocol messages
 * `progress`, `stats`, `xp_gain` and `level_up` (M4.md §3, §6). Pure; the room decides who
 * receives them and when (change detection against the last message sent).
 */

/** `progress {level, xp, xpToNext, sp}` from `progressOf` (copied: the snapshot is not kept). */
export function progressMessageOf(progress: ProgressSnapshot): ProgressMessage {
  return {
    level: progress.level,
    xp: progress.xp,
    xpToNext: progress.xpToNext,
    sp: progress.sp,
  };
}

/** `stats {level, attributes, maxHp, …}` from the `StatSheet` and the current level. */
export function statsMessageOf(level: number, sheet: StatSheet): StatsMessage {
  const { attributes: a, stats: s } = sheet;
  return {
    level,
    attributes: { str: a.str, dex: a.dex, con: a.con, int: a.int, wis: a.wis, will: a.will },
    maxHp: s.maxHp,
    maxMp: s.maxMp,
    patk: s.patk,
    pdef: s.pdef,
    matk: s.matk,
    mdef: s.mdef,
    atkSpeed: s.atkSpeed,
    critChance: s.critChance,
    attackRange: s.attackRange,
  };
}

/** `xp_gain {xp, sp, source}` of one `progression.xp_gained` event. */
export function xpGainMessageOf(event: SimEvents['progression.xp_gained']): XpGainMessage {
  return { xp: event.xp, sp: event.sp, source: event.source };
}

/** `level_up {level}` of one `progression.leveled_up` event (one even for several levels). */
export function levelUpMessageOf(event: SimEvents['progression.leveled_up']): LevelUpMessage {
  return { level: event.level };
}

/** True when the last `progress` message carries these numbers (null = never sent): asked before a new one is built. */
export function sameProgress(a: ProgressMessage | null, b: ProgressSnapshot): boolean {
  return (
    a !== null && a.level === b.level && a.xp === b.xp && a.xpToNext === b.xpToNext && a.sp === b.sp
  );
}

/**
 * True when the last `stats` message carries this sheet and level (null = never sent). Asked for every client in every tick, so it
 * compares the numbers of the sheet itself and builds nothing; a field added to `statsMessageOf` belongs here, too (tested).
 */
export function sameStats(last: StatsMessage | null, level: number, sheet: StatSheet): boolean {
  if (last === null || last.level !== level) return false;
  const { attributes: was } = last;
  const { attributes: is, stats } = sheet;
  return (
    last.maxHp === stats.maxHp &&
    last.maxMp === stats.maxMp &&
    last.patk === stats.patk &&
    last.pdef === stats.pdef &&
    last.matk === stats.matk &&
    last.mdef === stats.mdef &&
    last.atkSpeed === stats.atkSpeed &&
    last.critChance === stats.critChance &&
    last.attackRange === stats.attackRange &&
    was.str === is.str &&
    was.dex === is.dex &&
    was.con === is.con &&
    was.int === is.int &&
    was.wis === is.wis &&
    was.will === is.will
  );
}
