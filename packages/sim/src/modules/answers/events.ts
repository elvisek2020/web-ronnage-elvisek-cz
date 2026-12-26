import type { EntityId } from '../../core';

declare module '../../core/events' {
  interface SimEvents {
    /**
     * R3: the candle of an accepted `branches.choose` could not be taken after all, so the answer stays what it was. The command itself said ok.
     */
    'answers.failed': { entity: EntityId };
  }
}
