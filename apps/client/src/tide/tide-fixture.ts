/** P1: a tide for client tests: 100 × 100 m of sea bottom 70 cm deep, a gully 10 m wide through its middle, shoals beside it. Never the real map. */
import {
  encodeGroundRuns,
  encodeHeightField,
  TIDE_RISE_SCALE,
  type TideGuide,
  type ZoneScene,
} from '@ronnage/content-schema';

export const TEST_TIDE_ZONE = 'zone.shoals';
export const TEST_TIDE_GUIDE: TideGuide = {
  rules: {
    ...{ wade_from_m: 0.2, step_mps: { 21: 6, 22: 7.2 } },
    ...{ carry_after_s: 4, ride_mps: 12, along_deg: 60 },
  },
  movement: { walkMps: 5, runFactor: 1.8 },
  zones: {
    [TEST_TIDE_ZONE]: {
      sea_m: [-1, -0.3],
      phases_s: { ebb: 750, rising: 150, flood: 360, falling: 228 },
      ...{ warning_s: 60, current_from_m: -0.8, reach: { full_m: 14, none_m: 75 } },
      gullies: [
        {
          ...{ id: 'middle', half_m: 5 },
          line: [
            [50, 90],
            [50, 10],
          ],
        },
      ],
    },
  },
};

const SIDE = 100;
const SAMPLES = SIDE / 4 + 1;

/** The gully at x 45–55, shoals at x 25–75, dry beside them. */
export const shoalScene = (): ZoneScene => ({
  ...{ id: 'map.shoals', source: 'shoals.tmj', width_m: SIDE, depth_m: SIDE },
  ground: { cell_size_m: 1, cols: SIDE, rows: SIDE, palette: ['tideflat'], runs: [SIDE ** 2, 0] },
  ...{ spawns: [], areas: [], props: [] },
  height: encodeHeightField(
    Array.from({ length: SAMPLES ** 2 }, () => -0.7),
    { cols: SAMPLES, rows: SAMPLES },
  ),
  tide: {
    ...{ cell_size_m: 1, cols: SIDE, rows: SIDE },
    runs: encodeGroundRuns(
      Array.from({ length: SIDE ** 2 }, (_, i) => {
        const aside = Math.abs((i % SIDE) + 0.5 - SIDE / 2);
        return aside < 5 ? 2 : aside < 25 ? 1 : 0;
      }),
    ),
    rise: { cols: SAMPLES, rows: SAMPLES, runs: [SAMPLES ** 2, TIDE_RISE_SCALE] },
  },
});
