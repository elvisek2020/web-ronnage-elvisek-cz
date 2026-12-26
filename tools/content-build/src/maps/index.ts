/**
 * Tiled map import (M2, docs/milestones/M2.md §4.3): content/maps/<name>.tmj -> `ZoneMap`
 * (navigation grid + client scene), plus the zone <-> map cross-checks of content:check.
 */
export * from './tiled-schema';
export {
  groundTypeAt,
  importTiledMap,
  roundMm,
  type MapImportExtras,
  type MapImportResult,
  type MapLabelRef,
} from './import';
export {
  cellIndexAt,
  checkZoneAgainstMap,
  decodeNav,
  floodFill,
  isWalkableAt,
  reachedInZone,
  type DecodedNav,
  type ZoneMapProblem,
} from './zone-checks';
export {
  checkAtmosphere,
  checkSlopes,
  checkWorldRules,
  decodeGrey16Png,
  readHeightPng,
  MOB_AREA_ROAD_CLEARANCE_M,
  MOB_AREA_TOWN_CLEARANCE_M,
  MOB_AREA_WAYSTONE_CLEARANCE_M,
  WAYSTONE_FREE_RADIUS_M,
  type WorldCheckInput,
} from './world-checks';
