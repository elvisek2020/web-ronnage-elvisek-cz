import type { SkillGround } from '@ronnage/content-schema';
import type { PlacedMark } from '@ronnage/shared';
import type { EntityId } from '../../core';

export const MARKS_MODULE_ID = 'marks';

export const MARKS_SYSTEMS = { watch: 'marks.watch', patches: 'marks.patches' } as const;

/** Who laid a mark: it hits the other side only. */
export type MarkSide = 'mob' | 'player';

/** Why a mark is gone (`ground_mark_end` of the protocol); `over` = a trap nobody entered. */
export type MarkEnd = 'landed' | 'cancelled' | 'over';

/** What `layMark` puts on the ground: the skill, its place (`aimMark`) and how long it warns. */
export interface MarkSpec extends PlacedMark {
  source: EntityId;
  skillId: string;
  /** The length of the cast; of a trap how long it is harmless. */
  warnMs: number;
  /** R2.1: a trap, armed after `warnMs`: how long it waits then. */
  waitMs?: number;
  /** `ground.leaves` of the skill. */
  leaves: SkillGround['leaves'];
}
