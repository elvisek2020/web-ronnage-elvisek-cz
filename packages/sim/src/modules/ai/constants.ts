/** Profiler section of one `ai.think` run (server histogram `ronnage_ai_tick_duration_ms`). */
export const AI_THINK_SECTION = 'ai.think';

/** A returning mob counts as home within this distance (m, M3.md §5.6). */
export const HOME_REACHED_M = 1;

/** Extra path length (m) allowed for the way home on top of 2 x leash_range (M3.md §5.6). */
export const HOME_PATH_EXTRA_M = 10;

/** Wander paths may be at most this many wander radii long (M3.md §5.6). */
export const WANDER_PATH_RADII = 3;

/** `MovePath.by` of paths planned by this module. */
export const AI_MOVE_BY = 'ai';
