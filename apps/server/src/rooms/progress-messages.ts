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

/** True when both `progress` messages carry the same numbers (null = never sent). */
export function sameProgress(a: ProgressMessage | null, b: ProgressMessage): boolean {
  return (
    a !== null && a.level === b.level && a.xp === b.xp && a.xpToNext === b.xpToNext && a.sp === b.sp
  );
}

const STAT_FIELDS = [
  'level',
  'maxHp',
  'maxMp',
  'patk',
  'pdef',
  'matk',
  'mdef',
  'atkSpeed',
  'critChance',
  'attackRange',
] as const satisfies readonly (keyof StatsMessage)[];

const ATTRIBUTE_FIELDS = [
  'str',
  'dex',
  'con',
  'int',
  'wis',
  'will',
] as const satisfies readonly (keyof StatsMessage['attributes'])[];

/** True when both `stats` messages carry the same numbers (null = never sent). */
export function sameStats(a: StatsMessage | null, b: StatsMessage): boolean {
  if (a === null) return false;
  return (
    STAT_FIELDS.every((field) => a[field] === b[field]) &&
    ATTRIBUTE_FIELDS.every((field) => a.attributes[field] === b.attributes[field])
  );
}
