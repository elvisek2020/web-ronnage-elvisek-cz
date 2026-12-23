/**
 * M4.15 (protocol v10, ADDITIVE – no bump; docs/milestones/M4.15.md §7, ADR 0048): long walks. A
 * `move_to` anywhere in the zone is answered by `path` with `route`: the points are only the first
 * leg, the server appends the next ones while the character walks (`path {extended: true}`, same
 * `seq`). A walk short enough for one exact search keeps the plain `path` of before.
 */

/** The final destination of a walk that has more legs than `path.points` shows. */
export interface PathRoute {
  /** Destination (snapped to a walkable point), metres. */
  x: number;
  z: number;
  /** Metres left along the whole planned route from `points[0]` (an estimate, ±10 %). */
  remainingM: number;
}

/**
 * Why the server gave up the rest of a route. The character still walks to the end of the leg it is
 * on (it is never frozen in the middle of a fight). Not sent when the player ends the walk
 * (`stop`, `steer`, `attack`, a new `move_to`, a cast skill, sitting, travel) or dies.
 * - `combat`      – the character hit something or was hit (also a miss);
 * - `interrupted` – the next leg could not be planned in time.
 */
export const ROUTE_END_REASONS = {
  combat: { i18nKey: 'notice.route.combat' },
  interrupted: { i18nKey: 'notice.route.interrupted' },
} as const satisfies Record<string, { i18nKey: string }>;
export type RouteEndReason = keyof typeof ROUTE_END_REASONS;

/** S->C `route_ended` (owner only). The destination is now the last point of the running path. */
export interface RouteEndedMessage {
  /** `seq` of the walk. */
  seq: number;
  reason: RouteEndReason;
  i18nKey: string;
}

/** i18n keys content-build requires. */
export const ROUTE_I18N_KEYS: readonly string[] = Object.values(ROUTE_END_REASONS).map(
  (reason) => reason.i18nKey,
);

/** S->C messages of long walks, merged at the END of `ServerMessages`. */
export interface RouteServerMessages {
  route_ended: RouteEndedMessage;
}
