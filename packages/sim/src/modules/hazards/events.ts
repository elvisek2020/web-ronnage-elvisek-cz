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
      /** R2.1: what the shield takes on top of `amount`. */
      absorbed?: number;
      /** R2.4: by a patch of a private fight: nobody else may hear of it. */
      private?: true;
    };
    /** The character stands on burning ground (`hazard`), or no longer does (null, `release_ms` after the last contact). */
    'hazards.changed': { entity: EntityId; hazard: string | null };
    /** R2.1: a patch burned out; its entity is destroyed right after. */
    'hazards.patch_ended': { patch: EntityId };
    /** V1: a crust carries somebody from now on, or lies there longer or shorter than was said: `ground_mark` again. */
    'hazards.crust_changed': { crust: EntityId };
    /** V1: a crust melted or crumbled (`over`), or it was struck again or its fight is over (`cancelled`); its entity is destroyed right after. */
    'hazards.crust_ended': { crust: EntityId; result: 'over' | 'cancelled' };
  }
}
