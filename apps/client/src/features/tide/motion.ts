/**
 * P1: the own figure in the water (docs/milestones/T1.md §7.2). A predicted step is as slow as the water where it begins, so the figure slows down at the
 * waterline and does not wait for the server; a current takes it along as soon as the server says so. When a ride is over by itself, keys and a stick
 * that are still held count again.
 */
import type { TideGuide } from '@ronnage/content-schema';
import { wadingSpeedMps } from '@ronnage/shared';
import type { WorldContext } from '../../host/context';
import { STEERING } from '../../host/tokens';
import { bakedTideGuide, type TideSource } from '../../tide/tide-now';
import { SKILLS } from '../skills/public';
import type { TidePart } from './part';

export function tideMotion(
  ctx: WorldContext,
  tide: TideSource,
  movement: TideGuide['movement'] | undefined = bakedTideGuide()?.movement,
): TidePart {
  const figure = ctx.world?.motion;
  if (!figure || !movement) return {};
  figure.setStepSpeed((x, z, dryMps) =>
    wadingSpeedMps(
      dryMps,
      { ...movement, effects: ctx.find(SKILLS)?.moveFactor ?? 1 },
      tide.wadeStepAt(x, z, ctx.me.level, movement.walkMps),
    ),
  );
  let rides = false;
  /** The player ordered something since the ride began: then it is over because of that. */
  let ordered = false;
  return {
    hears: {
      path({ points, ride, seq, speed }) {
        if (ride !== true) return;
        // A click that is still on its way to the server ends it in a moment.
        ordered = figure.pending;
        figure.ride(points, speed, seq, tide.rules.along_deg);
      },
    },
    otherIntent(kind) {
      // Every tremble of a held stick is a `steer`; one that ended the ride leads the character already.
      if (kind !== 'steer') ordered = true;
    },
    selfChanged({ dead, ride }) {
      const wasCarried = rides;
      rides = ride === true;
      if (!wasCarried || rides || ordered || dead) return;
      const steering = ctx.find(STEERING);
      if (steering && !steering.active) steering.resume();
    },
    selfReady: () => void (rides = false),
    dispose: () => figure.setStepSpeed(null),
  };
}
