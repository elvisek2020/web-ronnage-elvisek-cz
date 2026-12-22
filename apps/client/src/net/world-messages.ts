/**
 * M6.2 "Větší svět" (docs/milestones/M6.2.md §5, §12.2, ADR 0040): the four S→C owner messages
 * of waystones and discoveries (`discoveries`, `discovery_found`, `travel_state`,
 * `travel_rejected`) and the C→S `waystone_travel`. Shape checks never trust the wire beyond the
 * protocol contract: unknown reasons fall back, texts always come from the protocol table, ids
 * must look like content ids, numbers must be finite and sane. Null = ignore the message.
 *
 * Kept outside `connection.ts` (owned by the earlier milestones) so the parallel M4.9 / M4.10
 * merge cleanly: `watchWorldMessages` subscribes on the room the app gets from `onRoom`.
 */
import {
  DISCOVERY_KINDS,
  TRAVEL_END_REASONS,
  TRAVEL_LIMITS,
  TRAVEL_REJECT_REASONS,
  type DiscoveriesMessage,
  type DiscoveryFoundMessage,
  type DiscoveryKind,
  type TravelEndReason,
  type TravelRejectReason,
  type TravelRejectedMessage,
  type TravelStateMessage,
  type WaystoneTravelMessage,
} from '@ronnage/protocol';

const ID = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;
/** Longest channel or cooldown the client accepts (ms); anything above is malformed. */
const MAX_TRAVEL_MS = 3_600_000;
/** Largest discovery XP the client accepts (sanity bound). */
const MAX_DISCOVERY_XP = 10_000_000;

function isId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= TRAVEL_LIMITS.maxWaystoneIdLength &&
    ID.test(value)
  );
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function idList(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > TRAVEL_LIMITS.maxDiscoveries) return null;
  const out = new Set<string>();
  for (const item of value) {
    if (!isId(item)) return null;
    out.add(item);
  }
  return [...out].sort();
}

function ms(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_TRAVEL_MS
    ? Math.round(value)
    : null;
}

/** A valid `discoveries` (ids deduplicated and sorted), or null. */
export function toDiscoveries(value: unknown): DiscoveriesMessage | null {
  const message = record(value);
  if (!message) return null;
  const waystones = idList(message.waystones);
  const landmarks = idList(message.landmarks);
  return waystones && landmarks ? { waystones, landmarks } : null;
}

/** A valid `discovery_found`, or null. */
export function toDiscoveryFound(value: unknown): DiscoveryFoundMessage | null {
  const message = record(value);
  if (!message) return null;
  const { kind, id, xp } = message;
  if (typeof kind !== 'string' || !(DISCOVERY_KINDS as readonly string[]).includes(kind))
    return null;
  if (!isId(id)) return null;
  if (typeof xp !== 'number' || !Number.isInteger(xp) || xp < 0 || xp > MAX_DISCOVERY_XP)
    return null;
  return { kind: kind as DiscoveryKind, id, xp };
}

/**
 * A valid `travel_state`, or null. A channel (`to` set) needs `castMs > 0` and
 * `remainingMs <= castMs`; an unknown end `reason` is dropped (the state itself still counts).
 */
export function toTravelState(value: unknown): TravelStateMessage | null {
  const message = record(value);
  if (!message) return null;
  const to = message.to === null ? null : isId(message.to) ? message.to : undefined;
  if (to === undefined) return null;
  const castMs = ms(message.castMs);
  const remainingMs = ms(message.remainingMs);
  const cooldownMs = ms(message.cooldownMs);
  if (castMs === null || remainingMs === null || cooldownMs === null) return null;
  if (to !== null && (castMs <= 0 || remainingMs > castMs)) return null;
  const state: TravelStateMessage =
    to === null
      ? { to: null, castMs: 0, remainingMs: 0, cooldownMs }
      : { to, castMs, remainingMs, cooldownMs };
  const { reason } = message;
  if (typeof reason === 'string' && (TRAVEL_END_REASONS as readonly string[]).includes(reason)) {
    state.reason = reason as TravelEndReason;
  }
  return state;
}

/** A valid `travel_rejected` (unknown reasons → `invalid`, key from the protocol table), or null. */
export function toTravelRejected(value: unknown): TravelRejectedMessage | null {
  const message = record(value);
  if (!message) return null;
  const known: TravelRejectReason =
    typeof message.reason === 'string' && Object.hasOwn(TRAVEL_REJECT_REASONS, message.reason)
      ? (message.reason as TravelRejectReason)
      : 'invalid';
  const rejected: TravelRejectedMessage = {
    reason: known,
    i18nKey: TRAVEL_REJECT_REASONS[known].i18nKey,
  };
  const params = record(message.params);
  const seconds = params?.seconds;
  if (typeof seconds === 'number' && Number.isInteger(seconds) && seconds >= 0 && seconds <= 3600) {
    rejected.params = { seconds };
  } else if (known === 'cooldown') {
    rejected.params = { seconds: 0 };
  }
  const { seq } = message;
  if (typeof seq === 'number' && Number.isInteger(seq) && seq >= 0) rejected.seq = seq;
  return rejected;
}

/** The room subset the travel messages need (Colyseus room or a test fake). */
export interface WorldMessageRoom {
  onMessage<T>(type: string, callback: (payload: T) => void): unknown;
}

export interface WorldMessageHandlers {
  discoveries(message: DiscoveriesMessage): void;
  discoveryFound(message: DiscoveryFoundMessage): void;
  travelState(message: TravelStateMessage): void;
  travelRejected(message: TravelRejectedMessage): void;
}

/**
 * Subscribes the four M6.2 owner messages on `room`. Returns a stop function: after it (a new
 * room, leaving the world) late messages of this room are ignored.
 */
export function watchWorldMessages(
  room: WorldMessageRoom,
  handlers: WorldMessageHandlers,
): () => void {
  let live = true;
  const relay = <T>(
    type: string,
    parse: (value: unknown) => T | null,
    handle: (message: T) => void,
  ) =>
    room.onMessage(type, (payload: unknown) => {
      if (!live) return;
      const parsed = parse(payload);
      if (parsed) handle(parsed);
    });
  relay('discoveries', toDiscoveries, (m) => handlers.discoveries(m));
  relay('discovery_found', toDiscoveryFound, (m) => handlers.discoveryFound(m));
  relay('travel_state', toTravelState, (m) => handlers.travelState(m));
  relay('travel_rejected', toTravelRejected, (m) => handlers.travelRejected(m));
  return () => {
    live = false;
  };
}

/** The `waystone_travel` payload (`seq` from the movement intent counter, ADR 0040). */
export function waystoneTravelPayload(to: string, seq?: number): WaystoneTravelMessage {
  return seq === undefined ? { to } : { to, seq };
}
