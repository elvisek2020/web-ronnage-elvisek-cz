/** R2.1: shape checks of `ground_mark` (V1: with `crust`), `ground_mark_end` and `shield_state`, R2.2 of `blinked` (packages/protocol/src/fights.ts). */
import {
  GROUND_MARK_RESULTS,
  type BlinkedMessage,
  type GroundCrust,
  type GroundMarkEndMessage,
  type GroundMarkMessage,
  type GroundMarkResult,
  type GroundMarkShape,
  type ShieldStateMessage,
} from '@ronnage/protocol';
import { isHazardId } from './hazard-messages';
import { MAX_DURATION_MS, isSkillId } from './skill-messages';

/** No mark of the content reaches farther (m). */
const MAX_REACH_M = 60;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const isId = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;
const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const isTime = (value: unknown): value is number =>
  isNumber(value) && value >= 0 && value <= MAX_DURATION_MS;
const isLength = (value: unknown): value is number =>
  isNumber(value) && value > 0 && value <= MAX_REACH_M;

function toShape(value: unknown): GroundMarkShape | null {
  if (!isRecord(value)) return null;
  const { kind, r, deg, len, w, inner } = value;
  switch (kind) {
    case 'circle':
    case 'flood':
      return isLength(r) ? { kind, r } : null;
    case 'cone':
      return isLength(r) && isNumber(deg) && deg > 0 && deg <= 180 ? { kind, r, deg } : null;
    case 'line':
      return isLength(len) && isLength(w) ? { kind, len, w } : null;
    case 'ring':
      return isLength(r) && isLength(inner) && inner < r ? { kind, inner, r } : null;
    default:
      return null;
  }
}

function toPulses(value: unknown): GroundMarkMessage['pulses'] {
  if (!isRecord(value)) return undefined;
  const { left, everyMs, nextInMs } = value;
  if (!isId(left) || left === 0 || !isTime(everyMs) || everyMs === 0 || !isTime(nextInMs)) {
    return undefined;
  }
  return { left, everyMs, nextInMs };
}

function toCrust(value: unknown): GroundCrust | undefined {
  if (!isRecord(value)) return undefined;
  const { carriesMs, clod } = value;
  return {
    ...(isTime(carriesMs) ? { carriesMs } : {}),
    ...(clod === true ? { clod } : {}),
  };
}

export function toGroundMark(value: unknown): GroundMarkMessage | null {
  if (!isRecord(value)) return null;
  const { id, source, skillId, side, x, z, heading, remainingMs, totalMs, armedInMs, hazard } =
    value;
  const shape = toShape(value.shape);
  const pulses = toPulses(value.pulses);
  const crust = toCrust(value.crust);
  if (!isId(id) || !isId(source) || !isSkillId(skillId) || !shape) return null;
  if (side !== 'mob' && side !== 'player') return null;
  if (!isNumber(x) || !isNumber(z) || !isNumber(heading)) return null;
  if (!isTime(remainingMs) || !isTime(totalMs)) return null;
  // One that is no round place would be read as a warning.
  if (crust && shape.kind !== 'circle') return null;
  return {
    id,
    source,
    skillId,
    side,
    shape,
    x,
    z,
    heading,
    remainingMs,
    totalMs: Math.max(totalMs, remainingMs),
    ...(isTime(armedInMs) ? { armedInMs } : {}),
    ...(isHazardId(hazard) ? { hazard } : {}),
    ...(pulses ? { pulses } : {}),
    ...(crust ? { crust } : {}),
  };
}

/** An unknown result only says that it is gone. */
export function toGroundMarkEnd(value: unknown): GroundMarkEndMessage | null {
  if (!isRecord(value) || !isId(value.id)) return null;
  const known = (GROUND_MARK_RESULTS as readonly unknown[]).includes(value.result);
  return { id: value.id, result: known ? (value.result as GroundMarkResult) : 'over' };
}

/** A broken one reads as „no shield“ rather than one that never goes. */
export function toShieldState(value: unknown): ShieldStateMessage | null {
  if (!isRecord(value)) return null;
  const { shield, remainingMs } = value;
  const there = isNumber(shield) && shield > 0 && isTime(remainingMs) && remainingMs > 0;
  return there ? { shield, remainingMs } : { shield: 0, remainingMs: 0 };
}

function toPlace(value: unknown): { x: number; z: number } | null {
  if (!isRecord(value) || !isNumber(value.x) || !isNumber(value.z)) return null;
  return { x: value.x, z: value.z };
}

export function toBlinked(value: unknown): BlinkedMessage | null {
  if (!isRecord(value) || !isId(value.entity) || !isSkillId(value.skillId)) return null;
  const [from, to] = [toPlace(value.from), toPlace(value.to)];
  return from && to ? { entity: value.entity, skillId: value.skillId, from, to } : null;
}
