/**
 * M4.6 (docs/milestones/M4.6.md §3.2): shape check of the S→C `steer_ack` (the server is trusted,
 * but a bad message must not crash the client). Extra fields are dropped.
 */
import { STEER_END_REASONS, type SteerAckMessage, type SteerEndReason } from '@ronnage/protocol';

const isUint32 = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 0xffff_ffff;

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function isEndReason(value: unknown): value is SteerEndReason {
  return typeof value === 'string' && (STEER_END_REASONS as readonly string[]).includes(value);
}

/** A valid `steer_ack`, or null. An unknown `ended` reason is dropped (the intent still ended). */
export function toSteerAck(value: unknown): SteerAckMessage | null {
  if (typeof value !== 'object' || value === null) return null;
  const { seq, steps, tick, x, z, active, ended } = value as Record<string, unknown>;
  if (!isUint32(seq) || !isUint32(steps) || !isUint32(tick)) return null;
  if (!isFiniteNumber(x) || !isFiniteNumber(z) || typeof active !== 'boolean') return null;
  const message: SteerAckMessage = { seq, steps, tick, x, z, active };
  if (!active && isEndReason(ended)) message.ended = ended;
  return message;
}
