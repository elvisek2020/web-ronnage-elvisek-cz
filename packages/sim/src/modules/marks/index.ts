/**
 * `marks` (R2.1, ADR 0088, docs/modules/marks.md): attacks announced on the ground. A shape lies still while its caster casts;
 * when the cast ends, everybody of the other side inside is hit. The module knows the marks, who may not be hit and
 * whether a mark is fair; the cast and the blow belong to `skills`, burning ground that stays to `hazards`. Without
 * `balance.marks` no creature lays one.
 */
import { BalanceSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { GroundMark } from './components';
import { subscribeMarks } from './subscriptions';
import { patchesSystem, watchSystem } from './systems';
import { MARKS_MODULE_ID } from './types';

export {
  aimMark,
  cancelLooseMarks,
  cancelMark,
  dueLooseMarks,
  dueStrikes,
  endTraps,
  floodsAround,
  hasLooseMarks,
  isFairMark,
  isOnIsland,
  landMark,
  layMark,
  marksAgainst,
  marksAround,
  sprungTraps,
  strikeAgain,
  wayOutBeside,
} from './api';
export { GroundMark } from './components';
export {
  MARKS_MODULE_ID,
  MARKS_SYSTEMS,
  type MarkEnd,
  type MarkLimit,
  type MarkSide,
  type MarkSpec,
} from './types';

export const marksModule: GameModule = {
  id: MARKS_MODULE_ID,
  dependsOn: ['spatial', 'movement', 'presence', 'vitals', 'hazards'],
  contentSchemas: {
    balance: z.looseObject({
      marks: BalanceSchema.shape.marks,
      movement: BalanceSchema.shape.movement,
    }),
  },
  components: [GroundMark],
  systems: [watchSystem, patchesSystem],
  subscribe: subscribeMarks,
};
