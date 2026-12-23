/**
 * M4.15 (docs/milestones/M4.15.md §6): shape check of the S→C `super_state` of the staff test mode
 * („Super režim“). The server is trusted, but a malformed message must not poison the prediction:
 * anything that is not a complete state gives null. The factor is kept as the exact double (the
 * steering prediction multiplies with it).
 */
import type { SuperStateMessage } from '@ronnage/protocol';
import { SPEED_FACTOR_LIMITS } from '@ronnage/shared';

/** A valid `super_state`, or null. A factor without the `speed` switch counts as 1. */
export function toSuperState(value: unknown): SuperStateMessage | null {
  if (typeof value !== 'object' || value === null) return null;
  const { speed, health, oneHit, speedFactor } = value as Record<string, unknown>;
  if (typeof speed !== 'boolean' || typeof health !== 'boolean' || typeof oneHit !== 'boolean') {
    return null;
  }
  if (typeof speedFactor !== 'number' || !Number.isFinite(speedFactor)) return null;
  if (speedFactor < SPEED_FACTOR_LIMITS.min || speedFactor > SPEED_FACTOR_LIMITS.max) return null;
  return { speed, health, oneHit, speedFactor: speed ? speedFactor : 1 };
}
