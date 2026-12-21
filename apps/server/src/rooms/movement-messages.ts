import {
  MOVE_REJECT_REASONS,
  type MoveRejectedMessage,
  type MoveRejectReason,
  type PathMessage,
} from '@ronnage/protocol';
import { MOVEMENT_COMMANDS, type SimEvents } from '@ronnage/sim';

/**
 * Translation between movement sim results and the owner-only protocol messages `path` and
 * `move_rejected` (M2.md §3.2, §6.3). Pure; the room decides who receives them.
 */

/** Sim command types whose failures are reported to the client as `move_rejected`. */
export const MOVEMENT_INTENT_COMMANDS: ReadonlySet<string> = new Set([
  MOVEMENT_COMMANDS.moveTo,
  MOVEMENT_COMMANDS.stop,
]);

/** Protocol reasons that equal the sim's `MOVEMENT_ERRORS` code of the same name. */
const PASS_THROUGH: ReadonlySet<string> = new Set<MoveRejectReason>([
  'out_of_bounds',
  'blocked',
  'too_far',
  'unreachable',
  'busy',
  'immobile',
]);

/**
 * Sim `CommandResult.reason` -> protocol reason. `invalid_actor`, `invalid_payload` and anything
 * unknown (e.g. a module that is not implemented yet) become `invalid`.
 */
export function moveRejectReasonOf(reason: string): MoveRejectReason {
  return PASS_THROUGH.has(reason) ? (reason as MoveRejectReason) : 'invalid';
}

/** The client's `seq` from a validated movement payload (0 when absent). */
export function seqOf(payload: unknown): number {
  if (typeof payload !== 'object' || payload === null) return 0;
  const seq = (payload as { seq?: unknown }).seq;
  return typeof seq === 'number' && Number.isInteger(seq) && seq >= 0 ? seq : 0;
}

export function moveRejectedMessage(payload: unknown, simReason: string): MoveRejectedMessage {
  const reason = moveRejectReasonOf(simReason);
  return { seq: seqOf(payload), reason, i18nKey: MOVE_REJECT_REASONS[reason].i18nKey };
}

/** `movement.started` -> `path` (points flattened as `[x0, z0, x1, z1, ...]`). */
export function pathMessage(event: SimEvents['movement.started']): PathMessage {
  const points: number[] = [];
  for (const point of event.points) points.push(point.x, point.z);
  return { seq: event.seq, tick: event.tick, speed: event.speed, points };
}
