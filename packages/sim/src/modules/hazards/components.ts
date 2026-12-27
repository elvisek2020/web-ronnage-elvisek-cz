import type { MarkShape } from '@ronnage/content-schema';
import { defineComponent, type EntityId } from '../../core';

/** What the module remembers of a player character (docs/modules/hazards.md). Never persisted. */
export interface HazardTrace {
  /** Position looked at last: the next tick looks at the whole way from here. */
  x: number;
  z: number;
  /** Hazard the character burns on, null = none (what `hazard_state` says). */
  hazard: string | null;
  /** `clock.nowMs` of the last contact. */
  touchedAtMs: number;
  /** No burn before this time; survives leaving the ground, so hopping in and out neither saves nor doubles anything. */
  nextBurnMs: number;
}
export const HazardTrace = defineComponent<HazardTrace>('hazards.trace');

/** While present the ground does not hurt the character. */
export interface HazardShelter {
  /** The player is not there (dropped connection, combat logout): no end. */
  away: boolean;
  /** Not away: ends when the character moves away from here, or at `untilMs`. */
  x: number;
  z: number;
  untilMs: number;
  /** R2.1: struck or used a skill since the player is back: marks count again, burning ground does not. */
  fights?: true;
}
export const HazardShelter = defineComponent<HazardShelter>('hazards.shelter');

/** V1: numbers of a flood (`ground.glow` of its skill). */
export interface FloodBurn {
  /** Share of the maximum health a second. */
  hpPctPerS: number;
  /** So much of it one crust carries. */
  carriesMs: number;
}

/**
 * R2.1 (ADR 0088): burning ground a creature left behind for a while, an entity with Position (its origin) and InZone. The
 * same burn as on ground of the map with the same hazard.
 */
export interface HazardPatch {
  shape: MarkShape;
  heading: number;
  hazard: string;
  /** Who laid it and with what; the burn belongs to nobody. */
  source: EntityId;
  skillId: string;
  fromMs: number;
  untilMs: number;
  /** V1: the glow of a flood: burns as much as its skill says, not as the ground of the map with that name, and melts crusts. */
  glow?: FloodBurn;
}
export const HazardPatch = defineComponent<HazardPatch>('hazards.patch');

/**
 * V1 (ADR 0096): a crust a blow left on the ground, or a clod that fell for one flood: an entity with Position (its middle) and InZone, private
 * like its creature. Nobody it belongs to burns on it, whatever lies below, and no flood hits him there.
 */
export interface HazardCrust {
  /** As drawn (m). */
  r: number;
  /** The creature whose skill left it. */
  source: EntityId;
  skillId: string;
  fromMs: number;
  /** When it would crumble by its age. */
  crumblesMs: number;
  /** When it is gone, as far as anybody knows now (`crustGoneAtMs`). */
  untilMs: number;
  /** Since when it carries somebody through the glow, and how much of it it carries in all. */
  carries?: { sinceMs: number; ms: number };
  /** Fell for the flood that is announced or glows, and goes with it. */
  clod?: true;
}
export const HazardCrust = defineComponent<HazardCrust>('hazards.crust');
