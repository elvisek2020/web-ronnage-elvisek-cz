/**
 * R2.4 (docs/modules/bots.md, „Místnost“): ground only a portal leads to, like the top of Černá Hláska. Portals are shut for bots in both
 * directions, so whoever of them stood there (a random place of a load test, a summon) would stay for ever.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import { cellAt, navGridFor, navRegions, nearestWalkable } from '@ronnage/sim';

interface Point {
  readonly x: number;
  readonly z: number;
}

export class FootLand {
  private readonly regionAt: (at: Point) => number;
  /** The land of the spawn point. */
  private readonly home: number;
  private readonly zone: ContentBundle['zones'][string];

  constructor(content: ContentBundle, zoneId: string) {
    this.zone = content.zones[zoneId]!;
    const grid = navGridFor(content, zoneId);
    // Where a move to a closed place really ends (`gm.teleport`).
    const reachM = content.balance.movement.snap_radius_m;
    this.regionAt = ({ x, z }) => {
      const spot = nearestWalkable(grid, x, z, reachM);
      const cell = spot && cellAt(grid, spot.x, spot.z);
      return cell ? (navRegions(grid)[cell.row * grid.cols + cell.col] ?? 0) : 0;
    };
    this.home = this.regionAt(this.zone.spawn_point);
  }

  /** Somebody can stand here, but nobody walks here from the spawn point. */
  isApart(at: Point): boolean {
    const region = this.regionAt(at);
    return region !== 0 && region !== this.home;
  }

  /** The same place, or where the way down from it ends (`content:check`: there is one without a quest). */
  below(at: Point): Point {
    if (!this.isApart(at)) return at;
    const region = this.regionAt(at);
    const down = this.zone.portals?.find(
      (portal) => this.regionAt(portal.at) === region && !this.isApart(portal.arrive),
    );
    return down?.arrive ?? this.zone.spawn_point;
  }
}
