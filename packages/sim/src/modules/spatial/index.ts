/**
 * `spatial`: owns Position + InZone and zone geometry (docs/modules/spatial.md): zone bounds and,
 * since M2, the navigation grid decoded from the zone's compiled map. No commands or systems.
 */
import type { GameModule } from '../../core';
import { InZone, Position } from './components';

export { InZone, Position } from './components';
export { isInsideZone, zoneSpawnPosition } from './zone';
export {
  cellAt,
  cellCenter,
  isCellWalkable,
  isWalkable,
  navGridFor,
  navRegions,
  nearestWalkable,
  type GridCell,
  type NavGrid,
  type Point2,
} from './nav';
export { routeGraph, type RouteGraph } from './route-graph';
export { isUnderSea, registerSea, seaNowIn, type SeaSource } from './sea'; // P3
export { hazardAt, hazardGridFor, type HazardGrid } from './hazard-grid';

export const spatialModule: GameModule = {
  id: 'spatial',
  dependsOn: [],
  components: [Position, InZone],
};
