/**
 * M4.15 (ADR 0048, docs/milestones/M4.15.md §7): shape checks of the long walk messages: the `route`
 * part of `path` and the S→C `route_ended`. The text always comes from the protocol table.
 */
import {
  ROUTE_END_REASONS,
  type PathRoute,
  type RouteEndReason,
  type RouteEndedMessage,
} from '@ronnage/protocol';

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/** Guard of `PathMessage.route`. */
export function isPathRoute(value: unknown): value is PathRoute {
  if (typeof value !== 'object' || value === null) return false;
  const { x, z, remainingM } = value as Record<string, unknown>;
  return isFiniteNumber(x) && isFiniteNumber(z) && isFiniteNumber(remainingM) && remainingM >= 0;
}

/** A valid `route_ended` (unknown reasons → `interrupted`), or null. */
export function toRouteEnded(value: unknown): RouteEndedMessage | null {
  if (typeof value !== 'object' || value === null) return null;
  const { seq, reason } = value as Record<string, unknown>;
  if (!Number.isInteger(seq) || (seq as number) < 0) return null;
  const known: RouteEndReason =
    typeof reason === 'string' && Object.hasOwn(ROUTE_END_REASONS, reason)
      ? (reason as RouteEndReason)
      : 'interrupted';
  return { seq: seq as number, reason: known, i18nKey: ROUTE_END_REASONS[known].i18nKey };
}
