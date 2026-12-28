/** Profiler section of one `ai.think` run (server histogram `ronnage_ai_tick_duration_ms`). */
export const AI_THINK_SECTION = 'ai.think';

/** A returning mob counts as home within this distance (m, M3.md §5.6). */
export const HOME_REACHED_M = 1;

/**
 * Extra path length (m) allowed for the way home on top of 2 x leash_range x max_leash_factor
 * (M3.md §5.6, M4.13.md §2.3).
 */
export const HOME_PATH_EXTRA_M = 10;

/** Wander paths may be at most this many wander radii long (M3.md §5.6). */
export const WANDER_PATH_RADII = 3;

/** M7: a scare path may be at most this many `ai.flee.distance_m` long (detours around walls). */
export const FLEE_PATH_FACTOR = 2;

/** M7: extra seconds of a scare on top of `distance_m / speed` before it ends anyway. */
export const FLEE_EXTRA_S = 1;

/** `MovePath.by` of paths planned by this module. */
export const AI_MOVE_BY = 'ai';

/**
 * M5.1: a marching mob counts as arrived within this distance (m) of its march goal; then it stops
 * marching and wanders around the goal (docs/milestones/M5.1.md §6.3). Technical, not balance.
 */
export const MARCH_ARRIVED_M = 3;

/** M6.4: a mob remembers at most this many attackers beside its enemy (`Brain.others`). Technical, not balance. */
export const OTHERS_MAX = 5;
