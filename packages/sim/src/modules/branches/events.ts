import type { AnswerNow } from '@ronnage/shared';
import type { EntityId } from '../../core';
import type { BranchChangeCause } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /**
     * R3: the own or a lent answer changed. `before` and `now` = the one that counts (`answerNowOf`); both the same when only what lies under a
     * lent one changed. Not emitted for a command that changed nothing.
     */
    'branches.changed': {
      entity: EntityId;
      cause: BranchChangeCause;
      before: AnswerNow | null;
      now: AnswerNow | null;
    };
  }
}
