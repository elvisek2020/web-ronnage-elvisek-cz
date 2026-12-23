/**
 * M6.3: haze of the coast seen from high above (docs/modules/client-atmosphere.md). The height fog is
 * tuned for a camera near the ground; from a bird's view over Kotvín the whole picture lies behind it, and
 * the shorter fog range of `medium` washed roofs and streets into one tone. Pure (tested).
 */

/** The coast begins here (z, m), the effect is whole some metres further. */
const COAST_Z: readonly [number, number] = [1012, 1050];
/** Camera heights (m) over which the haze thins. */
const HEIGHT_M: readonly [number, number] = [60, 130];
/** Share of the haze left over at the top: presets with the full fog range, shorter ones. */
export const OVERLOOK_HAZE = { full: 0.8, short: 0.5 } as const;

const ramp = (value: number, [from, to]: readonly [number, number]): number => {
  const t = Math.min(Math.max((value - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Factor on the fog density for a camera at (y, z) and a preset with this fog range (m). */
export function overlookHaze(
  cameraY: number,
  cameraZ: number,
  fogFar: number,
  referenceFar: number,
): number {
  const share = fogFar >= referenceFar ? OVERLOOK_HAZE.full : OVERLOOK_HAZE.short;
  return 1 - (1 - share) * ramp(cameraY, HEIGHT_M) * ramp(cameraZ, COAST_Z);
}
