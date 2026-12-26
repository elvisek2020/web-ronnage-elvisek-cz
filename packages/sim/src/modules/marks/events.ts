import type { EntityId } from '../../core';
import type { MarkEnd } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /** A mark landed or was cancelled; its entity is destroyed right after. The blow comes behind it (`skills.hit`). R2.2: one with
     * pulses `landed` with the first strike, the mark that follows it is `over` with the last. */
    'marks.ended': {
      mark: EntityId;
      source: EntityId;
      skillId: string;
      result: MarkEnd;
      /** Whom it hit, ascending; empty when cancelled. */
      hit: EntityId[];
    };
  }
}
