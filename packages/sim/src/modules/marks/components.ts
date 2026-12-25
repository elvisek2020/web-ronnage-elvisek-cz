import type { MarkShape, SkillGround } from '@ronnage/content-schema';
import { defineComponent, type EntityId } from '../../core';
import type { MarkSide } from './types';

/**
 * R2.1 (ADR 0088): a warning that fills up. Its entity has Position (the origin) and InZone, so `aoi` tells who sees it;
 * it never moves. Written only by `marks`, never persisted.
 */
export interface GroundMark {
  source: EntityId;
  skillId: string;
  side: MarkSide;
  shape: MarkShape;
  heading: number;
  fromMs: number;
  /** When it hits; of a trap: when it is gone. */
  landsMs: number;
  /** Only a trap: from then on the first enemy inside sets it off. */
  armsMs?: number;
  /** Burning ground it leaves behind when it lands. */
  leaves?: SkillGround['leaves'];
  /** Players who could not act at some moment while it was filling: it does not hit them. */
  spared: readonly EntityId[];
}
export const GroundMark = defineComponent<GroundMark>('marks.mark');
