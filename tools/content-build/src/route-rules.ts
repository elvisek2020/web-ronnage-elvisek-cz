/**
 * M4.15 (docs/milestones/M4.15.md §7, ADR 0048): `balance.movement.route` against the other movement
 * limits and the zones. A leg is one exact search, so it must fit `max_path_length_m` at every speed
 * (also in the staff super mode), and a click across any zone must fit `max_length_m`. Pure.
 */
import { type Balance, DEFAULT_SUPER_SPEED_FACTOR, type Zone } from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

/** A leg must be at least this many times longer than the distance at which the next one starts. */
const LEG_PER_REFILL = 1.5;

export function checkRouteRules(
  balance: Loaded<Balance>,
  zones: Iterable<Loaded<Zone>>,
  superSpeedFactor: number = DEFAULT_SUPER_SPEED_FACTOR,
): ContentIssue[] {
  const { movement } = balance.value;
  const { route } = movement;
  if (!route) return [];
  const issues: ContentIssue[] = [];
  const issue = (field: keyof typeof route, message: string) =>
    issues.push(issueAt(balance.source, ['movement', 'route', field], message));
  const longest = movement.max_path_length_m;
  for (const field of ['direct_length_m', 'leg_min_m'] as const) {
    if (route[field] > longest) {
      issue(field, `${route[field]} exceeds movement.max_path_length_m (${longest})`);
    }
  }
  if (route.overlap_m >= route.refill_min_m) {
    issue('overlap_m', `${route.overlap_m} must be below refill_min_m (${route.refill_min_m})`);
  }
  const fastest = movement.player_speed_mps * movement.run_factor * superSpeedFactor;
  const refill = fastest * route.refill_s;
  if (refill * LEG_PER_REFILL > longest) {
    issue(
      'refill_s',
      `${route.refill_s} s at the top speed of ${fastest} m/s is ${refill} m, too much for legs of at most ${longest} m (movement.max_path_length_m)`,
    );
  }
  for (const { value: zone } of zones) {
    const diagonal = Math.hypot(zone.size.width, zone.size.depth);
    if (route.max_length_m < diagonal * 2) {
      issue(
        'max_length_m',
        `${route.max_length_m} is below twice the diagonal of ${zone.id} (${Math.round(diagonal)} m); reachable places would be too_far`,
      );
    }
  }
  return issues;
}
