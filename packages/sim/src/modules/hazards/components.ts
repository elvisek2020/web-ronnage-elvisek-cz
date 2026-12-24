import { defineComponent } from '../../core';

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
}
export const HazardShelter = defineComponent<HazardShelter>('hazards.shelter');
