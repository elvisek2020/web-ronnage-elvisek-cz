import type { EntityId } from '../../core';

declare module '../../core/events' {
  interface SimEvents {
    /**
     * A player received XP/SP from a kill (after the level modifier; emitted only when xp > 0 or
     * sp > 0). Emitted AFTER `progression.leveled_up` of the same grant; `level`/`xp` are the
     * values after the grant.
     */
    'progression.xp_gained': {
      entity: EntityId;
      xp: number;
      sp: number;
      /** Killed mob entity (null for non-kill grants, e.g. tests/tools). */
      source: EntityId | null;
      level: number;
      totalXpInLevel: number;
    };
    /**
     * A player gained one or more levels in one grant (`level > previousLevel`). Stats were
     * recomputed (`StatSheet`, `vitals.applyStats` with refill) before the event.
     */
    'progression.leveled_up': {
      entity: EntityId;
      level: number;
      previousLevel: number;
    };
    /**
     * M5: `refreshStats` changed the derived stats without a level-up (equipment changed). The
     * server's diff-based `stats` message covers it; the event is for tests and tools.
     */
    'progression.stats_changed': { entity: EntityId };
  }
}
