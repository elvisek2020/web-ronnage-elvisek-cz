import { defineComponent } from '../../core';

/** The character stands in a running gully and will be carried (`tide_carry`). Removed when it steps out, does something or is taken. */
export interface TideWait {
  /** `zone.tide.gullies[].id`. */
  gully: string;
  /** Where the current goes there (heading). */
  dir: number;
  /** `clock.nowMs` of the first tick in it. */
  sinceMs: number;
}
export const TideWait = defineComponent<TideWait>('tide.wait');

/** The current carries the character (`PlayerState.ride`); its way is a `MovePath` with `ride`. Never persisted. */
export interface TideRide {
  gully: string;
  /** 1 = home with the flood, -1 = out to sea with the ebb. */
  flow: 1 | -1;
}
export const TideRide = defineComponent<TideRide>('tide.ride');
