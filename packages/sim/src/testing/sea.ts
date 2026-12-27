/** P3: a sea a test moves by hand, for modules below `tide` (docs/milestones/T2.md §4.6). Everything is under water while it is high, unless `covers` says it better. */
import type { ZoneTide } from '@ronnage/content-schema';
import { tideAt } from '@ronnage/shared';
import type { Simulation } from '../core';
import { registerSea, type Point2 } from '../modules/spatial';
import { TEST_TIDE } from './tide-fixture';

export interface TestSea {
  /** The time of the world (ms) from the next tick on. */
  worldMs: number;
}

export function seaByHand(
  sim: Simulation,
  worldMs: number,
  options: {
    tide?: ZoneTide | null;
    covers?: (at: Point2, share: number) => boolean;
    /** It goes on with the ticks, else it stands until it is moved. */
    runs?: true;
  } = {},
): TestSea {
  const { tide = TEST_TIDE, covers = (_at, share) => share === 1, runs } = options;
  const { clock } = sim;
  let offsetMs = worldMs - (runs ? clock.nowMs : 0);
  const nowMs = () => offsetMs + (runs ? clock.nowMs : 0);
  const now = () => (tide ? tideAt(tide, nowMs()) : null);
  registerSea(sim.world, { now, covers: (_ctx, _zone, at) => covers(at, now()?.share ?? 0) });
  return {
    get worldMs() {
      return nowMs();
    },
    set worldMs(ms: number) {
      offsetMs += ms - nowMs();
    },
  };
}
