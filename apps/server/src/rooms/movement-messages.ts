import {
  MOVE_REJECT_REASONS,
  type MoveRejectedMessage,
  type MoveRejectReason,
  type PathMessage,
  SIT_STAND_FIRST_I18N_KEY,
} from '@ronnage/protocol';
import { MOVEMENT_COMMANDS, MOVEMENT_ERRORS, type SimEvents } from '@ronnage/sim';

/**
 * Translation between movement sim results and the owner-only protocol messages `path` and
 * `move_rejected` (M2.md §3.2, §6.3; M4.2 §7.1, ADR 0012: `detour` reason and `path.partial`).
 * Pure; the room decides who receives them.
 */

/**
 * Sim command types whose failures are reported to the client as `move_rejected`. M4.6
 * (M4.6.md §8.3): a refused `movement.steer` too (`immobile` passes through, everything else is
 * `invalid`); it never counts as a path search.
 */
export const MOVEMENT_INTENT_COMMANDS: ReadonlySet<string> = new Set([
  MOVEMENT_COMMANDS.moveTo,
  MOVEMENT_COMMANDS.stop,
  MOVEMENT_COMMANDS.steer,
]);

/**
 * Protocol reasons that equal the sim's `MOVEMENT_ERRORS` code of the same name. M4.2 (ADR 0012):
 * `too_far` = straight line over `max_target_distance_m` only; `detour` = the path is longer than
 * the search limit (or has too many corners).
 */
const PASS_THROUGH: ReadonlySet<string> = new Set<MoveRejectReason>([
  'out_of_bounds',
  'blocked',
  'too_far',
  'detour',
  'unreachable',
  'busy',
  'immobile',
]);

/**
 * Sim `CommandResult.reason` -> protocol reason. `invalid_actor`, `invalid_payload` and anything
 * unknown (e.g. a module that is not implemented yet) become `invalid`.
 */
export function moveRejectReasonOf(reason: string): MoveRejectReason {
  if (reason === MOVEMENT_ERRORS.held) return 'immobile';
  return PASS_THROUGH.has(reason) ? (reason as MoveRejectReason) : 'invalid';
}

/**
 * M4.9 (docs/milestones/M4.9.md §3, §6.1): the sim refused a movement intent because the character
 * sits (`MOVEMENT_ERRORS.held`, "stand up first"). No protocol bump: it travels as the existing
 * reason `immobile` with `i18nKey` `SIT_STAND_FIRST_I18N_KEY`.
 */
export function isStandFirstRefusal(simReason: string): boolean {
  return simReason === MOVEMENT_ERRORS.held;
}

/** The client's `seq` from a validated movement payload (0 when absent). */
export function seqOf(payload: unknown): number {
  if (typeof payload !== 'object' || payload === null) return 0;
  const seq = (payload as { seq?: unknown }).seq;
  return typeof seq === 'number' && Number.isInteger(seq) && seq >= 0 ? seq : 0;
}

export function moveRejectedMessage(payload: unknown, simReason: string): MoveRejectedMessage {
  const reason = moveRejectReasonOf(simReason);
  const i18nKey = isStandFirstRefusal(simReason)
    ? SIT_STAND_FIRST_I18N_KEY
    : MOVE_REJECT_REASONS[reason].i18nKey;
  return { seq: seqOf(payload), reason, i18nKey };
}

/**
 * `movement.started` -> `path` (points flattened as `[x0, z0, x1, z1, ...]`). `partial: true` only
 * when the sim cut the path to the walk limit (M4.2); otherwise the field is omitted, so a normal
 * path keeps the pre-M4.2 shape.
 */
export function pathMessage(event: SimEvents['movement.started']): PathMessage {
  const points: number[] = [];
  for (const point of event.points) points.push(point.x, point.z);
  const message: PathMessage = { seq: event.seq, tick: event.tick, speed: event.speed, points };
  if (event.partial === true) message.partial = true;
  return message;
}

/**
 * M4.5 (ADR 0016 §6): `movement.retimed` -> `path {retimed: true}`: the seq of the running path,
 * points from the current position over the remaining waypoints, the new speed. Never `partial`.
 */
export function retimedPathMessage(event: SimEvents['movement.retimed']): PathMessage {
  const points: number[] = [];
  for (const point of event.points) points.push(point.x, point.z);
  return { seq: event.seq, tick: event.tick, speed: event.speed, points, retimed: true };
}

/** `ronnage_path_searches_total{result}` label of a successful `move_to`: `ok` or `partial`. */
export type PathSearchSuccess = 'ok' | 'partial';

/**
 * Matches the successful `move_to` commands of one tick with the `movement.started` events they
 * produced, to tell `ok` from `partial` paths in the metric. Keyed by entity and seq; a `move_to`
 * without a matching partial start counts as `ok`.
 */
export class PartialPathTally {
  private readonly partial = new Map<string, number>();

  private static key(entity: number, seq: number): string {
    return `${entity}:${seq}`;
  }

  /** Records a `movement.started` event (only partial ones matter). */
  started(event: SimEvents['movement.started']): void {
    if (event.partial !== true) return;
    const key = PartialPathTally.key(event.entity, event.seq);
    this.partial.set(key, (this.partial.get(key) ?? 0) + 1);
  }

  /** Result label of a successful `move_to` of `entity` with the payload `payload` (consumes a match). */
  resultOf(entity: number, payload: unknown): PathSearchSuccess {
    const key = PartialPathTally.key(entity, seqOf(payload));
    const count = this.partial.get(key) ?? 0;
    if (count === 0) return 'ok';
    if (count === 1) this.partial.delete(key);
    else this.partial.set(key, count - 1);
    return 'partial';
  }

  /** Forgets unmatched starts (called after every tick). */
  clear(): void {
    this.partial.clear();
  }
}
