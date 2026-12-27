/**
 * P1: a tide for test zones: the numbers of the first release over a flat bottom of the sea. For the sim, the room and the client. Never the real
 * game content. Pure data.
 */
import {
  encodeGroundRuns,
  encodeHeightField,
  HEIGHT_FIELD_SPACING_M,
  TIDE_KINDS,
  TIDE_RISE_SCALE,
  type ContentBundle,
  type TideKind,
  type TideRules,
  type ZoneMap,
  type ZoneTide,
} from '@ronnage/content-schema';

export const TEST_TIDE_RULES: TideRules = {
  wade_from_m: 0.2,
  step_mps: { 21: 6, 22: 7.2 },
  carry_after_s: 4,
  ride_mps: 12,
  along_deg: 60,
};

/** One gully through the middle of a zone of 100 m, from south to north: the flood runs to z 10. */
export const TEST_GULLY: ZoneTide['gullies'][number] = {
  ...{ id: 'middle', half_m: 5 },
  line: [
    [50, 90],
    [50, 10],
  ],
};

export const TEST_TIDE: ZoneTide = {
  sea_m: [-1, -0.3],
  phases_s: { ebb: 750, rising: 150, flood: 360, falling: 228 },
  warning_s: 60,
  current_from_m: -0.8,
  reach: { full_m: 14, none_m: 75 },
  gullies: [TEST_GULLY],
};
/** World times (ms) in the middle of each part of the first tide after the epoch. */
export const TEST_TIDE_MS = {
  ebb: 300_000,
  warning: 720_000,
  rising: 825_000,
  flood: 1_080_000,
  falling: 1_374_000,
} as const;

/** The gully 10 m wide, shoals 20 m to both sides of it, dry ground elsewhere. */
export const testTideKind = (x: number): TideKind =>
  Math.abs(x - 50) < 5 ? 'gully' : Math.abs(x - 50) < 25 ? 'shoal' : 'none';

/** The layer of a map that lies 70 cm under zero everywhere (30 cm over low water, 40 cm under high water). */
export function testTideLayer(
  { depth_m, width_m }: Pick<ZoneMap, 'depth_m' | 'width_m'>,
  kindAt: (x: number, z: number) => TideKind = testTideKind,
): Required<Pick<ZoneMap, 'tide' | 'height'>> {
  const [cols, rows] = [width_m, depth_m].map((m) => m / HEIGHT_FIELD_SPACING_M + 1) as [
    number,
    number,
  ];
  const kinds = Array.from({ length: width_m * depth_m }, (_, i) =>
    TIDE_KINDS.indexOf(kindAt((i % width_m) + 0.5, Math.floor(i / width_m) + 0.5)),
  );
  return {
    height: encodeHeightField(
      Array.from({ length: cols * rows }, () => -0.7),
      { cols, rows },
    ),
    tide: {
      ...{ cell_size_m: 1, cols: width_m, rows: depth_m, runs: encodeGroundRuns(kinds) },
      rise: { cols, rows, runs: [cols * rows, TIDE_RISE_SCALE] },
    },
  };
}

/** `content` with a tide in a zone that has a map (its sides must be multiples of 4 m). */
export function withTestTide(
  content: ContentBundle,
  zoneId: string,
  kindAt?: (x: number, z: number) => TideKind,
  tide: ZoneTide = TEST_TIDE,
): ContentBundle {
  const zone = content.zones[zoneId];
  const map = zone?.map === undefined ? undefined : content.maps[zone.map];
  if (!zone || !map) throw new Error(`withTestTide: no zone ${zoneId} with a map`);
  return {
    ...content,
    zones: { ...content.zones, [zoneId]: { ...zone, tide } },
    maps: { ...content.maps, [map.id]: { ...map, ...testTideLayer(map, kindAt) } },
    balance: { ...content.balance, tide: TEST_TIDE_RULES },
  };
}
