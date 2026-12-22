/**
 * M6.2 review fix (docs/milestones/M6.2.md §4.6): every zone fits the wire limits of the travel
 * messages. The `discoveries` list (protocol `TRAVEL_LIMITS.maxDiscoveries`) carries all waystones
 * of a zone (the `known_by_default` ones included) and all areas with `discover` or `vista`; the
 * sim's trusted `discovery.restore` takes at most `WORLD_LIMITS.maxDiscoverablesPerZone` of each.
 * Over the limit a restore would be refused and the client would drop the message, so it is a
 * build error here. Pure.
 */
import { WORLD_LIMITS, type Zone } from '@ronnage/content-schema';
import { TRAVEL_LIMITS } from '@ronnage/protocol';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

/** The smaller of the content and the wire limit (they are equal; tests keep them in step). */
export const MAX_DISCOVERABLES_PER_ZONE = Math.min(
  WORLD_LIMITS.maxDiscoverablesPerZone,
  TRAVEL_LIMITS.maxDiscoveries,
);

export function checkDiscoveryLimits(zones: Iterable<Loaded<Zone>>): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const max = MAX_DISCOVERABLES_PER_ZONE;
  for (const { value: zone, source } of zones) {
    const stones = zone.waystones?.length ?? 0;
    if (stones > max) {
      issues.push(
        issueAt(
          source,
          ['waystones'],
          `${stones} waystones exceed the discoveries limit (TRAVEL_LIMITS.maxDiscoveries = ${max})`,
        ),
      );
    }
    const areas = zone.areas.filter((a) => a.discover !== undefined || a.vista !== undefined);
    if (areas.length > max) {
      issues.push(
        issueAt(
          source,
          ['areas'],
          `${areas.length} areas with discover or vista exceed the discoveries limit (TRAVEL_LIMITS.maxDiscoveries = ${max})`,
        ),
      );
    }
  }
  return issues;
}
