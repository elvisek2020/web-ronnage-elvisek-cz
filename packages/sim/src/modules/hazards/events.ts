import type { EntityId } from '../../core';

declare module '../../core/events' {
  interface SimEvents {
    /** One burn, emitted BEFORE `vitals.damaged` (and `vitals.died`) of the same burn. */
    'hazards.burned': {
      entity: EntityId;
      /** Id of the hazard (= ground type). */
      hazard: string;
      amount: number;
      /** This burn takes it to 0 HP. */
      killed: boolean;
    };
    /** The character stands on burning ground (`hazard`), or no longer does (null, `release_ms` after the last contact). */
    'hazards.changed': { entity: EntityId; hazard: string | null };
  }
}
