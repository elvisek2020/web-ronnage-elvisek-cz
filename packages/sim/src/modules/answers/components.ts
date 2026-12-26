import type { BranchAnswer } from '@ronnage/content-schema';
import { defineComponent } from '../../core';

/** The database did not answer about this candle: it may have taken it. `revision` = that of the bag, if it has. */
export interface UnheardCandle {
  readonly answer: BranchAnswer;
  readonly revision: number;
}
export const UnheardCandle = defineComponent<UnheardCandle>('answers.unheard_candle');
