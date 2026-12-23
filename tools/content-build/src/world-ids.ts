/**
 * M4.17 (docs/milestones/M4.17.md §G, ADR 0063): the guard rail for a second zone file. One stray YAML in
 * `content/zones/` must never start the server in the wrong world or make two places share an id:
 * - every class starts in the same zone, which is the start zone of the server
 *   (`startZoneId` of apps/server/src/content.ts);
 * - ids of waystones, respawn points and named areas are unique in the whole world. Discoveries, quests and
 *   `/gm` name a place by its bare id.
 * Pure.
 */
import type { CharacterClass, Zone } from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

const ID_LISTS = ['areas', 'waystones', 'respawn_points'] as const;

export function checkWorldIds(
  zones: Iterable<Loaded<Zone>>,
  classes: Iterable<Loaded<CharacterClass>>,
): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const owner = new Map<string, string>();
  for (const { value: zone, source } of zones) {
    for (const list of ID_LISTS) {
      (zone[list] ?? []).forEach(({ id }, index) => {
        const key = `${list}.${id}`;
        const other = owner.get(key);
        if (other !== undefined && other !== zone.id) {
          issues.push(
            issueAt(
              source,
              [list, index, 'id'],
              `"${id}" is used in ${other} already (ids of ${list} are unique in the whole world)`,
            ),
          );
        }
        owner.set(key, zone.id);
      });
    }
  }
  let start: string | null = null;
  for (const { value, source } of classes) {
    start ??= value.starting_zone;
    if (value.starting_zone !== start) {
      issues.push(
        issueAt(
          source,
          ['starting_zone'],
          `"${value.starting_zone}" differs from the start zone "${start}" of the other classes: the server runs one start zone`,
        ),
      );
    }
  }
  return issues;
}
