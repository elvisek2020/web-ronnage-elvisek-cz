/** What the small things of the world (scatter, ground cover) know about the volcano around Popelný kotel. Pure. */
import { CRATER, VOLCANO_LOOK } from '@ronnage/shared';

/** What the volcano threw out is as black as the volcano: factor on the shade of its boulders. */
export const bombShade = (x: number, z: number): number =>
  Math.hypot(x - CRATER.x, z - CRATER.z) < VOLCANO_LOOK.dust ? 0.34 : 1;
/** The bare wall of the volcano between its floor and its foot: a boulder there would hang in the air under the crest. */
const VOLCANO_WALL_M: readonly [number, number] = [CRATER.floorRadius + 8, VOLCANO_LOOK.foot - 3];
export const onVolcanoWall = (x: number, z: number): boolean => {
  const [dx, dz] = [x - CRATER.x, z - CRATER.z];
  const r = Math.hypot(dx, dz);
  if (r < VOLCANO_WALL_M[0] || r > VOLCANO_WALL_M[1]) return false;
  // The mouth of the gap opens outwards like a funnel.
  const ahead = dx * CRATER.gap.x + dz * CRATER.gap.z;
  const beside = Math.abs(dx * CRATER.gap.z - dz * CRATER.gap.x);
  return ahead < 0 || beside > 2 * CRATER.gapHalfWidth + Math.max(0, ahead - CRATER.floorRadius);
};
