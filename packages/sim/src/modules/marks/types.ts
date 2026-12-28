import type { FloodGlow, GroundHardens, SkillGround } from '@ronnage/content-schema';
import type { Crust, PlacedMark } from '@ronnage/shared';
import type { EntityId } from '../../core';

export const MARKS_MODULE_ID = 'marks';

export const MARKS_SYSTEMS = { watch: 'marks.watch', patches: 'marks.patches' } as const;

/** Who laid a mark: it hits the other side only. */
export type MarkSide = 'mob' | 'player';

/** Why a mark is gone (`ground_mark_end` of the protocol); `over` = a trap nobody entered, the last of several strikes. */
export type MarkEnd = 'landed' | 'cancelled' | 'over';

/** R2.2 (`ground.max_targets`): only who fights already and `target`, at most `most` with every strike, nearest to the middle. */
export interface MarkLimit {
  most: number;
  target: EntityId;
}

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
  /** R2.2 `ground.pulses`, `every_s`: strikes this often in all, first when the warning is over. */
  pulses?: { count: number; everyMs: number };
  limit?: MarkLimit;
  /** R3 (`ground.friends`): a light, it reaches the caster and at most so many of its people inside instead of enemies. */
  friends?: number;
  /** V1 (`ground.hardens`): the crust its blow leaves, and the feet of whom it is aimed at now (`crustSpotOf`). */
  hardens?: GroundHardens;
  feet?: { x: number; z: number };
  /** V1: a flood: how it glows, and the clods that fall when it is announced. */
  glow?: FloodGlow;
  clods?: readonly Crust[];
  /** HN: nobody casts it, it lands by itself when the warning is over. */
  loose?: true;
}
