/** M6.5: shape checks of `walkers` and `walker_state` (packages/protocol/src/walkers.ts); a broken one is dropped. */
import type { WalkerEntry, WalkersMessage, WalkerStateMessage } from '@ronnage/protocol';

/** More walkers than any zone has. */
const MAX_WALKERS = 200;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isTime = (value: unknown): value is number => Number.isFinite(value) && (value as number) > 0;
const isDelay = (value: unknown): value is number =>
  Number.isFinite(value) && (value as number) >= 0;
const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

function toEntry(value: unknown): WalkerEntry | null {
  if (!isRecord(value)) return null;
  const { npcId, delayMs, heldAtMs } = value;
  if (!isId(npcId) || !isDelay(delayMs)) return null;
  if (heldAtMs === undefined) return { npcId, delayMs };
  return isTime(heldAtMs) ? { npcId, delayMs, heldAtMs } : null;
}

export function toWalkers(value: unknown): WalkersMessage | null {
  if (!isRecord(value) || !isTime(value.worldMs) || !Array.isArray(value.list)) return null;
  const list = value.list.slice(0, MAX_WALKERS).flatMap((entry) => toEntry(entry) ?? []);
  return { worldMs: value.worldMs, list };
}

export function toWalkerState(value: unknown): WalkerStateMessage | null {
  if (!isRecord(value)) return null;
  const { worldMs, npcId, delayMs, heldAtMs } = value;
  if (!isTime(worldMs) || !isId(npcId) || !isDelay(delayMs)) return null;
  return heldAtMs === null || isTime(heldAtMs) ? { worldMs, npcId, delayMs, heldAtMs } : null;
}
