import type { FloodGlow, GroundHardens, MarkShape, SkillGround } from '@ronnage/content-schema';
import { defineComponent, type EntityId } from '../../core';
import type { MarkLimit, MarkSide } from './types';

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
  /** Only a mark that strikes again (R2.2): `left` more times, next at `nextMs`, then every `everyMs`; `landsMs` = the last one. */
  pulses?: { left: number; everyMs: number; nextMs: number };
  /** Only a warning that will strike again: what follows its first strike. */
  again?: { left: number; everyMs: number };
  /** Of a player: whom of those inside it hits. Absent = everybody. */
  limit?: MarkLimit;
  /** R3: a light for friends, for at most so many beside its owner. */
  friends?: number;
  /** P6 (`stays_lit`): whom a strike of this light has reached so far. Not on the wire. */
  lit?: readonly EntityId[];
  /** Burning ground it leaves behind when it lands. */
  leaves?: SkillGround['leaves'];
  /** V1: the crust it leaves when it lands, and where. */
  hardens?: GroundHardens & { x: number; z: number };
  /** V1: a flood: how it glows once it has struck. */
  glow?: FloodGlow;
  /** HN: nobody casts it (`strikeFrom` of `skills`): it lands by itself at `landsMs`. */
  loose?: true;
  /** Players who could not act at some moment while it was filling: it does not hit them. */
  spared: readonly EntityId[];
}
export const GroundMark = defineComponent<GroundMark>('marks.mark');
